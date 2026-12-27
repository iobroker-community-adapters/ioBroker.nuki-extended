// The package nuki-bridge-api has no typings. Only the used part is described here.
declare module 'nuki-bridge-api' {
    export class Nuki {
        nukiId: number;
        lockAction(action: number, noWait?: boolean): Promise<boolean>;
    }

    export class Callback {
        callbackId: number;
        url: string;
        getCallbackId(): number;
        remove(): Promise<void>;
    }

    export interface NukiInformation {
        nukiId: number;
        name: string;
        deviceType?: number;
        nuki?: Nuki;
        lastKnownState?: Record<string, any>;
        [key: string]: any;
    }

    export class Bridge {
        constructor(
            ip: string,
            port: number | string,
            token: string,
            options?: { forcePlainToken?: boolean; delayBetweenRequests?: number },
        );
        forcePlainToken: boolean | null;
        list(): Promise<NukiInformation[]>;
        info(): Promise<Record<string, any>>;
        getCallbacks(): Promise<Callback[]>;
        addCallback(hostname: string, port: number | string, listen?: boolean): Promise<Callback>;
    }
}
