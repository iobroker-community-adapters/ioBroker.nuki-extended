import type { AdapterInstance } from '@iobroker/adapter-core';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NukiDeviceManagement } from './device-management';
import { Library } from './library';
import { NODES } from './nodes';
import { NukiDevices } from './nuki-tools';
import type { NukiDevice } from './types';

const I18N = join(__dirname, '..', '..', 'i18n');

describe('Device manager', () => {
    const usedTexts = new Set<string>();
    let executed: [string, number][];
    let success: boolean;
    let replies: Record<string, any>[];
    let timers: (() => void)[];
    let guiCommands: string[];
    let onMessage: (msg: Partial<ioBroker.Message>) => void;
    let devices: NukiDevices;

    beforeEach(() => {
        executed = [];
        replies = [];
        timers = [];
        guiCommands = [];
        success = true;
        const adapter = {
            namespace: 'nuki-extended.0',
            log: { debug: () => {}, warn: assert.fail, error: assert.fail },
            on: (_event: string, handler: typeof onMessage) => (onMessage = handler),
            subscribeStates: () => {},
            getObjectAsync: () => Promise.resolve({}),
            setObjectNotExists: (_id: string, _obj: unknown, callback: () => void) => callback(),
            setTimeout: (callback: () => void) => timers.push(callback),
            setState: (id: string, state: string) => {
                if (id === 'info.deviceManager') {
                    guiCommands.push(JSON.parse(state).command);
                }
                return Promise.resolve(id);
            },
            sendTo: (_to: string, _command: string, message: Record<string, any>) => replies.push(message),
        } as unknown as AdapterInstance;
        const library = new Library(adapter, { nodes: NODES });
        devices = new NukiDevices(adapter, library);
        const getTranslatedObject = (key: string, ...args: any[]): ioBroker.Translated => {
            usedTexts.add(key);
            return { en: key.replace('%s', args[0]) };
        };
        new NukiDeviceManagement(
            adapter,
            library,
            devices,
            { getTranslatedObject, translate: key => key, t: key => key },
            (device: NukiDevice, action: number) => {
                executed.push([device.name, action]);
                return Promise.resolve(success);
            },
        );
    });

    async function send(command: string, message?: unknown): Promise<Record<string, any>> {
        const count = replies.length;
        onMessage({
            command,
            message,
            _id: 1,
            from: 'admin.0',
            callback: { id: 1, message: null, ack: false, time: 0 },
        });
        for (let i = 0; i < 100 && replies.length === count; i++) {
            await new Promise(resolve => setImmediate(resolve));
        }
        assert.ok(replies.length > count, `No answer to ${command}`);
        return replies[replies.length - 1];
    }

    function addDevices(): void {
        devices.update({
            nukiId: 0x1234abcd,
            name: 'Front',
            deviceType: 4,
            state: { state: 1, doorsensorState: 2, batteryCritical: false },
        });
        devices.update({ nukiId: 5, name: 'Intercom', deviceType: 2, state: { state: 1, doorsensorState: 0 } });
        devices.update({
            nukiHexId: 'c',
            name: 'Box',
            deviceType: 1,
            serverState: 0,
            state: { batteryChargeState: 80 },
        });
    }

    async function load(): Promise<Record<string, any>[]> {
        addDevices();
        const result = await send('dm:loadDevices');
        return result.add || result.devices || result;
    }

    it('shows all devices with their state', async () => {
        const [box, front, intercom] = await load();
        assert.equal(front.id, '1234abcd');
        assert.equal(front.name, 'Front');
        assert.deepEqual(front.status, {
            battery: {
                stateId: 'nuki-extended.0.smartlocks.front.state.batteryCritical',
                mapping: { true: false, false: true },
            },
        });
        assert.deepEqual(
            front.indicators.map((indicator: Record<string, any>) => indicator.value.stateId),
            ['nuki-extended.0.smartlocks.front.state.lockState', 'nuki-extended.0.smartlocks.front.state.doorState'],
        );
        // there is no active door sensor
        assert.deepEqual(
            intercom.indicators.map((indicator: Record<string, any>) => indicator.id),
            ['lockState'],
        );
        assert.equal(box.status.connection.stateId, 'nuki-extended.0.boxs.box.info.serverState');
        assert.equal(box.status.battery.stateId, 'nuki-extended.0.boxs.box.state.batteryChargeState');
        assert.deepEqual(box.actions || [], []);
    });

    it('asks before every action that may open the door', async () => {
        const [, front, intercom] = await load();
        const withoutConfirmation = (device: Record<string, any>): string[] =>
            device.actions
                .filter((action: Record<string, any>) => !action.confirmation?.en.includes(`"${device.name}"`))
                .map((action: Record<string, any>) => action.title.en);
        assert.deepEqual(withoutConfirmation(front), ['Lock']);
        assert.deepEqual(withoutConfirmation(intercom), ['Deactivate Ring to Open', 'Deactivate continuous mode']);
    });

    it('executes an action', async () => {
        await load();
        await send('dm:deviceAction', { deviceId: '1234abcd', actionId: 'action3' });
        assert.deepEqual(executed, [['Front', 3]]);
    });

    it('reports a failed action', async () => {
        await load();
        success = false;
        const result = await send('dm:deviceAction', { deviceId: '1234abcd', actionId: 'action1' });
        assert.match(JSON.stringify(result), /The action failed/);
    });

    it('updates admin once after new devices were found', async () => {
        addDevices();
        assert.equal(timers.length, 1);
        timers[0]();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(guiCommands, ['all']);
        addDevices();
        assert.equal(timers.length, 1);
    });

    it('is translated to all languages', async () => {
        await send('dm:instanceInfo');
        const files = readdirSync(I18N);
        assert.equal(files.length, 11);
        for (const file of files) {
            const texts = JSON.parse(readFileSync(join(I18N, file), 'utf8')) as Record<string, string>;
            // the files also contain the texts of the web component
            for (const key of usedTexts) {
                assert.ok(texts[key], `${file}: ${key}`);
            }
            for (const [key, text] of Object.entries(texts)) {
                assert.ok(text, `${file}: ${key}`);
                assert.equal(text.includes('%s'), key.includes('%s'), `${file}: ${key}`);
            }
        }
    });
});
