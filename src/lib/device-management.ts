import type { AdapterInstance, I18n } from '@iobroker/adapter-core';
import {
    DeviceManagement,
    type ActionContext,
    type DeviceAction,
    type DeviceInfo,
    type DeviceLoadContext,
    type DeviceStatus,
    type InstanceDetails,
    type StatusIndicator,
} from '@iobroker/dm-utils';
import type { Library } from './library';
import type { NukiDevices } from './nuki-tools';
import type { NukiDevice } from './types';

type Translator = Awaited<ReturnType<typeof I18n.init>>;

/** Time in ms that admin waits for the result of an action. The bridge needs some seconds to reach the device */
const ACTION_TIMEOUT = 60_000;
/** Delay in ms to create the states of all new devices, before admin loads the devices again */
const RELOAD_DELAY = 1000;

/** Texts of a button. Everything that opens or may open the door needs a confirmation */
interface ActionTexts {
    /** ID of the action in the Nuki APIs */
    id: number;
    title: string;
    confirmation?: string;
}

const LOCK_ACTIONS: ActionTexts[] = [
    { id: 2, title: 'Lock' },
    { id: 1, title: 'Unlock', confirmation: 'Really unlock "%s"?' },
    { id: 3, title: 'Open door', confirmation: 'Really open the door "%s"?' },
    {
        id: 4,
        title: "Lock 'n' Go",
        confirmation: 'Really start Lock \'n\' Go for "%s"? The door is unlocked and locked again after a short time.',
    },
];

const OPENER_ACTIONS: ActionTexts[] = [
    { id: 3, title: 'Open door', confirmation: 'Really open the door "%s"?' },
    {
        id: 1,
        title: 'Activate Ring to Open',
        confirmation: 'Really activate Ring to Open for "%s"? The door opens at the next ring.',
    },
    { id: 2, title: 'Deactivate Ring to Open' },
    {
        id: 4,
        title: 'Activate continuous mode',
        confirmation: 'Really activate the continuous mode for "%s"? The door opens at every ring.',
    },
    { id: 5, title: 'Deactivate continuous mode' },
];

type Levels = Record<number, { text: string; color: StatusIndicator['color'] }>;

const LOCK_STATES: Levels = {
    0: { text: 'Not calibrated', color: 'warning' },
    1: { text: 'Locked', color: 'ok' },
    2: { text: 'Unlocking', color: 'info' },
    3: { text: 'Unlocked', color: 'info' },
    4: { text: 'Locking', color: 'info' },
    5: { text: 'Open', color: 'warning' },
    6: { text: 'Unlocked', color: 'info' },
    7: { text: 'Opening', color: 'info' },
    254: { text: 'Motor blocked', color: 'error' },
};

const OPENER_STATES: Levels = {
    0: { text: 'Not trained', color: 'warning' },
    1: { text: 'Ready', color: 'ok' },
    3: { text: 'Opens on ring', color: 'warning' },
    5: { text: 'Open', color: 'warning' },
    7: { text: 'Opening', color: 'info' },
    253: { text: 'Starting', color: 'info' },
};

const DOOR_STATES: Levels = {
    2: { text: 'Door closed', color: 'ok' },
    3: { text: 'Door open', color: 'warning' },
    5: { text: 'Calibrating', color: 'info' },
};

/** Shows the devices in the device manager of admin and in the settings of the instance */
export class NukiDeviceManagement extends DeviceManagement {
    private reloadTimeout: ioBroker.Timeout | undefined;

    /**
     * @param adapter instance of the adapter
     * @param library library with the known states
     * @param nukiDevices known devices
     * @param translator translations of the texts
     * @param execute function that executes an action and returns if it was successful
     */
    constructor(
        adapter: AdapterInstance,
        private readonly library: Library,
        private readonly nukiDevices: NukiDevices,
        private readonly translator: Translator,
        private readonly execute: (device: NukiDevice, actionId: number) => Promise<boolean>,
    ) {
        super(adapter, true);
        // the devices are only known after the first answer of the Nuki APIs
        this.nukiDevices.onAdded = () => {
            this.reloadTimeout ??= this.adapter.setTimeout(() => {
                this.reloadTimeout = undefined;
                this.sendCommandToGui({ command: 'all' }).catch((e: unknown) =>
                    this.log.debug(`Cannot update the device manager: ${String(e)}`),
                );
            }, RELOAD_DELAY);
        };
    }

    protected getInstanceInfo(): InstanceDetails {
        return { ...(super.getInstanceInfo() as InstanceDetails), identifierLabel: this.text('Nuki ID') };
    }

    protected loadDevices(context: DeviceLoadContext<string>): void {
        const devices = this.nukiDevices.getAll().sort((a, b) => a.name.localeCompare(b.name));
        context.setTotalDevices(devices.length);
        for (const device of devices) {
            context.addDevice(this.getInfo(device));
        }
    }

    private getInfo(device: NukiDevice): DeviceInfo<string> {
        const isOpener = device.type === 'Opener';
        const isLock = device.type === 'Smartlock' || device.type === 'Smart Door';
        const actions = isOpener ? OPENER_ACTIONS : isLock ? LOCK_ACTIONS : [];

        return {
            id: device.hex,
            identifier: device.hex.toUpperCase(),
            name: device.name,
            icon: 'lock',
            manufacturer: 'Nuki',
            model: device.type,
            status: this.getStatus(device),
            indicators: [
                ...this.getIndicator(device, 'lockState', 'State', isOpener ? OPENER_STATES : LOCK_STATES),
                ...this.getIndicator(device, 'doorState', 'Door sensor', DOOR_STATES),
            ],
            actions: actions.map(action => this.getAction(device, action)),
        };
    }

    private getStatus(device: NukiDevice): DeviceStatus {
        const status: Exclude<DeviceStatus, string> = {};
        const serverState = `${device.path}.info.serverState`;
        const chargeState = `${device.path}.state.batteryChargeState`;
        const batteryCritical = `${device.path}.state.batteryCritical`;

        if (this.isKnown(serverState)) {
            status.connection = {
                stateId: this.fullId(serverState),
                mapping: { 0: 'connected', 1: 'disconnected', 2: 'disconnected', 3: 'disconnected', 4: 'disconnected' },
            };
        }
        if (this.isKnown(chargeState)) {
            status.battery = { stateId: this.fullId(chargeState) };
        } else if (this.isKnown(batteryCritical)) {
            status.battery = { stateId: this.fullId(batteryCritical), mapping: { true: false, false: true } };
        }
        return status;
    }

    private getIndicator(device: NukiDevice, state: string, tooltip: string, levels: Levels): StatusIndicator[] {
        const id = `${device.path}.state.${state}`;
        if (!this.isKnown(id)) {
            return [];
        }
        // the value of the door state is 0 or 1, if there is no active door sensor
        if (state === 'doorState' && Number(this.library.getDeviceState(id)) < 2) {
            return [];
        }
        return [
            {
                id: state,
                value: { stateId: this.fullId(id) },
                tooltip: this.text(tooltip),
                levels: [
                    ...Object.entries(levels).map(([value, { text, color }]) => ({
                        value: Number(value),
                        text: this.text(text),
                        color: color as string,
                    })),
                    { text: this.text('Unknown'), color: 'inactive' },
                ],
            },
        ];
    }

    private getAction(device: NukiDevice, { id, title, confirmation }: ActionTexts): DeviceAction<string> {
        return {
            id: `action${id}`,
            title: this.text(title),
            variant: 'outlined',
            confirmation: confirmation ? this.text(confirmation, device.name) : undefined,
            timeout: ACTION_TIMEOUT,
            handler: async (_deviceId: string, context: ActionContext) => {
                if (!(await this.execute(device, id))) {
                    await context.showMessage(this.text('The action failed. See the log for details.'));
                }
                return { refresh: 'none' };
            },
        };
    }

    private isKnown(id: string): boolean {
        return this.library.getDeviceState(id) !== null;
    }

    private fullId(id: string): string {
        return `${this.adapter.namespace}.${id}`;
    }

    private text(key: string, ...args: string[]): ioBroker.Translated {
        return this.translator.getTranslatedObject(key, ...args);
    }
}
