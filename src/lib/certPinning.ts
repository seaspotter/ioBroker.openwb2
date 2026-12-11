import https from 'node:https';
import type { Duplex } from 'node:stream';
import type { TLSSocket } from 'node:tls';
import type { MqttClient } from 'mqtt';

/**
 * Where a pinned certificate fingerprint is persisted, backed by an ioBroker state - see main.ts'
 * makeCertPinStore(). Synchronous by design: the state's current value is read once at adapter
 * startup and cached, since the TLS handshake callbacks this is used from can't await anything.
 */
export interface CertPinStore {
    get(): string | undefined;
    set(fingerprint: string): void;
}

export type CertPinResult = { ok: true } | { ok: false; error: string };

/** openWB's self-signed certificate is accepted with no CA-signed alternative - shared by every secure agent. */
export const OPENWB_SECURE_AGENT_OPTIONS: https.AgentOptions = { rejectUnauthorized: false, keepAlive: true };

/**
 * openWB's HTTPS/MQTTS certificate is self-signed (the Debian/Raspberry Pi OS "snakeoil"
 * certificate, confirmed from openWB/core's own install scripts) - there is no CA-signed
 * alternative, so rejectUnauthorized is always false. Trust-on-first-use pinning is the actual
 * protection against a network attacker instead: the first certificate ever seen is remembered,
 * every later connection must present the exact same one.
 *
 * @param fingerprint256 - the peer certificate's SHA-256 fingerprint, or undefined if the peer
 *   presented none at all
 * @param store - persisted pin for this protocol (HTTPS and MQTTS are pinned independently)
 * @param log - adapter logger
 * @param protocolLabel - "HTTPS" or "MQTTS", for log messages only
 * @param stateId - this instance's object id holding the pin, mentioned in the mismatch warning so
 *   the user knows exactly what to clear to accept an intentionally changed certificate
 */
export function checkCertificatePin(
    fingerprint256: string | undefined,
    store: CertPinStore,
    log: ioBroker.Log,
    protocolLabel: string,
    stateId: string,
): CertPinResult {
    if (!fingerprint256) {
        return { ok: false, error: `${protocolLabel} peer presented no certificate` };
    }
    const pinned = store.get();
    if (!pinned) {
        store.set(fingerprint256);
        log.info(
            `Pinned openWB's ${protocolLabel} certificate (${fingerprint256}) - this adapter will refuse to ` +
                'connect and warn if it ever changes.',
        );
        return { ok: true };
    }
    if (pinned === fingerprint256) {
        return { ok: true };
    }
    log.warn(
        `openWB's ${protocolLabel} certificate changed since it was first pinned (was ${pinned}, now ` +
            `${fingerprint256}) - refusing to connect. This is expected after reinstalling or renaming openWB, ` +
            'but could also mean something else is impersonating it on the network. If the change is expected, ' +
            `clear ${stateId} in this instance's object tree and restart the adapter to accept the new certificate.`,
    );
    return { ok: false, error: `${protocolLabel} certificate fingerprint mismatch` };
}

/**
 * Marks `err` with a `.code` so mqtt.js's own stream error handler actually forwards it (it silently drops a plain Error otherwise).
 *
 * @param message
 */
function fingerprintMismatchError(message: string): NodeJS.ErrnoException {
    const err: NodeJS.ErrnoException = new Error(message);
    err.code = 'CERT_FINGERPRINT_MISMATCH';
    return err;
}

/**
 * Hooks `stream`'s 'secureConnect' event to check its peer certificate against `store`, shared by
 * both PinningHttpsAgent and pinMqttCertificate below. checkServerIdentity can't be used for this:
 * Node only calls it when the certificate chain already validates, which a self-signed certificate
 * never does, so with rejectUnauthorized:false it would simply never run (confirmed
 * experimentally). `stream` is duck-typed rather than typed as TLSSocket because mqtt.js's own
 * IStream type is a generic Duplex, and a plain (non-TLS) stream must be a silent no-op here - all
 * three methods are required up front so a stream missing just one of them fails closed (no
 * pinning attached, nothing silently skipped) rather than appearing to pin while actually not.
 *
 * @param stream - the raw transport stream, a TLSSocket for a secure connection, anything else for a plain one
 * @param store - persisted pin for this protocol
 * @param log - adapter logger
 * @param protocolLabel - "HTTPS" or "MQTTS", for log messages only
 * @param stateId - this instance's object id holding the pin, see checkCertificatePin's docs
 */
function attachCertPinning(
    stream: unknown,
    store: CertPinStore,
    log: ioBroker.Log,
    protocolLabel: string,
    stateId: string,
): void {
    const socket = stream as Partial<TLSSocket> | null | undefined;
    if (
        !socket ||
        typeof socket.getPeerCertificate !== 'function' ||
        typeof socket.once !== 'function' ||
        typeof socket.destroy !== 'function'
    ) {
        return;
    }
    socket.once('secureConnect', () => {
        const result = checkCertificatePin(
            socket.getPeerCertificate!()?.fingerprint256,
            store,
            log,
            protocolLabel,
            stateId,
        );
        if (!result.ok) {
            socket.destroy!(fingerprintMismatchError(result.error));
        }
    });
}

/**
 * https.Agent whose every connection is checked against `store` on first secure handshake - see
 * attachCertPinning's docs. createConnection is called by the https.Agent base class once per new
 * socket, so every connection (not just the first) gets pinned.
 */
export class PinningHttpsAgent extends https.Agent {
    public constructor(
        private readonly store: CertPinStore,
        private readonly log: ioBroker.Log,
        private readonly stateId: string,
    ) {
        super(OPENWB_SECURE_AGENT_OPTIONS);
    }

    public override createConnection(
        options: https.RequestOptions,
        callback?: (err: Error | null, stream: Duplex) => void,
    ): Duplex | null | undefined {
        const socket = super.createConnection(options, callback);
        attachCertPinning(socket, this.store, this.log, 'HTTPS', this.stateId);
        return socket;
    }
}

/**
 * Wires fingerprint pinning onto an mqtt.js client's transport stream, for as long as the client
 * lives - a no-op for plain `mqtt://` (no TLS socket to pin). mqtt.js replaces `client.stream` with
 * a brand-new socket on every reconnect (`connect()` re-assigns it internally), so a one-time hook
 * right after `mqtt.connect()` would stop protecting the connection after the very first reconnect;
 * intercepting the `stream` property itself instead re-pins every socket mqtt.js ever assigns to it,
 * regardless of when or how often that happens.
 *
 * @param client - the mqtt.js client returned by `mqtt.connect()`
 * @param store - persisted pin for this adapter's MQTTS connection
 * @param log - adapter logger
 * @param stateId - this instance's object id holding the pin, see checkCertificatePin's docs
 */
export function pinMqttCertificate(client: MqttClient, store: CertPinStore, log: ioBroker.Log, stateId: string): void {
    let currentStream: unknown = (client as unknown as { stream: unknown }).stream;
    const attach = (stream: unknown): void => attachCertPinning(stream, store, log, 'MQTTS', stateId);
    attach(currentStream);
    Object.defineProperty(client, 'stream', {
        configurable: true,
        enumerable: true,
        get: () => currentStream,
        set: (value: unknown) => {
            currentStream = value;
            attach(value);
        },
    });
}
