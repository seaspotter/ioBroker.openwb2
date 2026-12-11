import axios, { type AxiosRequestConfig } from 'axios';
import https from 'node:https';
import { DEFAULT_REQUEST_TIMEOUT_MS, MAX_TIMER_MS, HTTP_PORT, HTTPS_PORT } from './constants';
import { PinningHttpsAgent, OPENWB_SECURE_AGENT_OPTIONS, type CertPinStore } from './certPinning';

/** Base path of openWB's simpleAPI - fixed by openWB's own install layout, not user-configurable. */
const SIMPLE_API_BASE_PATH = '/openWB/simpleAPI/simpleapi.php';

/** Connection details needed to reach simpleAPI - a subset of the full adapter config. */
export interface SimpleApiConnectionConfig {
    host: string;
    /** https/443 with openWB's self-signed cert accepted, vs http/80. */
    secure: boolean;
    /** openWB user account - leave both empty for anonymous access. */
    username?: string;
    password?: string;
    requestTimeoutMs?: number;
}

export type SimpleApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * Thin HTTP client for openWB's simpleAPI. Knows nothing about polling schedules, discovery, or
 * retry policy - that lives in main.ts. Never throws past its own boundary; every method resolves
 * to {ok, ...}.
 */
export class SimpleApiClient {
    // openWB's HTTPS certificate is self-signed - there is no CA-signed option. Shared and
    // keep-alive so every secure read/write reuses the same TLS session instead of renegotiating
    // one per request; lazily created since most instances never use secure mode at all.
    private plainSecureAgent: https.Agent | undefined;
    private pinningSecureAgent: https.Agent | undefined;

    /**
     * @param log - adapter logger
     * @param certPin - persisted fingerprint pin for write()'s secure connections - see
     *   PinningHttpsAgent's docs. Omitted entirely by callers that intentionally don't want
     *   pinning (see write()'s own comment on why read() never pins).
     */
    public constructor(
        private readonly log: ioBroker.Log,
        private readonly certPin?: { store: CertPinStore; stateId: string },
    ) {}

    /**
     * Issues a GET request for one or more read parameters. simpleAPI merges $_GET and $_POST
     * into one params array server-side, but reads are conventionally sent as GET.
     *
     * @param cfg - connection details
     * @param params - simpleAPI read parameters, e.g. `{list_components: 1}`
     */
    public async read(
        cfg: SimpleApiConnectionConfig,
        params: Record<string, string | number>,
    ): Promise<SimpleApiResult<Record<string, unknown>>> {
        try {
            const response = await axios.get(this.buildUrl(cfg), {
                ...this.buildRequestOptions(cfg, false),
                params: { ...params, ...this.authParams(cfg) },
            });
            return this.interpretResponse(response.status, response.data);
        } catch (err) {
            return { ok: false, error: this.sanitizeError(err) };
        }
    }

    /**
     * Issues a POST request for a single write parameter, e.g. `{set_chargemode: 'pv',
     * chargepoint_nr: 0}`. Values are sent as a form-urlencoded body, matching what simpleAPI
     * reads via PHP's `$_POST` (unchanged by the Python rewrite).
     *
     * @param cfg - connection details
     * @param params - simpleAPI write parameters plus whichever id field it needs
     */
    public async write(
        cfg: SimpleApiConnectionConfig,
        params: Record<string, string | number>,
    ): Promise<SimpleApiResult<Record<string, unknown>>> {
        try {
            const body = new URLSearchParams();
            for (const [key, value] of Object.entries({ ...params, ...this.authParams(cfg) })) {
                body.append(key, String(value));
            }
            // Pinned (unlike read(), which main.ts only ever calls with ad-hoc/unsaved Test
            // Connection values - pinning one of those could trust the wrong device's cert).
            const response = await axios.post(this.buildUrl(cfg), body, this.buildRequestOptions(cfg, true));
            return this.interpretResponse(response.status, response.data);
        } catch (err) {
            return { ok: false, error: this.sanitizeError(err) };
        }
    }

    /**
     * simpleAPI responds with `{success: false, message}` for error cases (auth failure, a
     * missing role, an invalid value) - sometimes with a 2xx status, sometimes with 401/403, so
     * both need checking for that body shape before falling back to a bare status code.
     *
     * @param status - HTTP status code
     * @param data - parsed JSON response body
     */
    private interpretResponse(status: number, data: unknown): SimpleApiResult<Record<string, unknown>> {
        const message = this.extractMessage(data);
        if (status < 200 || status >= 300) {
            return { ok: false, error: message ?? `HTTP ${status}` };
        }
        if (message !== undefined) {
            return { ok: false, error: message };
        }
        return { ok: true, data: (data ?? {}) as Record<string, unknown> };
    }

    /**
     * @param data - parsed JSON response body
     * @returns the `message` string if `data` is `{success: false, message: "..."}`-shaped, else undefined
     */
    private extractMessage(data: unknown): string | undefined {
        if (!data || typeof data !== 'object' || (data as { success?: unknown }).success !== false) {
            return undefined;
        }
        const message = (data as { message?: unknown }).message;
        return typeof message === 'string' ? message : 'Request failed';
    }

    /**
     * Builds the full request URL from the connection config.
     *
     * @param cfg - connection details
     */
    private buildUrl(cfg: SimpleApiConnectionConfig): string {
        const protocol = cfg.secure ? 'https' : 'http';
        const port = cfg.secure ? HTTPS_PORT : HTTP_PORT;
        return `${protocol}://${cfg.host}:${port}${SIMPLE_API_BASE_PATH}`;
    }

    /**
     * Builds the axios request options (timeout, self-signed cert acceptance) shared by read and write.
     *
     * @param cfg - connection details
     * @param pin - whether this call should be checked against certPin (see write()'s own comment)
     */
    private buildRequestOptions(cfg: SimpleApiConnectionConfig, pin: boolean): AxiosRequestConfig {
        const options: AxiosRequestConfig = {
            timeout: this.resolveTimeout(cfg.requestTimeoutMs),
        };
        if (cfg.secure) {
            options.httpsAgent = pin && this.certPin ? this.getPinningSecureAgent() : this.getPlainSecureAgent();
        }
        return options;
    }

    private getPlainSecureAgent(): https.Agent {
        this.plainSecureAgent ??= new https.Agent(OPENWB_SECURE_AGENT_OPTIONS);
        return this.plainSecureAgent;
    }

    private getPinningSecureAgent(): https.Agent {
        this.pinningSecureAgent ??= new PinningHttpsAgent(this.certPin!.store, this.log, this.certPin!.stateId);
        return this.pinningSecureAgent;
    }

    /**
     * Extra params to merge in for an openWB user account - simpleAPI reads these from
     * $_GET/$_POST, not HTTP Basic auth.
     *
     * @param cfg - connection details
     */
    private authParams(cfg: SimpleApiConnectionConfig): Record<string, string> {
        if (cfg.username) {
            return { username: cfg.username, password: cfg.password ?? '' };
        }
        return {};
    }

    /**
     * Validates requestTimeoutMs against Node's setTimeout/setInterval max delay (2^31 - 1 ms) -
     * an out-of-range or invalid value (e.g. tampered admin UI input) would otherwise produce
     * unpredictable axios timeout behavior instead of the expected timeout.
     *
     * @param raw - raw requestTimeoutMs config value
     */
    private resolveTimeout(raw: number | undefined): number {
        if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0 || raw > MAX_TIMER_MS) {
            return DEFAULT_REQUEST_TIMEOUT_MS;
        }
        return raw;
    }

    /**
     * Reduces an axios error down to a short, safe summary for logging - only ever a `message`
     * field extracted from a JSON body, never the raw body (which could otherwise echo back
     * credentials embedded in the request).
     *
     * @param err - error thrown by axios
     */
    public sanitizeError(err: unknown): string {
        if (axios.isAxiosError(err)) {
            if (err.response) {
                const data = err.response.data;
                const message =
                    this.extractMessage(data) ?? (typeof data === 'string' ? data.slice(0, 200) : undefined);
                return `HTTP ${err.response.status}${message ? `: ${message}` : ''}`;
            }
            if (err.code) {
                return `${err.code}: ${err.message}`;
            }
            return err.message;
        }
        if (err instanceof Error) {
            return err.message;
        }
        return String(err);
    }
}
