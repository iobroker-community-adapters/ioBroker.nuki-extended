/** Last successful opening of a device */
export interface LastOpening {
    /** User or device, e.g. a keypad code. Empty, if it is unknown */
    name: string;
    action: number;
    trigger: number;
    /** Time in ms */
    date: number;
}

/** Unlock, unlatch, lock 'n' go, lock 'n' go with unlatch */
const LOCK_OPENING_ACTIONS = [1, 3, 4, 5];
/** Electric strike actuation. The other actions only change the mode */
const OPENER_OPENING_ACTIONS = [3];
/** With this trigger the state 0 is an error, too */
const TRIGGER_KEYPAD_ERROR = 253;

/**
 * Find the last successful opening in the activity log.
 *
 * @param log entries of the activity log of the Web API
 * @param isOpener if the log is from an opener, as its actions have another meaning
 * @see https://api.nuki.io/#/SmartlockLog
 */
export function getLastOpening(log: Record<string, any>[], isOpener: boolean): LastOpening | null {
    const actions = isOpener ? OPENER_OPENING_ACTIONS : LOCK_OPENING_ACTIONS;
    let last: LastOpening | null = null;

    for (const { name, action, trigger, state, date } of log) {
        const time = new Date(date).getTime();
        if (time > (last?.date ?? 0) && actions.includes(action) && !state && trigger !== TRIGGER_KEYPAD_ERROR) {
            last = { name: name || '', action, trigger, date: time };
        }
    }
    return last;
}
