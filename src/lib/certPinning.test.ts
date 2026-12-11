import { expect } from 'chai';
import type { MqttClient } from 'mqtt';
import { checkCertificatePin, pinMqttCertificate, type CertPinStore } from './certPinning';

/** A no-op ioBroker.Log that records info()/warn() calls, for asserting on pinning's own messages. */
function fakeLog(): { log: ioBroker.Log; infos: string[]; warnings: string[] } {
    const infos: string[] = [];
    const warnings: string[] = [];
    const log = {
        silly: () => undefined,
        debug: () => undefined,
        info: (message: string) => infos.push(message),
        warn: (message: string) => warnings.push(message),
        error: () => undefined,
    } as unknown as ioBroker.Log;
    return { log, infos, warnings };
}

/** In-memory CertPinStore, standing in for the real ioBroker-state-backed one. */
function fakeStore(initial?: string): CertPinStore {
    let pinned = initial;
    return {
        get: () => pinned,
        set: (fingerprint: string) => {
            pinned = fingerprint;
        },
    };
}

describe('checkCertificatePin', () => {
    it('refuses a peer that presented no certificate at all', () => {
        const { log, warnings } = fakeLog();
        const store = fakeStore();
        const result = checkCertificatePin(undefined, store, log, 'HTTPS', 'info.pinnedHttpsCertFingerprint');
        expect(result).to.deep.equal({ ok: false, error: 'HTTPS peer presented no certificate' });
        expect(warnings).to.deep.equal([]);
        expect(store.get()).to.be.undefined;
    });

    it('pins and allows the first fingerprint ever seen', () => {
        const { log, infos } = fakeLog();
        const store = fakeStore();
        const result = checkCertificatePin('AA:BB', store, log, 'HTTPS', 'info.pinnedHttpsCertFingerprint');
        expect(result).to.deep.equal({ ok: true });
        expect(store.get()).to.equal('AA:BB');
        expect(infos).to.have.length(1);
        expect(infos[0]).to.include('AA:BB');
    });

    it('allows a fingerprint matching the existing pin, silently', () => {
        const { log, infos, warnings } = fakeLog();
        const store = fakeStore('AA:BB');
        const result = checkCertificatePin('AA:BB', store, log, 'MQTTS', 'info.pinnedMqttsCertFingerprint');
        expect(result).to.deep.equal({ ok: true });
        expect(infos).to.deep.equal([]);
        expect(warnings).to.deep.equal([]);
    });

    it('refuses and warns on a fingerprint that no longer matches the pin', () => {
        const { log, warnings } = fakeLog();
        const store = fakeStore('AA:BB');
        const result = checkCertificatePin('CC:DD', store, log, 'MQTTS', 'info.pinnedMqttsCertFingerprint');
        expect(result).to.deep.equal({ ok: false, error: 'MQTTS certificate fingerprint mismatch' });
        expect(store.get()).to.equal('AA:BB');
        expect(warnings).to.have.length(1);
        expect(warnings[0]).to.include('AA:BB');
        expect(warnings[0]).to.include('CC:DD');
        expect(warnings[0]).to.include('info.pinnedMqttsCertFingerprint');
    });
});

/** A minimal stand-in for mqtt.js's TLSSocket-shaped `.stream`, fired manually instead of a real handshake. */
interface FakeSocket {
    getPeerCertificate(): { fingerprint256?: string };
    once(event: string, cb: () => void): void;
    destroy(err?: Error): void;
    destroyed: boolean;
    destroyError?: Error;
    fireSecureConnect(): void;
}

function fakeSocket(fingerprint: string | undefined): FakeSocket {
    let handler: (() => void) | undefined;
    const socket: FakeSocket = {
        getPeerCertificate: () => (fingerprint ? { fingerprint256: fingerprint } : {}),
        once: (event, cb) => {
            if (event === 'secureConnect') {
                handler = cb;
            }
        },
        destroy: err => {
            socket.destroyed = true;
            socket.destroyError = err;
        },
        destroyed: false,
        fireSecureConnect: () => handler?.(),
    };
    return socket;
}

describe('pinMqttCertificate', () => {
    it('pins the initial stream on its secureConnect', () => {
        const { log } = fakeLog();
        const store = fakeStore();
        const socket = fakeSocket('AA:BB');
        const client = { stream: socket } as unknown as MqttClient;

        pinMqttCertificate(client, store, log, 'info.pinnedMqttsCertFingerprint');
        socket.fireSecureConnect();

        expect(store.get()).to.equal('AA:BB');
        expect(socket.destroyed).to.be.false;
    });

    it('re-attaches pinning to a new stream mqtt.js assigns after a reconnect', () => {
        const { log } = fakeLog();
        const store = fakeStore('AA:BB');
        const initialSocket = fakeSocket('AA:BB');
        const client = { stream: initialSocket } as unknown as MqttClient;
        pinMqttCertificate(client, store, log, 'info.pinnedMqttsCertFingerprint');
        initialSocket.fireSecureConnect();

        // mqtt.js replaces `client.stream` with a brand-new socket on every reconnect.
        const reconnectSocket = fakeSocket('CC:DD');
        (client as unknown as { stream: FakeSocket }).stream = reconnectSocket;
        reconnectSocket.fireSecureConnect();

        expect(reconnectSocket.destroyed).to.be.true;
        expect(reconnectSocket.destroyError?.message).to.include('fingerprint mismatch');
    });
});
