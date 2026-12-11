import { expect } from 'chai';
import { freshIds, OBSERVED_STALE_MS, MqttReader, type AdapterTimers } from './mqttReader';
import { USER_MANAGEMENT_TOPIC } from './mqttTopics';

/** A no-op ioBroker.Log that records warn() calls, for asserting on MqttReader's own warnings. */
function fakeLog(): { log: ioBroker.Log; warnings: string[] } {
    const warnings: string[] = [];
    const log = {
        silly: () => undefined,
        debug: () => undefined,
        info: () => undefined,
        warn: (message: string) => warnings.push(message),
        error: () => undefined,
    } as unknown as ioBroker.Log;
    return { log, warnings };
}

/**
 * Captures the single pending setTimeout callback instead of actually scheduling it, so
 * PERMISSION_CHECK_DELAY_MS's real 15s delay never has to elapse in a test.
 */
function fakeTimers(): { timers: AdapterTimers; fire: () => void; clearCount: () => number } {
    let pending: (() => void) | undefined;
    let clearCount = 0;
    const timers = {
        // Returns a truthy handle, like the real ioBroker.Timeout would - mqttReader.ts's
        // `if (this.permissionCheckTimer)` guard must see a real value, not undefined.
        setTimeout: (cb: () => void) => {
            pending = cb;
            return {};
        },
        clearTimeout: () => {
            clearCount += 1;
        },
    } as unknown as AdapterTimers;
    return { timers, fire: () => pending?.(), clearCount: () => clearCount };
}

/** Grey-box view onto MqttReader's private surface this suite needs, without a real MQTT connection. */
interface MqttReaderInternals {
    hasCredentials: boolean;
    handleMessage(topic: string, payload: string): void;
    schedulePermissionCheck(): void;
}

function internals(reader: MqttReader): MqttReaderInternals {
    return reader as unknown as MqttReaderInternals;
}

describe('freshIds', () => {
    it('keeps an id last seen exactly at the staleness boundary', () => {
        const observed = new Map([[6, 1000]]);
        expect(freshIds(observed, 1000 + OBSERVED_STALE_MS, OBSERVED_STALE_MS)).to.deep.equal([6]);
    });

    it('drops an id last seen just past the staleness boundary', () => {
        const observed = new Map([[6, 1000]]);
        expect(freshIds(observed, 1000 + OBSERVED_STALE_MS + 1, OBSERVED_STALE_MS)).to.deep.equal([]);
    });

    it('drops a stale id (simulating a component removed from openWB) while keeping a fresh one', () => {
        const now = 10_000_000;
        const observed = new Map([
            [6, now - 1000], // seen a second ago - still real
            [13, now - OBSERVED_STALE_MS - 1], // last seen before the adapter's current connection - gone
        ]);
        expect(freshIds(observed, now, OBSERVED_STALE_MS)).to.deep.equal([6]);
    });

    it('sorts ascending regardless of insertion order', () => {
        const observed = new Map([
            [9, 100],
            [2, 100],
            [5, 100],
        ]);
        expect(freshIds(observed, 100, OBSERVED_STALE_MS)).to.deep.equal([2, 5, 9]);
    });

    it('returns an empty array for an empty map', () => {
        expect(freshIds(new Map(), Date.now(), OBSERVED_STALE_MS)).to.deep.equal([]);
    });
});

// These exercise MqttReader's private message-handling/timer logic directly (see `internals()`
// above) rather than through a real MQTT connection - connect() itself (an actual mqtt.connect()
// socket) is out of scope for a unit test.
describe('MqttReader user-management warnings', () => {
    it('warns once when user management is active but no openWB user is configured, even if the retained message is redelivered', () => {
        const { log, warnings } = fakeLog();
        const reader = internals(new MqttReader(log, fakeTimers().timers));

        reader.handleMessage(USER_MANAGEMENT_TOPIC, 'true');
        reader.handleMessage(USER_MANAGEMENT_TOPIC, 'true'); // simulates redelivery on a resubscribe

        expect(warnings).to.have.lengthOf(1);
        expect(warnings[0]).to.include('no openWB user is configured');
    });

    it('does not warn when an openWB user is configured', () => {
        const { log, warnings } = fakeLog();
        const reader = internals(new MqttReader(log, fakeTimers().timers));
        reader.hasCredentials = true;

        reader.handleMessage(USER_MANAGEMENT_TOPIC, 'true');

        expect(warnings).to.have.lengthOf(0);
    });

    it('does not warn when user management is inactive', () => {
        const { log, warnings } = fakeLog();
        const reader = internals(new MqttReader(log, fakeTimers().timers));

        reader.handleMessage(USER_MANAGEMENT_TOPIC, 'false');

        expect(warnings).to.have.lengthOf(0);
    });
});

describe('MqttReader permission-check timer', () => {
    it('warns if user management is active and nothing arrived by the time the timer fires', () => {
        const { log, warnings } = fakeLog();
        const { timers, fire } = fakeTimers();
        const reader = internals(new MqttReader(log, timers));
        reader.hasCredentials = true; // isolate from the "no user configured" warning above
        reader.handleMessage(USER_MANAGEMENT_TOPIC, 'true');

        reader.schedulePermissionCheck();
        fire();

        expect(warnings).to.have.lengthOf(1);
        expect(warnings[0]).to.include('no data arrived');
    });

    it('does not warn once something has been observed', () => {
        const { log, warnings } = fakeLog();
        const { timers, fire } = fakeTimers();
        const reader = internals(new MqttReader(log, timers));
        reader.hasCredentials = true;
        reader.handleMessage(USER_MANAGEMENT_TOPIC, 'true');
        reader.handleMessage('openWB/simpleAPI/counter/6/get/power', '1234');

        reader.schedulePermissionCheck();
        fire();

        expect(warnings).to.have.lengthOf(0);
    });

    it('does not warn when user management is inactive, even if nothing arrived', () => {
        const { log, warnings } = fakeLog();
        const { timers, fire } = fakeTimers();
        const reader = internals(new MqttReader(log, timers));

        reader.schedulePermissionCheck();
        fire();

        expect(warnings).to.have.lengthOf(0);
    });

    it('cancels the previous timer instead of stacking a second one', () => {
        const { timers, clearCount } = fakeTimers();
        const reader = internals(new MqttReader(fakeLog().log, timers));

        reader.schedulePermissionCheck();
        reader.schedulePermissionCheck();

        expect(clearCount()).to.equal(1);
    });
});
