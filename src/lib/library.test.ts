import type { AdapterInstance } from '@iobroker/adapter-core';
import assert from 'node:assert/strict';
import { Library } from './library';

describe('Library', () => {
    let written: [string, unknown][];
    let database: Record<string, { val: unknown }>;
    let library: Library;

    beforeEach(() => {
        written = [];
        database = {};
        const adapter = {
            namespace: 'nuki-extended.0',
            log: { debug: () => {}, warn: () => {}, error: () => {} },
            subscribeStates: () => {},
            setObjectNotExists: (_id: string, _obj: unknown, callback: () => void) => callback(),
            setObjectNotExistsAsync: () => Promise.resolve(),
            getStatesAsync: () => Promise.resolve(database),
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
