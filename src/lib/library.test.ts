import type { AdapterInstance } from '@iobroker/adapter-core';
import assert from 'node:assert/strict';
import { Library } from './library';

describe('Library', () => {
    let written: [string, unknown][];
    let database: Record<string, { val: unknown }>;
    let library: Library;
    let objects: Record<string, unknown>;
    let types: [string, unknown][];

    beforeEach(() => {
        written = [];
        database = {};
        objects = {};
        types = [];
        const adapter = {
            namespace: 'nuki-extended.0',
            log: { debug: () => {}, warn: () => {}, error: () => {} },
            subscribeStates: () => {},
            setObjectNotExists: (_id: string, _obj: unknown, callback: () => void) => callback(),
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
        library = new Library(adapter as unknown as AdapterInstance);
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
