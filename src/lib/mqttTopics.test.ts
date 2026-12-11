import { expect } from 'chai';
import { parseSimpleApiTopic, parseTotalTopic, SIMPLE_API_SUBSCRIBE_FILTERS } from './mqttTopics';

// Every topic below was seen verbatim in a read-only mosquitto_sub capture against a real openWB
// device (see project memory) - not guessed.
describe('parseSimpleApiTopic', () => {
    it('parses a plain nested get/ field (counter/battery/pv/consumer shape)', () => {
        expect(parseSimpleApiTopic('openWB/simpleAPI/counter/6/get/power')).to.deep.equal({
            type: 'counter',
            id: 6,
            fieldPath: 'power',
        });
    });

    it('strips the get/ prefix so nested and flat mirrors resolve to the same fieldPath', () => {
        expect(parseSimpleApiTopic('openWB/simpleAPI/chargepoint/4/get/power')).to.deep.equal({
            type: 'chargepoint',
            id: 4,
            fieldPath: 'power',
        });
        expect(parseSimpleApiTopic('openWB/simpleAPI/chargepoint/4/power')).to.deep.equal({
            type: 'chargepoint',
            id: 4,
            fieldPath: 'power',
        });
    });

    it('maps the "bat" wire segment to the internal "battery" type', () => {
        expect(parseSimpleApiTopic('openWB/simpleAPI/bat/8/get/soc')).to.deep.equal({
            type: 'battery',
            id: 8,
            fieldPath: 'soc',
        });
    });

    it('keeps a multi-segment nested field path intact', () => {
        expect(parseSimpleApiTopic('openWB/simpleAPI/chargepoint/4/get/connected_vehicle/soc/soc')).to.deep.equal({
            type: 'chargepoint',
            id: 4,
            fieldPath: 'connected_vehicle/soc/soc',
        });
    });

    it('keeps 1-based phase indices intact', () => {
        expect(parseSimpleApiTopic('openWB/simpleAPI/pv/9/get/currents/1')).to.deep.equal({
            type: 'pv',
            id: 9,
            fieldPath: 'currents/1',
        });
    });

    it('does not match the id-less "lowest ID" convenience mirror', () => {
        expect(parseSimpleApiTopic('openWB/simpleAPI/chargepoint/get/power')).to.be.undefined;
        expect(parseSimpleApiTopic('openWB/simpleAPI/pv/get/daily_exported')).to.be.undefined;
    });

    it('does not match an unrelated topic', () => {
        expect(parseSimpleApiTopic('openWB/simpleAPI/revision')).to.be.undefined;
        expect(parseSimpleApiTopic('openWB/chargepoint/4/get/power')).to.be.undefined;
    });
});

describe('parseTotalTopic', () => {
    // pv/chargepoint confirmed live (see header comment); bat/consumer are new in
    // openWB/core#4182 and not yet live-verified against an updated device - these two cases test
    // the parsing logic itself, not a claim about the real device's wire shape.
    it('keeps chargepoint flat (no get/ prefix)', () => {
        expect(parseTotalTopic('openWB/simpleAPI/chargepoint/total/power')).to.deep.equal({
            type: 'chargepoint',
            fieldPath: 'power',
        });
    });

    it('strips the get/ prefix pv nests its total fields under', () => {
        expect(parseTotalTopic('openWB/simpleAPI/pv/total/get/power')).to.deep.equal({
            type: 'pv',
            fieldPath: 'power',
        });
    });

    it('maps the "bat" wire segment to the internal "battery" type, under get/', () => {
        expect(parseTotalTopic('openWB/simpleAPI/bat/total/get/power')).to.deep.equal({
            type: 'battery',
            fieldPath: 'power',
        });
    });

    it('parses consumer totals under get/', () => {
        expect(parseTotalTopic('openWB/simpleAPI/consumer/total/get/daily_imported')).to.deep.equal({
            type: 'consumer',
            fieldPath: 'daily_imported',
        });
    });

    it('does not match an unrelated topic', () => {
        expect(parseTotalTopic('openWB/simpleAPI/counter/total/get/power')).to.be.undefined;
        expect(parseTotalTopic('openWB/simpleAPI/pv/4/get/power')).to.be.undefined;
    });
});

describe('subscribe filters', () => {
    it('has one filter per simpleAPI-backed type, using the wire segment names', () => {
        expect(SIMPLE_API_SUBSCRIBE_FILTERS).to.include('openWB/simpleAPI/chargepoint/+/#');
        expect(SIMPLE_API_SUBSCRIBE_FILTERS).to.include('openWB/simpleAPI/bat/+/#');
        expect(SIMPLE_API_SUBSCRIBE_FILTERS).to.include('openWB/simpleAPI/counter/+/#');
        expect(SIMPLE_API_SUBSCRIBE_FILTERS).to.include('openWB/simpleAPI/pv/+/#');
        expect(SIMPLE_API_SUBSCRIBE_FILTERS).to.include('openWB/simpleAPI/consumer/+/#');
    });
});
