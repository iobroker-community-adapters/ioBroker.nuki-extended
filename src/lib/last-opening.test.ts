import assert from 'node:assert/strict';
import { getLastOpening } from './last-opening';

const entry = (minute: number, data: Record<string, any> = {}): Record<string, any> => ({
    name: 'Alice',
    action: 1,
    trigger: 5,
    state: 0,
    date: `2026-01-01T10:0${minute}:00.000Z`,
    ...data,
});

describe('getLastOpening', () => {
    it('returns the newest opening regardless of the order', () => {
        assert.deepEqual(
            getLastOpening([entry(1), entry(3, { name: 'Bob', action: 3, trigger: 255 }), entry(2)], false),
            {
                name: 'Bob',
                action: 3,
                trigger: 255,
                date: Date.UTC(2026, 0, 1, 10, 3),
            },
        );
    });

    it('ignores locking, the door sensor and failed attempts', () => {
        const log = [
            entry(6, { action: 2 }),
            entry(5, { action: 240 }),
            entry(4, { state: 1 }),
            entry(3, { trigger: 253, source: 3 }),
            entry(1),
        ];
        assert.equal(getLastOpening(log, false)?.date, Date.UTC(2026, 0, 1, 10, 1));
    });

    it('ignores changes of the mode of an opener', () => {
        const log = [entry(5, { action: 1 }), entry(4, { action: 4 }), entry(2, { action: 3 })];
        assert.equal(getLastOpening(log, true)?.date, Date.UTC(2026, 0, 1, 10, 2));
    });

    it('has an empty name, if the user is unknown', () => {
        assert.equal(getLastOpening([entry(1, { name: undefined, trigger: 1 })], false)?.name, '');
    });

    it('returns null, if there is no opening', () => {
        assert.equal(getLastOpening([{ id: 1 }, entry(1, { action: 2 })], false), null);
    });
});
