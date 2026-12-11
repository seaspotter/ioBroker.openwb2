import mqtt, { type MqttClient, type IClientOptions } from 'mqtt';
import {
    COMPONENT_TYPES,
    perComponentType,
    emptyComponentIds,
    MQTT_PORT,
    MQTTS_PORT,
    type ComponentIds,
    type ComponentType,
} from './constants';
import { normalizeMqttValue } from './mqttValue';
import { pinMqttCertificate, type CertPinStore } from './certPinning';
import {
    SIMPLE_API_SUBSCRIBE_FILTERS,
    REVISION_TOPIC,
    USER_MANAGEMENT_TOPIC,
    parseSimpleApiTopic,
    parseTotalTopic,
    parseHomeConsumptionTopic,
} from './mqttTopics';
import {
    CHARGEPOINT_READ_FIELDS,
    COUNTER_READ_FIELDS,
    BATTERY_READ_FIELDS,
    PV_READ_FIELDS,
    PV_TOTAL_READ_FIELDS,
    CHARGEPOINT_TOTAL_READ_FIELDS,
    BATTERY_TOTAL_READ_FIELDS,
    CONSUMER_TOTAL_READ_FIELDS,
    HOME_CONSUMPTION_READ_FIELDS,
    CONSUMER_READ_FIELDS,
    buildMqttFieldLookup,
    buildControlLiveLookup,
    coerceFieldValue,
    type ReadFieldDef,
} from './stateDefinitions';

export interface MqttConnectionConfig {
    host: string;
    /** mqtts://8883 with openWB's self-signed cert accepted, vs plain mqtt://1883. */
    secure: boolean;
    username?: string;
    password?: string;
}

/** setTimeout/clearTimeout subset, so probe timeouts are tracked like any other adapter timer. */
export interface AdapterTimers {
    setTimeout: ioBroker.Adapter['setTimeout'];
    clearTimeout: ioBroker.Adapter['clearTimeout'];
}

/** mqtt.js connect options for `cfg`, shared by every connection this module opens. */
function mqttConnectOptions(cfg: MqttConnectionConfig): { url: string; options: IClientOptions } {
    return {
        url: `${cfg.secure ? 'mqtts' : 'mqtt'}://${cfg.host}:${cfg.secure ? MQTTS_PORT : MQTT_PORT}`,
        options: {
            username: cfg.username || undefined,
            password: cfg.password || undefined,
            // openWB's broker certificate is self-signed - there is no CA-signed option.
            rejectUnauthorized: cfg.secure ? false : undefined,
        },
    };
}

/** Shared one-shot-connection/timeout/cleanup plumbing behind testMqttConnection/probeMqttComponents. */
function runOneShotProbe<T>(
    cfg: MqttConnectionConfig,
    timers: AdapterTimers,
    timeoutMs: number,
    onTimeout: () => T,
    wire: (client: MqttClient, finish: (result: T) => void) => void,
): Promise<T> {
    return new Promise(resolve => {
        const { url, options } = mqttConnectOptions(cfg);
        const client = mqtt.connect(url, {
            ...options,
            connectTimeout: timeoutMs,
            reconnectPeriod: 0, // this is a one-shot probe - never auto-reconnect
        });

        let settled = false;
        const timeoutHandle = timers.setTimeout(() => finish(onTimeout()), timeoutMs);
        function finish(result: T): void {
            if (settled) {
                return;
            }
            settled = true;
            timers.clearTimeout(timeoutHandle);
            client.end(true);
            resolve(result);
        }

        wire(client, finish);
    });
}

/** One-shot connectivity check for the admin UI's "Test connection" button. Never subscribes to anything. */
export function testMqttConnection(
    cfg: MqttConnectionConfig,
    timers: AdapterTimers,
    timeoutMs = 5000,
): Promise<{ ok: boolean; error?: string }> {
    return runOneShotProbe<{ ok: boolean; error?: string }>(
        cfg,
        timers,
        timeoutMs,
        () => ({ ok: false, error: 'Timed out' }),
        (client, finish) => {
            client.on('connect', () => finish({ ok: true }));
            client.on('error', err => finish({ ok: false, error: err.message }));
        },
    );
}

/**
 * One-shot component discovery for "Probe now" when there's no persistent connection yet (a new
 * instance, or a host just typed in but not saved) - unlike MqttReader.getObservedIds(), needs no
 * prior Save/restart, at the cost of a real network round-trip each call.
 */
export function probeMqttComponents(
    cfg: MqttConnectionConfig,
    timers: AdapterTimers,
    timeoutMs = 3000,
): Promise<{ ok: boolean; error?: string; data: ComponentIds }> {
    const observed = perComponentType<Set<number>>(() => new Set());
    const toComponentIds = (): ComponentIds => {
        const ids = emptyComponentIds();
        for (const type of COMPONENT_TYPES) {
            ids[type] = [...observed[type]].sort((a, b) => a - b);
        }
        return ids;
    };

    return runOneShotProbe<{ ok: boolean; error?: string; data: ComponentIds }>(
        cfg,
        timers,
        timeoutMs,
        () => ({ ok: true, data: toComponentIds() }),
        (client, finish) => {
            client.on('connect', () => {
                client.subscribe(SIMPLE_API_SUBSCRIBE_FILTERS, err => {
                    if (err) {
                        finish({ ok: false, error: err.message, data: toComponentIds() });
                    }
                });
            });
            client.on('error', err => finish({ ok: false, error: err.message, data: toComponentIds() }));
            client.on('message', topic => {
                const parsed = parseSimpleApiTopic(topic);
                if (parsed) {
                    observed[parsed.type].add(parsed.id);
                }
            });
        },
    );
}

const MQTT_FIELD_LOOKUP: Record<ComponentType, Map<string, ReadFieldDef>> = {
    chargepoint: buildMqttFieldLookup(CHARGEPOINT_READ_FIELDS),
    counter: buildMqttFieldLookup(COUNTER_READ_FIELDS),
    battery: buildMqttFieldLookup(BATTERY_READ_FIELDS),
    pv: buildMqttFieldLookup(PV_READ_FIELDS),
    consumer: buildMqttFieldLookup(CONSUMER_READ_FIELDS),
};

/** Only chargepoint has any control fields with a live MQTT source - see ControlLiveSource's docs. */
const CONTROL_LIVE_LOOKUP = buildControlLiveLookup();

type TotalType = 'pv' | 'chargepoint' | 'battery' | 'consumer';

/** System-wide sums across all instances of a type - see PV_TOTAL_READ_FIELDS' docs. */
const TOTAL_FIELD_LOOKUP: Record<TotalType, Map<string, ReadFieldDef>> = {
    pv: buildMqttFieldLookup(PV_TOTAL_READ_FIELDS),
    chargepoint: buildMqttFieldLookup(CHARGEPOINT_TOTAL_READ_FIELDS),
    battery: buildMqttFieldLookup(BATTERY_TOTAL_READ_FIELDS),
    consumer: buildMqttFieldLookup(CONSUMER_TOTAL_READ_FIELDS),
};

/** openWB's global virtual home-consumption counter - see HOME_CONSUMPTION_READ_FIELDS' docs. */
const HOME_CONSUMPTION_FIELD_LOOKUP = buildMqttFieldLookup(HOME_CONSUMPTION_READ_FIELDS);

export type ValueListener = (type: ComponentType, id: number, field: ReadFieldDef, value: ioBroker.StateValue) => void;
export type ControlValueListener = (id: number, controlStateId: string, value: ioBroker.StateValue) => void;
export type TotalValueListener = (type: TotalType, field: ReadFieldDef, value: ioBroker.StateValue) => void;
export type HomeConsumptionValueListener = (field: ReadFieldDef, value: ioBroker.StateValue) => void;
export type ConnectionListener = (connected: boolean) => void;

/** How long an id can go without a message before getObservedIds() stops reporting it. */
export const OBSERVED_STALE_MS = 24 * 60 * 60 * 1000;

/** Ids from `observed` last seen within `maxAgeMs` of `nowMs`, sorted ascending. */
export function freshIds(observed: ReadonlyMap<number, number>, nowMs: number, maxAgeMs: number): number[] {
    const ids: number[] = [];
    for (const [id, lastSeenMs] of observed) {
        if (nowMs - lastSeenMs <= maxAgeMs) {
            ids.push(id);
        }
    }
    return ids.sort((a, b) => a - b);
}

/**
 * Live MQTT read path: one persistent connection, subscribed to `openWB/simpleAPI/#`. Writes stay
 * on SimpleApiClient/HTTP. Also tracks every `(type, id)` seen a message for, so discovery
 * (`getObservedIds()`) is free - entries expire after OBSERVED_STALE_MS and are cleared on connect.
 */
/**
 * How long to wait after a successful subscribe before concluding that silence means a missing
 * broker role rather than a slow device - retained messages normally land within milliseconds.
 */
export const PERMISSION_CHECK_DELAY_MS = 15_000;

export class MqttReader {
    private client: MqttClient | undefined;
    private readonly valueListeners = new Set<ValueListener>();
    private readonly controlValueListeners = new Set<ControlValueListener>();
    private readonly totalValueListeners = new Set<TotalValueListener>();
    private readonly homeConsumptionValueListeners = new Set<HomeConsumptionValueListener>();
    private readonly connectionListeners = new Set<ConnectionListener>();
    private readonly observed = perComponentType<Map<number, number>>(() => new Map());
    private userManagementActive: boolean | undefined;
    private hasCredentials = false;
    private noCredentialsWarned = false;
    private permissionCheckTimer: ReturnType<AdapterTimers['setTimeout']> | undefined;

    /**
     * @param log - adapter logger
     * @param timers - setTimeout/clearTimeout subset, see AdapterTimers
     * @param certPin - persisted fingerprint pin for this connection - see PinningHttpsAgent's
     *   docs (the MQTTS equivalent). Omitted by the one-shot probes below, same reasoning as
     *   SimpleApiClient's read() not pinning either.
     */
    public constructor(
        private readonly log: ioBroker.Log,
        private readonly timers: AdapterTimers,
        private readonly certPin?: { store: CertPinStore; stateId: string },
    ) {}

    /**
     * @param cfg - MQTT broker connection details
     */
    public connect(cfg: MqttConnectionConfig): void {
        this.hasCredentials = Boolean(cfg.username);
        this.userManagementActive = undefined;
        const { url, options } = mqttConnectOptions(cfg);
        this.client = mqtt.connect(url, options);
        if (cfg.secure && this.certPin) {
            pinMqttCertificate(this.client, this.certPin.store, this.log, this.certPin.stateId);
        }

        this.client.on('connect', () => {
            this.log.info(`Connected to MQTT broker at ${cfg.host}`);
            // Resubscribing redelivers every retained message, the current source of truth.
            for (const type of COMPONENT_TYPES) {
                this.observed[type].clear();
            }
            this.noCredentialsWarned = false;
            const filters = [...SIMPLE_API_SUBSCRIBE_FILTERS, REVISION_TOPIC, USER_MANAGEMENT_TOPIC];
            this.client?.subscribe(filters, err => {
                if (err) {
                    this.log.warn(`Failed to subscribe to MQTT topics: ${err.message}`);
                }
            });
            this.emitConnectionChange(true);
            this.schedulePermissionCheck();
        });

        this.client.on('reconnect', () => this.log.debug('Reconnecting to MQTT broker...'));
        this.client.on('error', err => this.log.warn(`MQTT connection error: ${err.message}`));
        this.client.on('close', () => this.emitConnectionChange(false));
        this.client.on('offline', () => this.emitConnectionChange(false));
        this.client.on('message', (topic, payload) => this.handleMessage(topic, payload.toString()));
    }

    public onValue(cb: ValueListener): void {
        this.valueListeners.add(cb);
    }

    /** Fires for chargepoint control fields with a live MQTT source - see ControlLiveSource's docs. */
    public onControlValue(cb: ControlValueListener): void {
        this.controlValueListeners.add(cb);
    }

    /** Fires for the system-wide pv/chargepoint totals - see PV_TOTAL_READ_FIELDS' docs. */
    public onTotalValue(cb: TotalValueListener): void {
        this.totalValueListeners.add(cb);
    }

    /** Fires for openWB's global virtual home-consumption counter - see HOME_CONSUMPTION_READ_FIELDS' docs. */
    public onHomeConsumptionValue(cb: HomeConsumptionValueListener): void {
        this.homeConsumptionValueListeners.add(cb);
    }

    public onConnectionChange(cb: ConnectionListener): void {
        this.connectionListeners.add(cb);
    }

    private emitConnectionChange(connected: boolean): void {
        for (const listener of this.connectionListeners) {
            listener(connected);
        }
    }

    /**
     * Every `(type, id)` seen within OBSERVED_STALE_MS, regardless of whether it's in the enabled
     * component table.
     */
    public getObservedIds(): ComponentIds {
        const now = Date.now();
        const ids = emptyComponentIds();
        for (const type of COMPONENT_TYPES) {
            ids[type] = freshIds(this.observed[type], now, OBSERVED_STALE_MS);
        }
        return ids;
    }

    public disconnect(): void {
        if (this.permissionCheckTimer) {
            this.timers.clearTimeout(this.permissionCheckTimer);
            this.permissionCheckTimer = undefined;
        }
        this.client?.end(true);
        this.client = undefined;
    }

    /** Warns if openWB's user management is active but nothing at all has been received. */
    private schedulePermissionCheck(): void {
        if (this.permissionCheckTimer) {
            this.timers.clearTimeout(this.permissionCheckTimer);
        }
        this.permissionCheckTimer = this.timers.setTimeout(() => {
            const sawNothing = Object.values(this.getObservedIds()).every(ids => ids.length === 0);
            if (this.userManagementActive && sawNothing) {
                this.log.warn(
                    "Connected to the MQTT broker, but no data arrived. openWB's user management is " +
                        'active - check that this adapter is configured with an openWB user whose role ' +
                        'grants access to these topics.',
                );
            }
        }, PERMISSION_CHECK_DELAY_MS);
    }

    private handleMessage(topic: string, payload: string): void {
        if (topic === REVISION_TOPIC) {
            this.log.debug(`simpleAPI_mqtt.py revision: ${payload}`);
            return;
        }
        if (topic === USER_MANAGEMENT_TOPIC) {
            this.userManagementActive = normalizeMqttValue(payload) === true;
            if (this.userManagementActive && !this.hasCredentials && !this.noCredentialsWarned) {
                this.noCredentialsWarned = true;
                this.log.warn(
                    "openWB's user management is active, but no openWB user is configured for this " +
                        'adapter - only anonymous access is granted, which may see nothing. Configure a ' +
                        'user in the Connection tab.',
                );
            }
            return;
        }

        const parsed = parseSimpleApiTopic(topic);
        if (!parsed) {
            // "total"/"set" aren't numeric ids, so parseSimpleApiTopic never matches these - they
            // need their own id-less routing instead.
            this.handleTotalOrHomeConsumptionMessage(topic, payload);
            return;
        }

        this.observed[parsed.type].set(parsed.id, Date.now());
        const normalized = normalizeMqttValue(payload);

        const field = MQTT_FIELD_LOOKUP[parsed.type].get(parsed.fieldPath);
        if (field) {
            const raw = field.fromMqtt ? field.fromMqtt(normalized) : normalized;
            const value = coerceFieldValue(raw, field.type);
            for (const listener of this.valueListeners) {
                listener(parsed.type, parsed.id, field, value);
            }
        }

        if (parsed.type === 'chargepoint') {
            const controlField = CONTROL_LIVE_LOOKUP.get(parsed.fieldPath);
            if (controlField) {
                const raw = controlField.fromMqtt ? controlField.fromMqtt(normalized) : normalized;
                const value = coerceFieldValue(raw, controlField.type);
                for (const listener of this.controlValueListeners) {
                    listener(parsed.id, controlField.controlStateId, value);
                }
            }
        }
        // a field matching neither lookup is a real field we don't map yet, or a set/config topic
        // we don't route - not an error either way.
    }

    /** Routes the two id-less topic shapes parseSimpleApiTopic can never match - see their own parsers' docs. */
    private handleTotalOrHomeConsumptionMessage(topic: string, payload: string): void {
        const normalized = normalizeMqttValue(payload);

        const total = parseTotalTopic(topic);
        if (total) {
            const field = TOTAL_FIELD_LOOKUP[total.type].get(total.fieldPath);
            if (field) {
                const raw = field.fromMqtt ? field.fromMqtt(normalized) : normalized;
                const value = coerceFieldValue(raw, field.type);
                for (const listener of this.totalValueListeners) {
                    listener(total.type, field, value);
                }
            }
            return;
        }

        const homeConsumption = parseHomeConsumptionTopic(topic);
        if (homeConsumption) {
            const field = HOME_CONSUMPTION_FIELD_LOOKUP.get(homeConsumption.fieldPath);
            if (field) {
                const raw = field.fromMqtt ? field.fromMqtt(normalized) : normalized;
                const value = coerceFieldValue(raw, field.type);
                for (const listener of this.homeConsumptionValueListeners) {
                    listener(field, value);
                }
            }
        }
    }
}
