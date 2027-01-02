import { requestJson } from './http';

const API_URL = 'https://api.nuki.io';
const TIMEOUT = 30_000;
/** Type of the Opener in the ID of the Web API */
const TYPE_OPENER = 2;

/**
 * Client for the used part of the Nuki Web API
 *
 * @see https://api.nuki.io
 */
export class NukiWebClient {
    private readonly abortController = new AbortController();

    /**
     * @param token API token
     * @param url URL of the API
     */
    constructor(
        private readonly token: string,
        private readonly url = API_URL,
    ) {}

    /** Cancel all running requests */
    close(): void {
        this.abortController.abort();
    }

    /** Get all devices */
    getSmartlocks(): Promise<Record<string, any>[]> {
        return this.getList('smartlock');
    }

    /** Get the configured notifications */
    getNotifications(): Promise<Record<string, any>[]> {
        return this.getList('notification');
    }

    /**
     * Get the last log entries of a device.
     *
     * @param smartlockId ID of the device
     * @param limit maximal number of entries. The API allows up to 50
     */
    getLogs(smartlockId: number, limit: number): Promise<Record<string, any>[]> {
        return this.getList(`smartlock/${smartlockId}/log?limit=${limit}`);
    }

    /**
     * Get the authorized users of a device.
     *
     * @param smartlockId ID of the device
     */
    getUsers(smartlockId: number): Promise<Record<string, any>[]> {
        return this.getList(`smartlock/${smartlockId}/auth`);
    }

    /**
     * Trigger an action.
     *
     * @param smartlockId ID of the device
     * @param action ID of the action
     */
    async setAction(smartlockId: number, action: number): Promise<void> {
        await this.request(`smartlock/${smartlockId}/action`, { action });
    }

    /**
     * Change the configuration of a device.
     *
     * @param smartlockId ID of the device
     * @param config complete new configuration
     */
    async setConfig(smartlockId: number, config: Record<string, any>): Promise<void> {
        await this.request(`smartlock/${smartlockId}/config`, config);
    }

    /**
     * Change the advanced configuration of a device.
     *
     * @param smartlockId ID of the device
     * @param config complete new configuration
     */
    async setAdvancedConfig(smartlockId: number, config: Record<string, any>): Promise<void> {
        // the type of the device is stored above the 32 bits of the hex ID
        const isOpener = Math.floor(smartlockId / 2 ** 32) === TYPE_OPENER;
        await this.request(`smartlock/${smartlockId}/advanced/${isOpener ? 'openerconfig' : 'config'}`, config);
    }

    private async getList(path: string): Promise<Record<string, any>[]> {
        const list = await this.request(path);
        if (!Array.isArray(list)) {
            throw new Error(`Unexpected answer for ${path}: ${JSON.stringify(list)}`);
        }
        return list;
    }

    private request(path: string, body?: Record<string, any>): Promise<unknown> {
        return requestJson(`${this.url}/${path}`, {
            token: this.token,
            body,
            timeout: TIMEOUT,
            signal: this.abortController.signal,
        });
    }
}
