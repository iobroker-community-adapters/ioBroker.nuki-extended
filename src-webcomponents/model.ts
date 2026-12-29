/** What the card shows and which actions it offers. Without DOM, so it can be tested in Node.js */

/** Color of the state */
export type Tone = 'ok' | 'info' | 'warning' | 'error' | 'inactive';

/**
 * How far the ring is closed: the more the door is locked, the more the ring is closed.
 * `unknown` shows a sign instead of the padlock, as it is not sure if the door is locked
 */
export type Ring = 'closed' | 'ajar' | 'open' | 'moving' | 'unknown';

export type Icon = 'lock' | 'unlock' | 'door' | 'lockngo' | 'ring' | 'continuous';

export interface StateView {
    /** Key of the text */
    text: string;
    tone: Tone;
    ring: Ring;
}

export interface CardAction {
    /** ID of the action, which is written to the state `_ACTION` */
    id: number;
    icon: Icon;
    /** Key of the text on the button */
    label: string;
    /** Key of the full name, if the text on the button is shorter */
    title?: string;
    /** Key of the question. Everything that opens or may open the door has one */
    confirmation?: string;
    /** If the mode of the button is active */
    pressed?: boolean;
}

/** Values of the states of a device. `null` or `undefined` if unknown */
export interface DeviceValues {
    lockState?: Value;
    mode?: Value;
    doorState?: Value;
    batteryCritical?: Value;
    /** Charge reported by the bridge */
    batteryChargeState?: Value;
    /** Charge reported by the Web API */
    batteryCharge?: Value;
}

/** Value of a state */
export type Value = string | number | boolean | null;

export type DeviceKind = 'lock' | 'opener';

const UNKNOWN: StateView = { text: 'Unknown', tone: 'inactive', ring: 'unknown' };

const LOCK_STATES: Record<number, StateView> = {
    0: { text: 'Not calibrated', tone: 'warning', ring: 'unknown' },
    1: { text: 'Locked', tone: 'ok', ring: 'closed' },
    2: { text: 'Unlocking', tone: 'info', ring: 'moving' },
    3: { text: 'Unlocked', tone: 'info', ring: 'ajar' },
    4: { text: 'Locking', tone: 'info', ring: 'moving' },
    5: { text: 'Open', tone: 'warning', ring: 'open' },
    6: { text: 'Unlocked', tone: 'info', ring: 'ajar' },
    7: { text: 'Opening', tone: 'info', ring: 'moving' },
    254: { text: 'Motor blocked', tone: 'error', ring: 'unknown' },
};

const OPENER_STATES: Record<number, StateView> = {
    0: { text: 'Not trained', tone: 'warning', ring: 'unknown' },
    1: { text: 'Ready', tone: 'ok', ring: 'closed' },
    3: { text: 'Opens on ring', tone: 'warning', ring: 'ajar' },
    5: { text: 'Open', tone: 'warning', ring: 'open' },
    7: { text: 'Opening', tone: 'info', ring: 'moving' },
    253: { text: 'Starting', tone: 'info', ring: 'moving' },
};

/** Mode of the opener, in which the door opens at every ring */
const MODE_CONTINUOUS = 3;

const LOCK: CardAction = { id: 2, icon: 'lock', label: 'Lock' };
const UNLOCK: CardAction = { id: 1, icon: 'unlock', label: 'Unlock', confirmation: 'Really unlock "%s"?' };
const OPEN: CardAction = {
    id: 3,
    icon: 'door',
    label: 'Open door',
    confirmation: 'Really open the door "%s"?',
};
const LOCK_N_GO: CardAction = {
    id: 4,
    icon: 'lockngo',
    label: "Lock 'n' Go",
    confirmation: 'Really start Lock \'n\' Go for "%s"? The door is unlocked and locked again after a short time.',
};
const RING_TO_OPEN: CardAction = {
    id: 1,
    icon: 'ring',
    label: 'Ring to Open',
    title: 'Activate Ring to Open',
    confirmation: 'Really activate Ring to Open for "%s"? The door opens at the next ring.',
};
const CONTINUOUS: CardAction = {
    id: 4,
    icon: 'continuous',
    label: 'Continuous mode',
    title: 'Activate continuous mode',
    confirmation: 'Really activate the continuous mode for "%s"? The door opens at every ring.',
};

/**
 * The kind of a device by the ID of its channel, e.g. `nuki-extended.0.openers.bell`
 *
 * @param device ID of the channel
 */
export function getKind(device: string): DeviceKind {
    return device.split('.')[2] === 'openers' ? 'opener' : 'lock';
}

/**
 * The state of a device
 *
 * @param kind kind of the device
 * @param values values of its states
 */
export function getStateView(kind: DeviceKind, values: DeviceValues): StateView {
    if (typeof values.lockState !== 'number') {
        return UNKNOWN;
    }
    if (kind === 'opener' && values.lockState === 1 && values.mode === MODE_CONTINUOUS) {
        return { text: 'Opens on ring', tone: 'warning', ring: 'ajar' };
    }
    return (kind === 'opener' ? OPENER_STATES : LOCK_STATES)[values.lockState] || UNKNOWN;
}

/**
 * The actions that make sense in the current state. The first one is the action of the dial
 *
 * @param kind kind of the device
 * @param values values of its states
 */
export function getActions(kind: DeviceKind, values: DeviceValues): CardAction[] {
    const { lockState, mode } = values;
    if (kind === 'opener') {
        return [
            OPEN,
            lockState === 3
                ? { id: 2, icon: 'ring', label: 'Ring to Open', title: 'Deactivate Ring to Open', pressed: true }
                : { ...RING_TO_OPEN, pressed: false },
            mode === MODE_CONTINUOUS
                ? {
                      id: 5,
                      icon: 'continuous',
                      label: 'Continuous mode',
                      title: 'Deactivate continuous mode',
                      pressed: true,
                  }
                : { ...CONTINUOUS, pressed: false },
        ];
    }
    switch (lockState) {
        case 1: // locked
        case 4: // locking
            return [UNLOCK, OPEN, LOCK_N_GO];
        case 2: // unlocking
        case 3: // unlocked
        case 5: // unlatched
        case 6: // unlocked (lock 'n' go)
        case 7: // unlatching
            return [LOCK, OPEN, LOCK_N_GO];
        default:
            // e.g. blocked: nobody knows which direction helps
            return [LOCK, UNLOCK, OPEN];
    }
}

/**
 * The state of the door sensor, `null` if there is no active one
 *
 * @param values values of the states of the device
 */
export function getDoor(values: DeviceValues): { text: string; tone: Tone; open: boolean } | null {
    switch (values.doorState) {
        case 2:
            return { text: 'Door closed', tone: 'ok', open: false };
        case 3:
            return { text: 'Door open', tone: 'warning', open: true };
        case 5:
            return { text: 'Calibrating', tone: 'info', open: false };
        default:
            return null;
    }
}

/**
 * The battery, `null` if nothing is known. The level is `null` if the device only reports if it is critical
 *
 * @param values values of the states of the device
 */
export function getBattery(values: DeviceValues): { level: number | null; critical: boolean } | null {
    const level = [values.batteryChargeState, values.batteryCharge].find(value => typeof value === 'number') ?? null;
    if (level === null && typeof values.batteryCritical !== 'boolean') {
        return null;
    }
    return {
        level: level === null ? null : Math.max(0, Math.min(100, level)),
        critical: values.batteryCritical === true,
    };
}

/**
 * Day and time in the language of the user, the day in words if it was today or yesterday
 *
 * @param date time in ms
 * @param now current time in ms
 * @param lang language
 */
export function formatDate(date: number, now: number, lang: string): string {
    const time = new Date(date).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
    // by the calendar and not by 24 hours
    const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
    const day =
        days === 0 || days === -1
            ? new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(days, 'day')
            : new Date(date).toLocaleDateString(lang, { day: 'numeric', month: 'short' });
    return `${day}, ${time}`;
}
