import type { AdapterInstance } from '@iobroker/adapter-core';
import assert from 'node:assert/strict';
import { Library } from './library';
import { LOCK } from './lock';
import { NODES } from './nodes';
import { getActionId, getActionStateName, getNukiHex, NukiDevices } from './nuki-tools';
import { OPENER } from './opener';

describe('getActionId', () => {
    for (const [type, { ACTIONS }] of Object.entries({ LOCK, OPENER })) {
        for (const [id, name] of Object.entries(ACTIONS)) {
            it(`finds the ${type} action ${name}`, () => {
                assert.equal(getActionId(ACTIONS, getActionStateName(name)), Number(id));
            });
        }
    }

    it('returns -1 for states that are no action', () => {
        assert.equal(getActionId(LOCK.ACTIONS, 'lockState'), -1);
    });
});

describe('getNukiHex', () => {
    it('is the same for the IDs of the Bridge API and of the Web API', () => {
        assert.equal(getNukiHex(0x1234abcd), '1234abcd');
        assert.equal(getNukiHex(0x41234abcd), '1234abcd');
    });
});

describe('Ring of the Opener', () => {
    const RING_STATE = 'openers.door.state.ringState';
    let library: Library;
    let devices: NukiDevices;
    let rings: unknown[];

    beforeEach(() => {
        rings = [];
        const adapter = {
            namespace: 'nuki-extended.0',
            log: { debug: () => {}, warn: () => {}, error: () => {} },
            subscribeStates: () => {},
            setObjectNotExists: (_id: string, _obj: unknown, callback: () => void) => callback(),
            setState: (id: string, state: { val: unknown }) => {
                if (id === RING_STATE) {
                    rings.push(state.val);
                }
                return Promise.resolve(id);
            },
        } as unknown as AdapterInstance;
        library = new Library(adapter, { nodes: NODES });
        devices = new NukiDevices(adapter, library);
    });

    function update(ringactionTimestamp: string, ringactionState = true): void {
        devices.update({
            nukiId: 5,
            name: 'Door',
            deviceType: 2,
            state: { state: 1, ringactionState, ringactionTimestamp },
        });
    }

    it('writes every new ring', () => {
        update('2026-01-01T10:00:00+00:00');
        update('2026-01-01T10:05:00+00:00');
        assert.deepEqual(rings, [true, true]);
    });

    it('does not repeat a known ring, also with another time format or after an older one', () => {
        update('2026-01-01T10:05:00+00:00');
        update('2026-01-01T10:05:00.000Z');
        update('2026-01-01T10:00:00+00:00');
        update('2026-01-01T10:05:00+00:00');
        assert.deepEqual(rings, [true]);
    });

    it('writes no ring, if only the time is new', () => {
        update('2026-01-01T10:00:00+00:00', false);
        update('2026-01-01T10:05:00+00:00', false);
        assert.deepEqual(rings, [false]);
    });

    it('does not repeat the ring of the previous run after a restart', () => {
        library.setDeviceState(RING_STATE, true);
        library.setDeviceState('openers.door.state.ringStateUpdate', '2026-01-01T10:00:00+00:00');
        update('2026-01-01T10:00:00+00:00');
        assert.deepEqual(rings, []);
        update('2026-01-01T10:05:00+00:00');
        assert.deepEqual(rings, [true]);
    });
});

describe('Door sensor', () => {
    function getClosed(state: Record<string, unknown>): unknown {
        const adapter = {
            namespace: 'nuki-extended.0',
            log: { debug: () => {}, warn: () => {}, error: () => {} },
            subscribeStates: () => {},
            setObjectNotExists: (_id: string, _obj: unknown, callback: () => void) => callback(),
            setState: (id: string) => Promise.resolve(id),
        } as unknown as AdapterInstance;
        const library = new Library(adapter, { nodes: NODES });
        new NukiDevices(adapter, library).update({ nukiId: 5, name: 'Door', deviceType: 4, state });
        return library.getDeviceState('smartlocks.door.state.closed');
    }

    it('shows only a closed door as closed', () => {
        assert.equal(getClosed({ doorsensorState: 2 }), true);
        assert.equal(getClosed({ doorState: 2 }), true);
        // opened, unknown, calibrating and the additional unknown state of the Web API
        for (const door of [3, 4, 5, 255]) {
            assert.equal(getClosed({ doorsensorState: door }), false, `Bridge API ${door}`);
            assert.equal(getClosed({ doorState: door }), false, `Web API ${door}`);
        }
    });

    it('creates no state without an active sensor at the bridge', () => {
        assert.equal(getClosed({ doorsensorState: 1 }), null);
    });
});
