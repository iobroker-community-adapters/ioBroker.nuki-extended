import type { AdapterInstance } from '@iobroker/adapter-core';
import { Bridge } from 'nuki-bridge-api';
import assert from 'node:assert/strict';
import { BridgeApi } from './bridge-api';
import { Library } from './library';
import { NODES } from './nodes';
import { NukiDevices } from './nuki-tools';
import type { WebApi } from './web-api';

const ANSWERS = {
    _getBridgeType: undefined, // called by the constructor
    list: [{ nukiId: 5, name: 'Door', deviceType: 4, nuki: {}, lastKnownState: { state: 1 } }],
    info: { serverConnected: true },
    getCallbacks: [],
    addCallback: { callbackId: 0, url: 'http://127.0.0.1:0/nuki-api-bridge' },
};

describe('BridgeApi', () => {
    const prototype = Bridge.prototype as unknown as Record<string, unknown>;
    const originalMethods = Object.fromEntries(Object.keys(ANSWERS).map(name => [name, prototype[name]]));

    let error: Error | null;
    let requests: string[];
    let timers: { callback: () => void; delay: number }[];
    let logs: string[];
    let devices: NukiDevices;
    let api: BridgeApi;

    beforeEach(() => {
        error = null;
        requests = [];
        timers = [];
        logs = [];
        for (const [name, answer] of Object.entries(ANSWERS)) {
            prototype[name] = () => {
                requests.push(name);
                return error && answer ? Promise.reject(error) : Promise.resolve(structuredClone(answer));
            };
        }

        const log = (message: string): number => logs.push(message);
        const adapter = {
            namespace: 'nuki-extended.0',
            config: {
                bridges: [{ bridge_name: 'B', bridge_ip: '127.0.0.1', bridge_token: 't', bridge_id: 1, active: true }],
                refreshBridgeApiType: 'callback',
                callbackIp: '127.0.0.1',
                callbackPort: 0, // any free port
            },
            log: { silly: () => {}, debug: () => {}, info: log, warn: log, error: log },
            subscribeStates: () => {},
            setObjectNotExists: (_id: string, _obj: unknown, callback: () => void) => callback(),
            getStatesAsync: () => Promise.resolve({}),
            setState: (id: string) => Promise.resolve(id),
            setTimeout: (callback: () => void, delay: number) => timers.push({ callback, delay }),
        } as unknown as AdapterInstance;
        const library = new Library(adapter, { nodes: NODES });
        devices = new NukiDevices(adapter, library);
        api = new BridgeApi(adapter, library, devices, {} as WebApi);
    });

    afterEach(() => {
        api.unload();
        Object.assign(prototype, originalMethods);
    });

    // wait until all started requests are processed
    const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 30));

    // execute the pending timers with this delay
    async function runTimers(delay: number): Promise<number> {
        const pending = timers.filter(timer => timer.delay === delay);
        timers = timers.filter(timer => timer.delay !== delay);
        pending.forEach(({ callback }) => callback());
        await settle();
        return pending.length;
    }

    const count = (action: string): number => requests.filter(request => request === action).length;
    const countLogs = (text: string): number => logs.filter(message => message.includes(text)).length;

    it('reads the devices only once, if the bridge is reachable', async () => {
        await api.initialize();
        await settle();
        await runTimers(60_000);
        assert.equal(devices.getAll().length, 1);
        assert.equal(count('list'), 1);
        assert.equal(count('getCallbacks'), 1);
        assert.equal(countLogs('Listening for Nuki events'), 1);
    });

    // #255: nothing worked until the next restart
    it('reads the devices and adds the callback, as soon as an offline bridge is reachable', async () => {
        error = new Error('connect EHOSTUNREACH');
        await api.initialize();
        await settle();
        await runTimers(60_000);
        assert.equal(devices.getAll().length, 0);
        assert.equal(countLogs('Listening for Nuki events'), 0);
        // only the info is requested, as long as the bridge is offline
        assert.equal(count('list'), 1);

        error = null;
        await runTimers(60_000);
        assert.equal(devices.getAll().length, 1);
        assert.ok(devices.get('5')?.instance, 'actions are sent via the bridge');
        assert.equal(count('addCallback'), 1);
        assert.equal(countLogs('Listening for Nuki events'), 1);

        // everything was read, so nothing is repeated
        await runTimers(60_000);
        assert.equal(count('list'), 2);
        assert.equal(count('getCallbacks'), 2);
    });

    it('does not read the devices twice, if the bridge is busy', async () => {
        error = new Error('Response code 503 (Service Unavailable)');
        await api.initialize();
        await settle();
        error = null;
        await runTimers(60_000);
        assert.equal(count('list'), 1);
        assert.equal(await runTimers(10_000), 1);
        assert.equal(count('list'), 2);
        assert.equal(devices.getAll().length, 1);
    });

    it('does not start to listen after the adapter was stopped', async () => {
        error = new Error('connect EHOSTUNREACH');
        await api.initialize();
        await settle();
        error = null;
        const running = runTimers(60_000);
        api.unload();
        await running;
        assert.equal(countLogs('Listening for Nuki events'), 0);
    });
});
