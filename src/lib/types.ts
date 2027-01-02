import type { Nuki } from 'nuki-bridge-api';

/** Definition of a state or a channel */
export interface NodeDefinition {
    /** Full ID relative to the namespace of the instance */
    node?: string;
    /** ID relative to the device, if it differs from the key in the payload */
    state?: string;
    name?: string;
    description?: string;
    role?: string;
    type?: ioBroker.CommonType;
    /** `array`: write the value as it is and do not create a channel */
    convert?: string | null;
    /** Do not create the state */
    skip?: boolean;
    def?: ioBroker.StateValue;
    common?: Partial<ioBroker.StateCommon>;
    native?: Record<string, any>;
}

/** Payload of the Bridge API, of the Web API or of a callback */
export interface NukiPayload {
    nukiId?: number;
    nukiHexId?: string;
    deviceType?: number;
    name?: string;
    bridge?: string | number;
    nuki?: Nuki;
    mode?: number;
    state?: Record<string, any>;
    config?: Record<string, any>;
    advancedConfig?: Record<string, any>;
    openerAdvancedConfig?: Record<string, any>;
    [key: string]: any;
}

/** Known Nuki device */
export interface NukiDevice {
    id: number;
    hex: string;
    /** ID of the device in the Web API */
    smartlockId: number;
    name: string;
    type?: string;
    /** ID of the channel of the device */
    path: string;
    bridge: string | number | null;
    /** Time of the last ring in ms */
    lastRing?: number;
    /** Time in ms, when a bridge has reported the state of the door sensor */
    lastDoorUpdate?: number;
    /** Set only if the device is known by a bridge */
    instance?: Nuki;
    config?: Record<string, any>;
    advancedConfig?: Record<string, any>;
    openerAdvancedConfig?: Record<string, any>;
}

/** Action to be triggered on a device */
export interface NukiAction {
    id: number;
    name: string;
}

/**
 * Get the message of an unknown error.
 *
 * The Nuki Bridge API rejects with the plain response, too.
 *
 * @param err the caught error
 */
export function errorMessage(err: unknown): string {
    if (err instanceof Error) {
        // fetch reports only "fetch failed", the reason is in the cause
        const cause = err.cause as NodeJS.ErrnoException | undefined;
        const reason = cause?.message || cause?.code;
        return reason ? `${err.message}: ${reason}` : err.message;
    }
    return typeof err === 'string' ? err : JSON.stringify(err);
}
