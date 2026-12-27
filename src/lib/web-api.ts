import type { AdapterInstance } from '@iobroker/adapter-core';
import Nuki from 'nuki-web-api';
import { Library } from './library';
import { getNukiHex, type NukiDevices } from './nuki-tools';
import { errorMessage, type NukiPayload } from './types';

/** Minimal interval for polling in seconds */
const MIN_REFRESH_INTERVAL = 5;
/** Delay in ms for reading the devices after a change */
const REFRESH_DELAY_AFTER_CHANGE = 3000;

/** Reads the devices from the Nuki Web API and writes their configuration */
export class WebApi {
    /** Set only if a token is configured */
    api: Nuki | null = null;
    private refreshInterval: ioBroker.Interval | undefined;

    /**
     * @param adapter instance of the adapter
     * @param library library to write the states
     * @param devices known devices
     */
    constructor(
        private readonly adapter: AdapterInstance,
        private readonly library: Library,
        private readonly devices: NukiDevices,
    ) {}

    /** Connect to the Web API and start polling */
    initialize(): void {
        const config = this.adapter.config;
        if (!config.api_token) {
            this.adapter.log.info('No Nuki Web API token provided.');
            return;
        }
        this.api = new Nuki(config.api_token);

        let refresh = Number(config.refreshWebApi) || 0;
        if (refresh > 0) {
            if (refresh < MIN_REFRESH_INTERVAL) {
                this.adapter.log.warn(
                    'Due to performance reasons, the refresh rate can not be set to less than 5 seconds. Using 5 seconds now for Nuki Web API.',
                );
                refresh = MIN_REFRESH_INTERVAL;
            }
            this.adapter.log.info(`Polling Nuki Web API with a frequency of ${refresh}s.`);
            this.refreshInterval = this.adapter.setInterval(() => this.refresh(), Math.round(refresh * 1000));
            this.library.set(this.library.getNode('webApiSync'), true, { force: true });
        } else {
            this.adapter.log.info('Polling Nuki Web API deactivated. The devices are only read once at the start.');
        }

        // get locks
        this.refresh();
        this.library.set(Library.CONNECTION, true);
    }

    /** Stop polling */
    unload(): void {
        this.adapter.clearInterval(this.refreshInterval);
        this.refreshInterval = undefined;
        this.api = null;
    }

    /** Read all devices and notifications */
    refresh(): void {
        if (!this.api) {
            return;
        }
        this.library.set(this.library.getNode('webApiLast'), getTimestamp());

        // get nukis
        this.adapter.log.silly('getWebApi(): Retrieving from Nuki Web API..');
        this.request('smartlocks', async api => {
            const smartlocks = await api.getSmartlocks();
            this.adapter.log.debug(`getWebApi(): ${JSON.stringify(smartlocks)}`);
            smartlocks.forEach(smartlock => this.processSmartlock(smartlock));
        });

        // get notifications
        this.request('notifications', async api =>
            this.library.readData('notifications', await api.getNotification(), 'info'),
        );
    }

    /**
     * Execute a request and log its error.
     *
     * @param name name of the requested data for the log
     * @param handler function that requests and processes the data
     */
    private request(name: string, handler: (api: Nuki) => Promise<void>): void {
        if (this.api) {
            handler(this.api).catch((err: unknown) =>
                this.adapter.log.warn(`getWebApi(): Error retrieving ${name}: ${errorMessage(err)}`),
            );
        }
    }

    private processSmartlock(smartlock: Record<string, any>): void {
        const config = this.adapter.config;
        const smartlockId: number = smartlock.smartlockId;
        const nukiHexId = getNukiHex(smartlockId);
        const payload: NukiPayload = { ...smartlock, nukiHexId, deviceType: smartlock.type };

        // remap states
        if (payload.state) {
            payload.state.timestamp = getTimestamp();
        }

        if (config.bridges?.length) {
            // delete states (prefer Bridge API), except for devices that are not known by a bridge
            delete payload.type;
            if (payload.state && this.devices.get(nukiHexId)?.instance) {
                delete payload.state.state;
                delete payload.state.mode;
            }

            if (config.syncConfig !== true) {
                delete payload.config;
                delete payload.advancedConfig;
                delete payload.openerAdvancedConfig;
                delete payload.webConfig;
            }
        }

        // update lock
        this.devices.update(payload);
        const path = this.devices.get(nukiHexId)?.path;
        if (!path) {
            return;
        }

        // get logs
        this.request('logs', async api => {
            const log = await api.getSmartlockLogs(smartlockId, { limit: 1000 });
            this.library.set(
                { node: `${path}.logs`, description: 'Logs / History of Nuki', role: 'history' },
                JSON.stringify(log.slice(0, 250)),
            );
        });

        // get users
        if (config.syncUsers) {
            this.request('users', async api => {
                const users = await api.getSmartlockAuth(smartlockId);
                this.library.set({ ...this.library.getNode('users'), node: `${path}.users` });
                for (const user of users) {
                    user.name = user.name || 'unknown';
                    const node = `${path}.users.${this.library.clean(user.name, true, '_')}`;
                    this.library.set({ node, description: `User ${user.name}`, role: 'channel' });
                    this.library.readData('', user, node);
                }
            });
        }
    }

    /** Read the devices after a change, as the servers of Nuki need some time to process it */
    refreshAfterChange(): void {
        this.adapter.setTimeout(() => this.refresh(), REFRESH_DELAY_AFTER_CHANGE);
    }

    /**
     * Change the configuration of a device.
     *
     * @param type which configuration to change. The advanced configuration of an opener is changed with `advancedConfig`, too
     * @param smartlockId ID of the device
     * @param configuration complete new configuration
     * @param attribute changed attribute
     */
    setConfig(
        type: 'config' | 'advancedConfig',
        smartlockId: number,
        configuration: Record<string, any>,
        attribute: string,
    ): void {
        if (!this.api) {
            return;
        }
        const request =
            type === 'config'
                ? this.api.setConfig(smartlockId, configuration)
                : this.api.setAdvancedConfig(smartlockId, configuration);

        request
            .then(() => {
                this.refreshAfterChange();
                this.adapter.log.info(
                    `Set ${type === 'config' ? '' : 'advanced '}configuration ${attribute} to ${configuration[attribute]}.`,
                );
            })
            .catch((err: unknown) => this.adapter.log.warn(errorMessage(err)));
    }
}

/** Get the current time in the format of the Nuki API */
export function getTimestamp(): string {
    return `${new Date().toISOString().substring(0, 19)}+00:00`;
}
