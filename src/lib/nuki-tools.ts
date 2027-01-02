import type { AdapterInstance } from '@iobroker/adapter-core';
import { Library } from './library';
import { LOCK } from './lock';
import { OPENER } from './opener';
import type { NukiDevice, NukiPayload } from './types';

/** Device types of the Nuki APIs */
const DEVICE_TYPES: Record<
    number,
    { type: string; channel: 'smartlocks' | 'boxes' | 'openers'; actions: Record<number, string> | null }
> = {
    0: { type: 'Smartlock', channel: 'smartlocks', actions: LOCK.ACTIONS },
    1: { type: 'Box', channel: 'boxes', actions: null },
    2: { type: 'Opener', channel: 'openers', actions: OPENER.ACTIONS },
    3: { type: 'Smart Door', channel: 'smartlocks', actions: LOCK.ACTIONS },
    // Smart Lock 3.0
    4: { type: 'Smartlock', channel: 'smartlocks', actions: LOCK.ACTIONS },
    // Smart Lock 4.x, Pro and Ultra
    5: { type: 'Smartlock', channel: 'smartlocks', actions: LOCK.ACTIONS },
};

/** Time in ms, in which the Web API may still deliver an older state of the door sensor than the bridge */
const DOOR_SYNC_TIME = 30_000;

/**
 * Get the name of the state for an action.
 *
 * @param action name of the action, e.g. `ACTIVATE CM`
 */
export function getActionStateName(action: string): string {
    return action.replace(/ /g, '_');
}

/**
 * Get the ID of an action by the name of its state.
 *
 * @param actions actions of the device type
 * @param stateName name of the state, e.g. `LOCK_N_GO`
 * @returns ID of the action or -1 if there is no such action
 */
export function getActionId(actions: Record<number, string>, stateName: string): number {
    const id = Object.keys(actions).find(key => getActionStateName(actions[Number(key)]) === stateName);
    return id === undefined ? -1 : parseInt(id, 10);
}

/**
 * Get the hex ID, which is the same in the Bridge API and in the Web API.
 *
 * @param nukiId ID of the Bridge API or of the Web API
 * @see https://developer.nuki.io/t/nuki-opener-different-smartlock-id-in-bridge-api-compared-to-web-api/3195/2?u=zefau
 */
export function getNukiHex(nukiId: number): string {
    return nukiId.toString(16).slice(-8);
}

/** Known Nuki devices and their states */
export class NukiDevices {
    private readonly devices: Record<string, NukiDevice | undefined> = {};
    /** Called for every new device. Its states may not be created yet */
    onAdded: (() => void) | undefined;

    /**
     * @param adapter instance of the adapter
     * @param library library to write the states
     */
    constructor(
        private readonly adapter: AdapterInstance,
        private readonly library: Library,
    ) {}

    /**
     * Get a device by its hex ID.
     *
     * @param nukiHexId hex ID of the device
     */
    get(nukiHexId: string): NukiDevice | undefined {
        return this.devices[nukiHexId];
    }

    /** Get all known devices */
    getAll(): NukiDevice[] {
        return Object.values(this.devices).filter(device => device !== undefined);
    }

    /**
     * Create the device with its actions.
     *
     * @param payload payload of one of the APIs
     * @param nukiId ID of the device
     * @param nukiHexId hex ID of the device
     */
    private add(payload: NukiPayload, nukiId: number, nukiHexId: string): NukiDevice | null {
        if (!payload.name || payload.deviceType === undefined) {
            this.adapter.log.debug(`Error updating device due to missing data (${JSON.stringify(payload)}).`);
            return null;
        }

        const deviceType = DEVICE_TYPES[payload.deviceType || 0];
        if (deviceType) {
            this.library.set(this.library.getNode(deviceType.channel));
        }

        // The channel of the device is not always below the created channel: "boxs", "smart doors".
        // Existing installations depend on it, so it must stay.
        const type = deviceType?.type;
        const path = `${(type || 'Smartlock').toLowerCase()}s.${this.library.clean(payload.name, true, '_')}`;
        const device: NukiDevice = {
            id: nukiId,
            hex: nukiHexId,
            smartlockId: parseInt(`${payload.deviceType}${nukiHexId}`, 16),
            name: payload.name,
            type,
            path,
            bridge: null,
        };
        this.devices[nukiHexId] = device;

        if (deviceType?.actions) {
            this.addActions(`${path}._ACTION`, deviceType.actions);
        }
        return device;
    }

    private addActions(actionPath: string, actions: Record<number, string>): void {
        this.library.set(
            { ...this.library.getNode('action'), node: actionPath, common: { write: true, states: actions } },
            0,
        );
        this.adapter.subscribeStates(actionPath);

        for (const [id, action] of Object.entries(actions)) {
            if (id === '0') {
                continue; // NO_ACTION
            }
            const node = `${actionPath}.${getActionStateName(action)}`;
            this.library.set(
                {
                    description: `Trigger ${action} action`,
                    type: 'boolean',
                    role: 'button',
                    node,
                    common: { write: true },
                },
                false,
            );
            this.adapter.subscribeStates(node);
        }
    }

    /**
     * Ensure that every ring is written.
     *
     * A ring is an event: the API reports `true` again for every ring, only the timestamp advances. As unchanged
     * values are not written, the cached value must be reset for a new ring.
     *
     * @param device the device
     * @param state state of the payload
     */
    private checkRing(device: NukiDevice, state: Record<string, any>): void {
        const time = new Date(state.ringactionTimestamp).getTime();
        if (!time) {
            return; // no opener or no ring yet
        }
        const ringState = `${device.path}.state.ringState`;
        const lastRing =
            device.lastRing ??
            (new Date(this.library.getDeviceState(`${device.path}.state.ringStateUpdate`)).getTime() || 0);

        // compare the time and not the text, as the APIs may differ in the format or deliver an older ring
        if (time > lastRing && this.library.getDeviceState(ringState)) {
            this.library.setDeviceState(ringState, null);
        }
        device.lastRing = Math.max(time, lastRing);
    }

    /**
     * Ensure that the Web API does not overwrite the state of the door sensor with an old one (#306).
     *
     * The bridge reports a change immediately, but the servers of Nuki need some time to process it. Without polling
     * the old state would stay until the next event.
     *
     * @param device the device
     * @param state state of the payload
     */
    private checkDoor(device: NukiDevice, state: Record<string, any>): void {
        if (state.doorsensorState > 1) {
            device.lastDoorUpdate = Date.now();
        } else if (device.lastDoorUpdate && Date.now() - device.lastDoorUpdate < DOOR_SYNC_TIME) {
            delete state.doorState;
        }
    }

    /**
     * Update the states of a device based on the payload of an API.
     *
     * @param payload payload of one of the APIs
     */
    update(payload: NukiPayload): void {
        this.library.set(Library.CONNECTION, true);

        // the Bridge API delivers the ID, the Web API the hex ID
        if (payload.nukiId && !payload.nukiHexId) {
            payload.nukiHexId = getNukiHex(payload.nukiId);
        } else if (!payload.nukiId && payload.nukiHexId) {
            payload.nukiId = parseInt(payload.nukiHexId, 16);
        } else {
            return;
        }

        const isNew = !this.devices[payload.nukiHexId];
        const device = this.devices[payload.nukiHexId] || this.add(payload, payload.nukiId, payload.nukiHexId);
        if (!device) {
            return;
        }

        const state = payload.state;
        if (payload.deviceType === 2 && state?.state === 1 && payload.mode === 3) {
            // change ONLINE & CONTINUOUS to RING_TO_OPEN
            state.state = 3;
        }

        // remember the data needed for actions and changes of the configuration
        if (payload.bridge !== undefined) {
            device.bridge = payload.bridge;
        }
        if (payload.nuki !== undefined) {
            device.instance = payload.nuki;
            delete payload.nuki;
        }
        if (payload.config !== undefined) {
            device.config = payload.config;
        }
        if (payload.advancedConfig !== undefined) {
            device.advancedConfig = payload.advancedConfig;
        }
        if (payload.openerAdvancedConfig !== undefined) {
            device.openerAdvancedConfig = payload.openerAdvancedConfig;
        }

        if (state) {
            // add additional states
            if (device.type === 'Smartlock' || device.type === 'Smart Door') {
                this.checkDoor(device, state);
                if (state.doorState) {
                    state.closed = state.doorState;
                } else if (state.doorsensorState > 1) {
                    // Bridge API; 0 and 1: there is no active door sensor
                    state.closed = state.doorsensorState;
                }
                if (state.state) {
                    state.locked = state.state;
                }
            }
            if (state.state && state.state !== this.library.getDeviceState(`${device.path}.state.lockState`)) {
                state.lastStateUpdate = Date.now();
            }

            this.checkRing(device, state);

            // remove unnecessary states
            delete state.stateName;
            delete state.deviceType;
        }

        // create / update device
        this.adapter.log.debug(`Updating device ${device.path} with payload: ${JSON.stringify(payload)}`);
        this.library.set({ node: device.path, description: device.name, role: 'channel' });
        this.library.readData('', payload, device.path);
        if (isNew) {
            this.onAdded?.();
        }
    }
}
