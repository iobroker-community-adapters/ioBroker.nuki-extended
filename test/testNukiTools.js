const assert = require('node:assert');
const NukiTools = require('../lib/nuki-tools');
const LOCK = require('../_LOCK.js');
const OPENER = require('../_OPENER.js');

describe('NukiTools.getActionId', () => {
    for (const [type, { ACTIONS }] of Object.entries({ LOCK, OPENER })) {
        for (const [id, name] of Object.entries(ACTIONS)) {
            const stateName = name.replace(/ /g, '_');
            it(`finds ${type} action ${stateName}`, () => {
                assert.strictEqual(NukiTools.getActionId(ACTIONS, stateName), Number(id));
            });
        }
    }

    it('returns -1 for states that are no action', () => {
        assert.strictEqual(NukiTools.getActionId(LOCK.ACTIONS, 'lockState'), -1);
    });
});
