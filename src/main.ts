import * as utils from '@iobroker/adapter-core';
import { join } from 'node:path';
import { BridgeApi } from './lib/bridge-api';
import { NukiDeviceManagement } from './lib/device-management';
import { discoverBridges, requestBridgeToken, searchBridges } from './lib/discovery';
import { Library } from './lib/library';
import { LOCK } from './lib/lock';
import { NODES } from './lib/nodes';
import { getActionId, NukiDevices } from './lib/nuki-tools';
import { OPENER } from './lib/opener';
import { migrateTokens } from './lib/secrets';
import { errorMessage, type NukiAction, type NukiDevice } from './lib/types';
import { WebApi } from './lib/web-api';

const MAX_RETRY_ACTIONS = 3;
/** Delay in ms before an action is tried again */
const RETRY_DELAY = 10_000;
const DEFAULT_CALLBACK_PORT = 51989;

class NukiExtended extends utils.Adapter {
    // these are created in onReady, before any event can arrive
    private library!: Library;
    private devices!: NukiDevices;
    private webApi!: WebApi;
    private bridgeApi: BridgeApi | null = null;

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({ ...options, name: 'nuki-extended' });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('message', this.onMessage.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    private async onReady(): Promise<void> {
        await migrateTokens(this);

        this.library = new Library(this, { nodes: NODES });
        this.devices = new NukiDevices(this, this.library);
        this.webApi = new WebApi(this, this.library, this.devices);
        // it processes its messages by itself
        new NukiDeviceManagement(
            this,
            this.library,
            this.devices,
            await utils.I18n.init(join(__dirname, '..'), this),
            (device, action) => this.executeAction(device, action, false),
        );

        const port = Number(this.config.callbackPort) || DEFAULT_CALLBACK_PORT;
        if (port < 10000 || port > 65535) {
            this.log.warn(
                `The callback port (${port}) is incorrect. Provide a port between 10.000 and 65.535! Using port ${DEFAULT_CALLBACK_PORT} now.`,
            );
            this.config.callbackPort = DEFAULT_CALLBACK_PORT;
        } else {
            this.config.callbackPort = port;
        }

        await this.library.initialize();
        this.library.set(Library.CONNECTION, true);
        await this.initNukiAPIs();
    }

    private async initNukiAPIs(): Promise<void> {
        this.library.set(this.library.getNode('bridgeApiCallback'), false);
        this.library.set(this.library.getNode('bridgeApiSync'), false);
        this.library.set(this.library.getNode('webApiSync'), false);

        const hasBridge = !!this.config.bridges?.length;
        if (!hasBridge && !this.config.api_token) {
            this.library.terminate('You either need a bridge or WebApi.');
            return;
        }

        this.webApi.initialize();
        if (hasBridge) {
            this.bridgeApi = new BridgeApi(this, this.library, this.devices, this.webApi);
            await this.bridgeApi.initialize();
        }
    }

    private onUnload(callback: () => void): void {
        try {
            this.log.info('Adapter stopped und unloaded.');
            this.webApi?.unload();
            this.bridgeApi?.unload();
        } catch {
            // ignore errors while stopping
        }
        callback();
    }

    private onStateChange(id: string, state: ioBroker.State | null | undefined): void {
        this.log.debug(`State of ${id} has changed ${JSON.stringify(state)}.`);
        // process only commands
        if (!state || state.ack || !this.library) {
            return;
        }

        const node = id.replace(`${this.namespace}.`, '');
        const pos = node.lastIndexOf('.');
        const path = node.substring(0, pos);
        const name = node.substring(pos + 1);

        if (name === '_delete') {
            void this.bridgeApi?.deleteCallback(path);
        } else if (name === '_ACTION') {
            this.onAction(node, path, state.val);
        } else if (path.endsWith('._ACTION')) {
            const isOpener = path.startsWith('openers.');
            const action = getActionId(isOpener ? OPENER.ACTIONS : LOCK.ACTIONS, name);
            this.onAction(node, path.substring(0, path.lastIndexOf('.')), action);
        } else {
            this.onConfigChange(node, path, name, state.val);
        }
    }

    /**
     * Find the device for an ID.
     *
     * @param path ID of the channel of the device
     * @param api used API for the log
     */
    private getDevice(path: string, api: string): NukiDevice | undefined {
        const device = this.devices.get(String(this.library.getDeviceState(`${path}.hex`)));
        if (!device) {
            this.log.warn(`Error triggering action via Nuki ${api} API: No Nuki Hex ID given!`);
        }
        return device;
    }

    /**
     * An action was triggered by the user.
     *
     * @param node ID of the changed state
     * @param path ID of the channel of the device
     * @param action ID of the action
     */
    private onAction(node: string, path: string, action: ioBroker.StateValue): void {
        if (typeof action !== 'number' || !Number.isInteger(action) || action <= 0) {
            return;
        }
        // reset the button or the action; the cache does not know the value written by the user
        this.library.setValue(node, node.endsWith('._ACTION') ? 0 : false, { force: true });

        const device = this.getDevice(path, 'Bridge');
        if (!device) {
            return;
        }

        void this.executeAction(device, action);
    }

    /**
     * Execute an action of a device.
     *
     * @param device device to control
     * @param action ID of the action
     * @param retryLater if the action may be repeated after a delay
     * @returns true if the action was successful
     */
    private async executeAction(device: NukiDevice, action: number, retryLater = true): Promise<boolean> {
        let actions: Record<number, string>;
        if (device.type === 'Opener') {
            actions = OPENER.ACTIONS;
        } else if (device.type === 'Smartlock' || device.type === 'Smart Door') {
            actions = LOCK.ACTIONS;
        } else {
            this.log.warn('Error triggering action via Nuki Bridge API: Wrong Nuki type given!');
            return false;
        }

        // a device can be unknown to the configured bridges
        return this.triggerAction(
            device,
            { id: action, name: actions[action] },
            device.instance ? 'bridge' : 'web',
            retryLater,
        );
    }

    /**
     * The configuration of a device was changed by the user.
     *
     * @param node ID of the changed state
     * @param path ID of the channel of the configuration
     * @param attribute changed attribute
     * @param value new value
     */
    private onConfigChange(node: string, path: string, attribute: string, value: ioBroker.StateValue): void {
        if (!this.webApi.api) {
            this.log.info('Nuki Web API needs to be configured to change configuration!');
            return;
        }

        const pos = path.lastIndexOf('.');
        const type = path.substring(pos + 1);
        if (type !== 'config' && type !== 'advancedConfig' && type !== 'openerAdvancedConfig') {
            return;
        }

        this.library.set({ node }, value);
        const device = this.getDevice(path.substring(0, pos), 'Web');
        if (device) {
            this.webApi.setConfig(
                type === 'config' ? 'config' : 'advancedConfig',
                device.smartlockId,
                { ...device[type], [attribute]: value },
                attribute,
            );
        }
    }

    /**
     * Apply an action either via Nuki Bridge API or via Nuki Web API.
     *
     * @param device device to control
     * @param action action to trigger
     * @param api API to use
     * @param retryLater if the action may be repeated after a delay
     * @param retry number of the failed attempts
     * @returns true if the action was successful
     */
    private async triggerAction(
        device: NukiDevice,
        action: NukiAction,
        api: 'bridge' | 'web',
        retryLater: boolean,
        retry = 0,
    ): Promise<boolean> {
        const apiName = this.library.ucFirst(api);
        const target = `-${action.name}- on Nuki ${device.type} ${device.name} (via ${apiName} API).`;
        this.log.info(`Trigger action ${target}`);

        try {
            if (api === 'bridge' && device.instance) {
                this.log.debug('Action applied on Bridge API.');
                if ((await device.instance.lockAction(action.id)) === false) {
                    // the bridge has answered, so do not repeat it: the action may have been executed partly
                    this.log.warn(`The bridge could not execute action ${target}`);
                    return false;
                }
            } else if (api === 'web' && this.webApi.api) {
                this.log.debug('Action applied on Web API.');
                await this.webApi.api.setAction(device.smartlockId, action.id);
                if (!device.instance) {
                    // only the bridge reports changes by itself
                    this.webApi.refreshAfterChange();
                }
            } else {
                this.log.warn('Neither Bridge API or Web API initialized!');
                this.log.debug(`api: ${api}, device: ${device.path}, known by a bridge: ${!!device.instance}`);
                return false;
            }
            this.log.info(`Successfully triggered action ${target}`);
            return true;
        } catch (err) {
            this.log.warn(`Error triggering action ${target} See debug log for details.`);
            this.log.debug(errorMessage(err));

            retry++;
            // after a timeout the action may have been executed, so do not repeat it
            if (retry >= MAX_RETRY_ACTIONS || (err instanceof Error && err.name === 'TimeoutError')) {
                return false;
            }
            if (api === 'bridge') {
                // without the Web API the action is not repeated: the door must not open unexpectedly later
                if (this.webApi.api) {
                    this.log.info(`Try again (${retry}x) with Nuki Web API..`);
                    return this.triggerAction(device, action, 'web', retryLater, retry);
                }
            } else if (device.instance && retryLater) {
                this.log.info(`Try again (${retry}x) in 10s with Nuki Bridge API..`);
                this.setTimeout(() => void this.triggerAction(device, action, 'bridge', true, retry), RETRY_DELAY);
            }
            return false;
        }
    }

    private async onMessage(msg: ioBroker.Message): Promise<void> {
        if (msg.command?.startsWith('dm:')) {
            return; // processed by the device manager
        }
        // do not log the message itself, as it may contain tokens
        this.log.debug(`Message: ${msg.command} from ${msg.from}`);
        const message = msg.message as Record<string, any> | null;

        switch (msg.command) {
            // used by the button in the configuration
            case 'searchBridges':
                this.log.info('Discovering bridges..');
                this.library.respond(msg, await searchBridges(message?.bridges, this.log));
                break;

            // used by the settings of the web component
            case 'getDevices':
                this.library.respond(
                    msg,
                    this.devices
                        .getAll()
                        .map(({ path, name, type }) => ({
                            value: `${this.namespace}.${path}`,
                            label: `${name} (${type})`,
                        }))
                        .sort((a, b) => a.label.localeCompare(b.label)),
                );
                break;

            case 'discover':
                this.log.info('Discovering bridges..');
                try {
                    const bridges = await discoverBridges();
                    this.log.info(`Bridges discovered: ${bridges.length}`);
                    this.log.debug(JSON.stringify(bridges));
                    this.library.respond(msg, { result: true, bridges });
                } catch (err) {
                    this.log.warn(`Error while discovering bridges: ${errorMessage(err)}`);
                    this.library.respond(msg, { result: false, error: errorMessage(err) });
                }
                break;

            case 'auth':
                this.log.info('Authenticate bridge..');
                try {
                    const token = await requestBridgeToken(message?.bridgeIp, message?.bridgePort);
                    this.library.respond(msg, { result: true, token });
                } catch (err) {
                    this.log.warn(`Error while authenticating bridge: ${errorMessage(err)}`);
                    this.library.respond(msg, { result: false, error: errorMessage(err) });
                }
                break;
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new NukiExtended(options);
} else {
    // otherwise start the instance directly
    (() => new NukiExtended())();
}
