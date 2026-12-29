import type { AdapterInstance } from '@iobroker/adapter-core';
import assert from 'node:assert/strict';
import { Library } from './library';
import { NODES } from './nodes';

describe('Library', () => {
    let written: [string, unknown][];
    let database: Record<string, { val: unknown }>;
    let library: Library;
    let objects: Record<string, unknown>;
    let types: [string, unknown][];
    let created: [string, string][];

    beforeEach(() => {
        written = [];
        database = {};
        objects = {};
        types = [];
        created = [];
        const adapter = {
            namespace: 'nuki-extended.0',
            log: { debug: () => {}, warn: () => {}, error: () => {} },
            subscribeStates: () => {},
            setObjectNotExists: (id: string, obj: { type: string }, callback: () => void) => {
                created.push([id, obj.type]);
                callback();
            },
            setObjectNotExistsAsync: () => Promise.resolve(),
            getStatesAsync: () => Promise.resolve(database),
            getAdapterObjectsAsync: () => Promise.resolve(objects),
            extendObject: (id: string, obj: { common: { type: unknown } }) => {
                types.push([id, obj.common.type]);
                return Promise.resolve();
            },
            setState: (id: string, state: unknown) => {
                const val = typeof state === 'object' ? (state as { val: unknown }).val : state;
                written.push([id, val]);
                database[`nuki-extended.0.${id}`] = { val };
                return Promise.resolve(id);
            },
        };
        library = new Library(adapter as unknown as AdapterInstance, { nodes: NODES });
    });

    // #536: the instance was yellow after every second restart
    for (const previous of [true, false]) {
        it(`shows the connection, if it was ${previous} in the previous run`, async () => {
            database['nuki-extended.0.info.connection'] = { val: previous };
            await library.initialize();
            library.set(Library.CONNECTION, true);
            assert.deepEqual(written, [
                ['info.connection', false],
                ['info.connection', true],
            ]);
        });
    }

    it('corrects the type of an existing state only once', async () => {
        database['nuki-extended.0.uptime'] = { val: '5' };
        objects['nuki-extended.0.uptime'] = { type: 'state', common: { type: 'string' } };
        await library.initialize();
        const node = { node: 'uptime', description: 'Uptime', type: 'number' as const };
        library.set(node, null);
        library.set(node, 5);
        await new Promise(resolve => setImmediate(resolve));
        library.set(node, 6);
        assert.deepEqual(types, [['uptime', 'number']]);
        assert.deepEqual(written.slice(1), [
            ['uptime', null],
            ['uptime', 5],
            ['uptime', 6],
        ]);
    });

    it('writes battery values also without a change', () => {
        library.readData('', { state: { batteryCritical: false, mode: 2 } }, 'smartlocks.door');
        library.readData('', { state: { batteryCritical: false, mode: 2 } }, 'smartlocks.door');
        assert.deepEqual(written, [
            ['smartlocks.door.state.batteryCritical', false],
            ['smartlocks.door.state.mode', 2],
            ['smartlocks.door.state.batteryCritical', false],
        ]);
    });

    const bridgeInfo = {
        versions: { firmwareVersion: '1' },
        scanResults: [{ name: 'a' }, { name: 'b' }],
        actions: { reboot: false },
    };

    it('creates the channels of the bridge before their states', () => {
        library.readData('', bridgeInfo, 'bridges.home');
        assert.deepEqual(created, [
            ['bridges.home.versFirmware', 'state'],
            ['bridges.home.scanResults', 'channel'],
            ['bridges.home.scanResults.0', 'channel'],
            ['bridges.home.scanResults.0.name', 'state'],
            ['bridges.home.scanResults.1', 'channel'],
            ['bridges.home.scanResults.1.name', 'state'],
            ['bridges.home.actions', 'channel'],
            ['bridges.home.actions.reboot', 'state'],
        ]);
        assert.deepEqual(written, [
            ['bridges.home.versFirmware', '1'],
            ['bridges.home.scanResults.0.name', 'a'],
            ['bridges.home.scanResults.1.name', 'b'],
            ['bridges.home.actions.reboot', false],
        ]);
    });

    it('creates only the missing channels of the bridge, if the states exist already', async () => {
        database['nuki-extended.0.bridges.home.versFirmware'] = { val: '1' };
        database['nuki-extended.0.bridges.home.scanResults.0.name'] = { val: 'a' };
        database['nuki-extended.0.bridges.home.scanResults.1.name'] = { val: 'b' };
        database['nuki-extended.0.bridges.home.actions.reboot'] = { val: false };
        await library.initialize();
        library.readData('', bridgeInfo, 'bridges.home');
        assert.deepEqual(created, [
            ['bridges.home.scanResults', 'channel'],
            ['bridges.home.scanResults.0', 'channel'],
            ['bridges.home.scanResults.1', 'channel'],
            ['bridges.home.actions', 'channel'],
        ]);
        // no state is written again
        assert.deepEqual(written, [['info.connection', false]]);
    });

    it('writes only changed values, except with force', () => {
        const node = { node: 'test', description: 'Test' };
        library.set(node, 1);
        library.set(node, 1);
        library.set(node, 2);
        library.set(node, 2, { force: true });
        assert.deepEqual(
            written.map(([, val]) => val),
            [1, 2, 2],
        );
    });
});
