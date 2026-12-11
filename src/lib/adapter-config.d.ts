// This file extends the AdapterConfig type from "@iobroker/types"

// Augment the globally declared type ioBroker.AdapterConfig
declare global {
    namespace ioBroker {
        interface AdapterConfig {
            /** hostname or IP address of the openWB device - shared by the HTTP and MQTT sides. */
            host: string;
            /**
             * Drives both legs at once: HTTP uses https/443 and MQTT uses mqtts://8883 with
             * openWB's self-signed certificate accepted automatically when true, http/80 and plain
             * mqtt://1883 when false. There is no separate port field - openWB always serves both
             * protocols on their standard port for the chosen security level.
             */
            secure: boolean;
            /**
             * openWB user account, used for both the HTTP simpleAPI (sent as request params) and
             * the MQTT broker (used as connection credentials) - the new simpleAPI backend checks
             * both against the same broker. Leave both empty for anonymous access.
             */
            username: string;
            password: string;
            /** HTTP request timeout in ms - used for writes (control states) and Test connection */
            requestTimeoutMs: number;
            /** minutes between automatic checks for newly-observed component IDs (see MqttReader) */
            discoveryIntervalMin: number;
            /**
             * JSON-encoded ComponentTableRow[] (see lib/componentTable.ts) - the single source of
             * truth for which component IDs are known and enabled. Populated by the admin UI's
             * Components tab, either from a "Probe now" run (reads MqttReader's already-observed
             * IDs, no network round-trip needed) or added by hand, and merged into automatically by
             * the background rediscovery timer when it finds IDs not already present.
             */
            componentTable: string;
            /**
             * Instance-wide display unit for every Wh-denominated field (cumulative imported/exported
             * energy and their daily/monthly/yearly variants, across every component type) - see
             * stateDefinitions.ts's scaleEnergyValue. The wire value is always Wh; "kWh" divides by
             * 1000 and rounds to 2 decimal places for display, matching openWB's own convention for
             * fields that are natively kWh (instantChargingAmount/pvChargingAmount) - those are
             * unaffected either way, since they're not Wh on the wire to begin with.
             */
            energyUnit: 'Wh' | 'kWh';
        }
    }
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export {};
