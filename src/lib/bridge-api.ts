import type { AdapterInstance } from '@iobroker/adapter-core';
import express, { type Request, type Response } from 'express';
import type { Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { Bridge, type Callback } from 'nuki-bridge-api';
import { Library } from './library';
import type { NukiDevices } from './nuki-tools';
import { errorMessage } from './types';
import { getTimestamp, type WebApi } from './web-api';

const DEFAULT_BRIDGE_PORT = 8080;
/** Interval in ms to check whether the bridge is reachable */
const BRIDGE_CHECK_INTERVAL = 60_000;
/** Delay in ms before the list of the devices is read again */
const RETRY_DELAY = 10_000;
/** A bridge accepts only 3 callbacks */
const MAX_CALLBACKS = 3;

interface NukiBridge {
    id: string | number | undefined;
    name: string;
    ip: string;
    port: number | string;
    /** ID of the channel of the bridge */
    path: string;
    instance: Bridge;
    callbacks: Callback[];
    /** The details of the bridge were read */
    infoRead: boolean;
    /** The last request of the info failed */
    infoFailed: boolean;
    /** The devices could not be read and must be read again, as soon as the bridge is reachable */
    devicesFailed: boolean;
    /** The callbacks could not be read and must be initialized again, as soon as the bridge is reachable */
    callbacksFailed: boolean;
}

/** Get the first external IPv4 address of this host */
function getOwnIp(): string {
    const addresses = Object.values(networkInterfaces()).flatMap(list => list || []);
    return addresses.find(({ family, internal }) => family === 'IPv4' && !internal)?.address || '127.0.0.1';
}

/** Reads the devices from the Nuki bridges and receives their callbacks */
export class BridgeApi {
    private readonly bridges: NukiBridge[] = [];
    private server: Server | null = null;
    private unloaded = false;

    /**
     * @param adapter instance of the adapter
     * @param library library to write the states
     * @param devices known devices
     * @param webApi Web API, which is refreshed after a callback
     */
    constructor(
        private readonly adapter: AdapterInstance,
        private readonly library: Library,
        private readonly devices: NukiDevices,
        private readonly webApi: WebApi,
    ) {}

    /** Connect to all configured bridges and start to listen for the callbacks */
    async initialize(): Promise<void> {
        for (const config of this.adapter.config.bridges) {
            // check if API settings are set
            if (!config.bridge_name || !config.bridge_ip || !config.bridge_token) {
                this.adapter.log.warn(
                    `Name, IP or API token missing for bridge ${config.bridge_name}! Please go to settings and fill in IP and the API token first!`,
                );
                continue;
            }

            // check if Bridge is enabled in settings
            if (!config.active) {
                this.adapter.log.info(
                    `Bridge with name ${config.bridge_name} is disabled in adapter settings. Thus, ignored.`,
                );
                continue;
            }

            const port = config.bridge_port || DEFAULT_BRIDGE_PORT;
            this.library.set(this.library.getNode('bridges'));
            try {
                this.bridges.push({
                    id: config.bridge_id,
                    name: config.bridge_name,
                    ip: config.bridge_ip,
                    port,
                    path: `bridges.${this.library.clean(config.bridge_name, true, '_')}`,
                    instance: new Bridge(config.bridge_ip, port, config.bridge_token, {
                        forcePlainToken: this.adapter.config.hashedToken !== true,
                    }),
                    callbacks: [],
                    infoRead: false,
                    infoFailed: false,
                    devicesFailed: false,
                    callbacksFailed: false,
                });
            } catch (err) {
                this.adapter.log.error(
                    `Error while initializing bridge ${config.bridge_name} on ${config.bridge_ip}:${port}: ${errorMessage(err)}`,
                );
            }
        }

        const callbacks = this.bridges.map(bridge => {
            this.readDevices(bridge);
            this.readInfo(bridge);
            return this.initCallbacks(bridge);
        });
        this.library.set(Library.CONNECTION, true);

        const connected = (await Promise.all(callbacks)).includes(true);
        if (this.unloaded) {
            return;
        }
        if (!this.bridges.length) {
            this.adapter.log.info(
                'No bridges are sufficiently defined! Name, IP or token missing or all bridges deactivated!',
            );
        } else if (!connected) {
            this.adapter.log.info('Not listening for Nuki events.');
        } else {
            // only one listener for all Nuki Bridges
            this.startServer();
        }
        this.library.set(Library.CONNECTION, true);
    }

    /** Stop listening and checking */
    unload(): void {
        // the timers are cleared by the adapter
        this.unloaded = true;
        this.server?.close();
        this.server?.closeAllConnections();
        this.server = null;
    }

    private get callbackPort(): number {
        return Number(this.adapter.config.callbackPort);
    }

    private startServer(): void {
        if (this.server || this.unloaded) {
            return;
        }
        const app = express();
        app.use(express.json());
        app.use(express.urlencoded({ extended: false }));
        app.post('/nuki-api-bridge', (req, res) => this.onCallback(req, res));

        this.server = app.listen(this.callbackPort, err => {
            if (err) {
                this.adapter.log.error(`Can not start webserver: ${err.message}`);
            } else {
                this.adapter.log.info(`Listening for Nuki events on port ${this.callbackPort}.`);
            }
        });
    }

    /**
     * Process an event of a bridge.
     *
     * @param req request of the bridge
     * @param res response for the bridge
     */
    private onCallback(req: Request, res: Response): void {
        const body = req.body as Record<string, any> | undefined;
        if (!body) {
            this.adapter.log.warn(`main(): Unable to process callback request payload (${JSON.stringify(body)}).`);
            res.sendStatus(500);
            return;
        }

        const { nukiId, deviceType: _deviceType, ...state } = body;
        const payload = { nukiId: nukiId as number, state: { ...state, timestamp: getTimestamp() } };
        this.adapter.log.debug(`Received payload via callback: ${JSON.stringify(payload)}`);

        this.library.set(this.library.getNode('bridgeApiLast'), getTimestamp());
        this.library.set(this.library.getNode('bridgeApiCallback'), true);
        this.devices.update(payload);
        res.sendStatus(200);

        // update Web API as well if enabled
        if (this.adapter.config.additionalWebApiCall !== false) {
            this.adapter.setTimeout(
                () => this.webApi.refresh(),
                (parseInt(String(this.adapter.config.additionalWebApiTimeout), 10) || 3) * 1000,
            );
        }
    }

    /**
     * Read the callbacks of the bridge and add the own one, if it is missing.
     *
     * @param bridge the bridge
     * @returns true if the bridge will send the events to this adapter
     */
    private async initCallbacks(bridge: NukiBridge): Promise<boolean> {
        try {
            bridge.callbacks = await bridge.instance.getCallbacks();
            bridge.callbacksFailed = false;
        } catch (err) {
            bridge.callbacksFailed = true;
            this.adapter.log.debug(`Error retrieving callbacks (${errorMessage(err)})!`);
            return false;
        }
        this.adapter.log.debug(`Retrieved current callbacks from Nuki Bridge with name ${bridge.name}.`);

        if (this.adapter.config.refreshBridgeApiType !== 'callback') {
            return false;
        }

        this.library.set(this.library.getNode('bridgeApiCallback'), true);
        const callbackIp = this.adapter.config.callbackIp || getOwnIp();
        const url = `http://${callbackIp}:${this.callbackPort}/nuki-api-bridge`; // NOTE: https is not supported according to API documentation

        if (bridge.callbacks.some(cb => cb.url === url)) {
            this.adapter.log.debug(
                `Callback (with URL ${url}) already attached to Nuki Bridge with name ${bridge.name}.`,
            );
            void this.updateCallbackStates(bridge);
        } else {
            void this.addCallback(bridge, callbackIp, url);
        }
        return true;
    }

    private async addCallback(bridge: NukiBridge, callbackIp: string, url: string): Promise<void> {
        this.adapter.log.debug(`Adding callback with URL ${url} to Nuki Bridge with name ${bridge.name}.`);
        try {
            const callback = await bridge.instance.addCallback(callbackIp, this.callbackPort, false);
            if (!callback?.url) {
                throw new Error(JSON.stringify(callback));
            }
            this.adapter.log.info(
                `Callback (with URL ${callback.url}) attached to Nuki Bridge with name ${bridge.name}.`,
            );
            bridge.callbacks.push(callback);
            await this.updateCallbackStates(bridge);
        } catch (err) {
            const message = errorMessage(err);
            if (message.includes('callback already added')) {
                this.adapter.log.debug(
                    `Callback (with URL ${url}) already attached to Nuki Bridge with name ${bridge.name}.`,
                );
            } else if (bridge.callbacks.length >= MAX_CALLBACKS) {
                this.adapter.log.warn(
                    'Callback not attached because too many Callbacks attached to the Nuki Bridge already! Please delete a callback!',
                );
            } else {
                this.adapter.log.warn('Callback not attached due to error. See debug log for details.');
                this.adapter.log.debug(message);
            }
        }
    }

    /**
     * Synchronize the states of the callbacks with the callbacks of the bridge.
     *
     * @param bridge the bridge
     */
    private async updateCallbackStates(bridge: NukiBridge): Promise<void> {
        const path = `${bridge.path}.callbacks`;
        const oldUrls = new Map<string, string>(); // URL => ID of the channel

        try {
            const states = await this.adapter.getStatesAsync(`${path}.*`);
            for (const [id, state] of Object.entries(states || {})) {
                if (id.endsWith('.url') && state?.val) {
                    oldUrls.set(String(state.val), id.split('.').at(-2)!);
                }
            }
        } catch (err) {
            this.adapter.log.warn(`Cannot read callbacks of ${bridge.name}: ${errorMessage(err)}`);
        }

        for (const callback of bridge.callbacks) {
            // keep existing URLs
            if (oldUrls.delete(callback.url)) {
                continue;
            }
            const node = `${path}.${callback.callbackId}`;
            this.library.set({ ...this.library.getNode('callbacks.callback'), node });
            this.library.set(
                { ...this.library.getNode('callbacks.callback.id'), node: `${node}.id` },
                Number(callback.callbackId),
            );
            this.library.set({ ...this.library.getNode('callbacks.callback.url'), node: `${node}.url` }, callback.url);
            this.library.set({ ...this.library.getNode('callbacks.callback.delete'), node: `${node}._delete` });
        }

        // create channel and callback list
        this.library.set({ ...this.library.getNode('callbacks'), node: path });
        this.writeCallbackList(bridge);

        // attach state listener
        this.adapter.subscribeStates('*.callbacks.*._delete');

        // remove old callbacks
        for (const [url, id] of oldUrls) {
            this.library.del(`${path}.${id}`, () =>
                this.adapter.log.debug(`Deleted states for callback with URL ${url}.`),
            );
        }
    }

    private writeCallbackList(bridge: NukiBridge): void {
        this.library.set(
            { ...this.library.getNode('callbacks.list'), node: `${bridge.path}.callbacks.list` },
            JSON.stringify(bridge.callbacks.map(cb => ({ id: cb.callbackId, url: cb.url }))),
        );
    }

    /**
     * Delete a callback from the bridge.
     *
     * @param path ID of the channel of the callback, `bridges.<name>.callbacks.<id>`
     */
    async deleteCallback(path: string): Promise<void> {
        const bridge = this.bridges.find(b => path.startsWith(`${b.path}.callbacks.`));
        const url = this.library.getDeviceState(`${path}.url`) as string;

        // bridge or url could not be retrieved
        if (!bridge || !url || url === '{}') {
            this.adapter.log.warn('Error deleting callback: No Bridge ID or URL given!');
            return;
        }

        const callback = bridge.callbacks.find(cb => cb.url === url);
        if (!callback) {
            this.adapter.log.warn(`Error deleting callback with URL ${url}: callback entry could not be resolved.`);
            return;
        }

        try {
            await callback.remove();
        } catch (err) {
            this.adapter.log.debug(`Error removing callback (${errorMessage(err)})!`);
            return;
        }
        this.adapter.log.info(`Deleted callback with URL ${url}.`);

        // delete objects and update callback list
        this.library.del(`${bridge.path}.callbacks.${callback.getCallbackId()}`);
        bridge.callbacks = bridge.callbacks.filter(cb => cb !== callback);
        this.writeCallbackList(bridge);
    }

    /**
     * Read the devices of a bridge with their states.
     *
     * @param bridge the bridge
     */
    private readDevices(bridge: NukiBridge): void {
        this.library.set(this.library.getNode('bridgeApiSync'), true, { force: true });
        this.library.set(this.library.getNode('bridgeApiLast'), getTimestamp());

        this.adapter.log.silly(
            `Retrieving from Nuki Bridge API (Bridge ${bridge.ip}${this.adapter.config.hashedToken ? ' using hashed token' : ''})..`,
        );
        bridge.instance
            .list()
            .then(nukis => {
                bridge.devicesFailed = false;
                this.adapter.log.debug(
                    `getBridgeApi() [forcePlainToken: ${bridge.instance.forcePlainToken === true}]: ${JSON.stringify(nukis)}`,
                );
                for (const { lastKnownState, ...nuki } of nukis) {
                    this.devices.update({
                        ...nuki,
                        bridge: bridge.id !== '' ? bridge.id : undefined,
                        state: lastKnownState,
                        deviceType: nuki.deviceType || 0,
                    });
                }
            })
            .catch((err: unknown) => {
                const message = errorMessage(err);
                // do not flood the log, if the request fails again
                this.logRequestError(bridge, 'list', message, bridge.devicesFailed ? 'debug' : 'warn');

                const retrySoon = message.includes('503') || message.includes('socket hang up');
                // all other errors: read the devices again, as soon as the bridge is reachable
                bridge.devicesFailed = !retrySoon;
                if (retrySoon && !this.unloaded) {
                    this.adapter.log.info('Trying again in 10s..');
                    this.adapter.setTimeout(() => this.readDevices(bridge), RETRY_DELAY);
                }
            });
    }

    private logRequestError(
        bridge: NukiBridge,
        request: string,
        message: string,
        level: 'warn' | 'debug' = 'warn',
    ): void {
        this.adapter.log[level](
            `Failed retrieving /${request} from Nuki Bridge with name ${bridge.name} (forcePlainToken: ${bridge.instance.forcePlainToken === true})!`,
        );
        this.adapter.log.debug(`/${request}: ${message}`);
    }

    /**
     * Read the info of the bridge and check periodically, whether the bridge is still reachable.
     *
     * The request goes through the queue of the bridge instance, so it never runs in parallel to an action.
     *
     * @param bridge the bridge
     */
    private readInfo(bridge: NukiBridge): void {
        bridge.instance
            .info()
            .then(
                info => {
                    bridge.infoFailed = false;
                    if (!this.unloaded) {
                        this.processInfo(bridge, info);
                        this.retryFailed(bridge);
                    }
                },
                (err: unknown) => {
                    if (this.unloaded) {
                        return;
                    }
                    // do not flood the log, if the bridge stays offline
                    this.logRequestError(bridge, 'info', errorMessage(err), bridge.infoFailed ? 'debug' : 'warn');
                    bridge.infoFailed = true;

                    // with an HTTP error (e.g. 503, if the bridge is busy) the bridge has answered, so it is reachable
                    if (!(err as { response?: unknown })?.response) {
                        this.setConnected(bridge, false);
                    }
                },
            )
            .catch((err: unknown) =>
                this.adapter.log.warn(`Cannot process info of the bridge ${bridge.name}: ${errorMessage(err)}`),
            )
            .finally(() => {
                if (!this.unloaded) {
                    this.adapter.setTimeout(() => this.readInfo(bridge), BRIDGE_CHECK_INTERVAL);
                }
            });
    }

    /**
     * Repeat the requests, which failed because the bridge was not reachable, e.g. at the start of the adapter.
     *
     * @param bridge the bridge, which is reachable now
     */
    private retryFailed(bridge: NukiBridge): void {
        if (bridge.devicesFailed) {
            this.readDevices(bridge);
        }
        if (bridge.callbacksFailed) {
            void this.initCallbacks(bridge).then(connected => {
                if (connected) {
                    this.startServer();
                }
            });
        }
    }

    private setConnected(bridge: NukiBridge, connected: boolean): void {
        this.library.set({ ...this.library.getNode('serverConnected'), node: `${bridge.path}._connected` }, connected);
        this.library.set(
            { ...this.library.getNode('serverUnreachable'), node: `${bridge.path}.unreachable` },
            !connected,
        );
    }

    private processInfo(bridge: NukiBridge, info: Record<string, any>): void {
        if (info.serverConnected !== undefined) {
            this.setConnected(bridge, info.serverConnected === true);
        }

        // all other values are only read once
        if (bridge.infoRead) {
            return;
        }
        bridge.infoRead = true;

        // get bridge ID if not given
        if (!bridge.id && info.ids?.serverId) {
            this.adapter.log.debug(`Adding missing Bridge ID for bridge with IP ${bridge.ip}.`);
            bridge.id = info.ids.serverId as number;
            void this.storeBridgeId(bridge);
        }

        // set payload for bridge
        this.library.set({
            node: bridge.path,
            description: `Bridge ${bridge.name} (${bridge.ip})`,
            role: 'channel',
        });
        this.library.readData(
            '',
            {
                ...info,
                name: bridge.name,
                ip: bridge.ip,
                port: String(bridge.port),
                actions: { ...info.actions, clearLog: false, firmwareUpdate: false, reboot: false },
            },
            bridge.path,
        );
    }

    /**
     * Write the ID of the bridge to the configuration. The instance will be restarted.
     *
     * @param bridge the bridge
     */
    private async storeBridgeId(bridge: NukiBridge): Promise<void> {
        try {
            const id = `system.adapter.${this.adapter.namespace}`;
            const obj = await this.adapter.getForeignObjectAsync(id);
            const entry = (obj?.native.bridges as ioBroker.AdapterConfig['bridges'] | undefined)?.find(
                b => b.bridge_ip === bridge.ip,
            );
            if (obj && entry) {
                entry.bridge_id = bridge.id;
                await this.adapter.setForeignObjectAsync(id, obj);
            }
        } catch (err) {
            this.adapter.log.warn(`Cannot store ID of the bridge ${bridge.name}: ${errorMessage(err)}`);
        }
    }
}
