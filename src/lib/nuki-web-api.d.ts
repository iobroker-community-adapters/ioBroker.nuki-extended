// The package nuki-web-api has no typings. Only the used part is described here.
declare module 'nuki-web-api' {
    class NukiWebApi {
        constructor(token: string);
        getSmartlocks(): Promise<Record<string, any>[]>;
        getNotification(): Promise<Record<string, any>[]>;
        getSmartlockLogs(smartlockId: number, options?: { limit?: number }): Promise<Record<string, any>[]>;
        getSmartlockAuth(smartlockId: number): Promise<Record<string, any>[]>;
        setAction(smartlockId: number, action: number): Promise<unknown>;
        setConfig(smartlockId: number, config: Record<string, any>): Promise<unknown>;
        setAdvancedConfig(smartlockId: number, config: Record<string, any>): Promise<unknown>;
    }

    export = NukiWebApi;
}
