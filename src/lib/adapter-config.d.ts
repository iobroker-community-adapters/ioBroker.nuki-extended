// This file extends the AdapterConfig type from "@iobroker/types"

/** One row of the bridges table */
interface BridgeConfig {
    bridge_id?: string | number;
    bridge_name?: string;
    bridge_ip?: string;
    bridge_port?: string | number;
    bridge_token?: string;
    active?: boolean;
}

// Augment the globally declared type ioBroker.AdapterConfig
declare global {
    namespace ioBroker {
        interface AdapterConfig {
            bridges: BridgeConfig[];
            hashedToken: boolean;
            /** The old configuration page stored numbers as strings */
            callbackPort: number | string;
            callbackIp: string;
            /** No control in the configuration: `callback` is the only supported type */
            refreshBridgeApiType: string;
            api_token: string;
            /** The old configuration page stored numbers as strings */
            refreshWebApi: number | string;
            syncConfig: boolean;
            syncUsers: boolean;
            additionalWebApiCall: boolean;
            /** The old configuration page stored numbers as strings */
            additionalWebApiTimeout: number | string;
        }
    }
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export {};
