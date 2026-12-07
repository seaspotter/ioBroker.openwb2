/*
 * Non-user-configurable constants. User-configurable values (host, port, discovery interval, ...)
 * live in io-package.json's "native" section / this.config - see adapter-config.d.ts.
 */

/**
 * Component types openWB/simpleAPI# publishes. IO is deliberately excluded: it has no
 * openWB/simpleAPI equivalent at all (simpleAPI_mqtt.py only subscribes to
 * bat/pv/chargepoint/counter+consumer, never io), so supporting it would mean reading the raw,
 * non-simpleAPI openWB/io/states/# namespace - out of scope until/unless that's added upstream.
 */
export const COMPONENT_TYPES = ['chargepoint', 'counter', 'battery', 'pv', 'consumer'] as const;
export type ComponentType = (typeof COMPONENT_TYPES)[number];

/** Component IDs per type - what MqttReader observes and componentTable.ts persists. */
export type ComponentIds = Record<ComponentType, number[]>;

/** Builds a `Record<ComponentType, T>`, calling `factory` once per type. */
export function perComponentType<T>(factory: () => T): Record<ComponentType, T> {
    const result = {} as Record<ComponentType, T>;
    for (const type of COMPONENT_TYPES) {
        result[type] = factory();
    }
    return result;
}

/** A ComponentIds with every type mapped to an empty array. */
export function emptyComponentIds(): ComponentIds {
    return perComponentType(() => []);
}

/**
 * Node's setTimeout/setInterval accept at most a 32-bit signed delay (2^31 - 1 ms, ~24.8 days) -
 * a larger or invalid value runs immediately/unpredictably instead of after the expected delay.
 * Used to guard user-supplied interval/timeout config values before passing them to a timer.
 */
export const MAX_TIMER_MS = 2147483647;

/**
 * Lowest interval accepted for a periodic background check against the openWB device - below this,
 * a fat-fingered or fractional-minute config value (e.g. `discoveryIntervalMin: 0.001`) would hammer
 * it far more often than any legitimate use case needs.
 */
export const MIN_INTERVAL_MS = 10_000;

export const DEFAULT_REQUEST_TIMEOUT_MS = 5000;
export const DEFAULT_DISCOVERY_INTERVAL_MIN = 1440; // 24h

/** openWB's fixed standard ports for each protocol/security combination - never user-configurable. */
export const HTTP_PORT = 80;
export const HTTPS_PORT = 443;
export const MQTT_PORT = 1883;
export const MQTTS_PORT = 8883;
