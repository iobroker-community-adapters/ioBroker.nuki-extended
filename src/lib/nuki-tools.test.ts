import assert from 'node:assert/strict';
import { LOCK } from './lock';
import { getActionId, getActionStateName, getNukiHex } from './nuki-tools';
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
