/** States and actions of the Opener by their ID in the Nuki APIs */
export const OPENER: Record<string, Record<number, string>> = {
    STATES: {
        0: 'UNTRAINED',
        1: 'ONLINE',
        3: 'RING_TO_OPEN',
        5: 'OPEN',
        7: 'OPENING',
        253: 'BOOT_RUN',
        255: 'UNDEFINED',
    },

    ACTIONS: {
        0: 'NO_ACTION',
        1: 'ACTIVE RTO',
        2: 'DEACTIVATE RTO',
        3: 'ELECTRIC STRIKE ACTUATION',
        4: 'ACTIVATE CM',
        5: 'DEACTIVATE CM',
    },

    BUTTON: {
        0: 'NO_ACTION',
        1: 'TOGGLE RTO',
        2: 'ACTIVATE RTO',
        3: 'DEACTIVATE RTO',
        4: 'TOGGLE CM',
        5: 'ACTIVATE CM',
        6: 'DEACTIVATE CM',
        7: 'OPEN',
    },
};
