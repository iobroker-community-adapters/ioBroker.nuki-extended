import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatDate, getActions, getBattery, getDoor, getKind, getStateView, type DeviceKind } from './model';

const LOCK_STATES = [undefined, 0, 1, 2, 3, 4, 5, 6, 7, 254, 255];
const OPENER_STATES = [undefined, 0, 1, 3, 5, 7, 253, 255];
const KINDS: [DeviceKind, (number | undefined)[]][] = [
    ['lock', LOCK_STATES],
    ['opener', OPENER_STATES],
];

describe('web component', () => {
    it('asks before every action that opens or may open the door', () => {
        // lock and deactivate a mode of the opener
        const harmless: Record<DeviceKind, number[]> = { lock: [2], opener: [2, 5] };
        for (const [kind, states] of KINDS) {
            for (const lockState of states) {
                for (const mode of [2, 3]) {
                    for (const action of getActions(kind, { lockState, mode })) {
                        assert.equal(
                            !action.confirmation,
                            harmless[kind].includes(action.id),
                            `${kind} ${action.label}`,
                        );
                    }
                }
            }
        }
    });

    it('offers the actions that fit the state', () => {
        const ids = (kind: DeviceKind, lockState: number, mode = 2): number[] =>
            getActions(kind, { lockState, mode }).map(({ id }) => id);
        assert.deepEqual(ids('lock', 1), [1, 3, 4]);
        assert.deepEqual(ids('lock', 3), [2, 3, 4]);
        assert.deepEqual(ids('lock', 254), [2, 1, 3]);
        assert.deepEqual(ids('opener', 1), [3, 1, 4]);
        assert.deepEqual(ids('opener', 3), [3, 2, 4]);
        assert.deepEqual(ids('opener', 1, 3), [3, 1, 5]);
    });

    it('knows the kind of the device', () => {
        assert.equal(getKind('nuki-extended.0.openers.bell'), 'opener');
        assert.equal(getKind('nuki-extended.0.smartlocks.openers'), 'lock');
    });

    it('shows the state', () => {
        assert.equal(getStateView('lock', { lockState: 1 }).ring, 'closed');
        assert.equal(getStateView('lock', {}).text, 'Unknown');
        // it is not sure if the door is locked
        assert.equal(getStateView('lock', { lockState: 254 }).ring, 'unknown');
        assert.equal(getStateView('lock', { lockState: 255 }).text, 'Unknown');
        assert.equal(getStateView('opener', { lockState: 1, mode: 3 }).text, 'Opens on ring');
    });

    it('shows door and battery only if they are known', () => {
        assert.equal(getDoor({ doorState: 1 }), null);
        assert.equal(getDoor({ doorState: 3 })?.open, true);
        assert.equal(getBattery({}), null);
        assert.deepEqual(getBattery({ batteryCritical: true }), { level: null, critical: true });
        assert.deepEqual(getBattery({ batteryChargeState: 80, batteryCritical: false }), {
            level: 80,
            critical: false,
        });
        assert.deepEqual(getBattery({ batteryCharge: 0 }), { level: 0, critical: false });
    });

    it('formats the time by the calendar', () => {
        const now = new Date(2026, 11, 29, 0, 30).getTime();
        assert.equal(formatDate(new Date(2026, 11, 29, 0, 10).getTime(), now, 'de'), 'heute, 00:10');
        assert.equal(formatDate(new Date(2026, 11, 28, 23, 50).getTime(), now, 'de'), 'gestern, 23:50');
        assert.equal(formatDate(new Date(2026, 11, 24, 18, 5).getTime(), now, 'de'), '24. Dez., 18:05');
    });

    it('has all texts in every language', () => {
        const keys = new Set<string>();
        for (const [kind, states] of KINDS) {
            for (const lockState of states) {
                for (const mode of [2, 3]) {
                    keys.add(getStateView(kind, { lockState, mode }).text);
                    for (const { label, title, confirmation } of getActions(kind, { lockState, mode })) {
                        [label, title, confirmation].forEach(key => key && keys.add(key));
                    }
                }
            }
        }
        [2, 3, 5].forEach(doorState => keys.add(getDoor({ doorState })!.text));
        // the texts of the element itself
        const code = readFileSync(join(__dirname, 'nuki-lock.ts'), 'utf8');
        for (const [, key] of code.matchAll(/#t\((?:[\w]+ \? )?'([^']+)'/g)) {
            keys.add(key);
        }
        assert.ok(keys.has('Cancel') && keys.has('Offline'));

        const folder = join(__dirname, '..', 'i18n');
        const files = readdirSync(folder);
        assert.equal(files.length, 11);
        for (const file of files) {
            const texts = JSON.parse(readFileSync(join(folder, file), 'utf8')) as Record<string, string>;
            for (const key of keys) {
                assert.ok(texts[key], `${file}: ${key}`);
                assert.equal(texts[key].includes('%s'), key.includes('%s'), `${file}: ${key}`);
            }
        }
    });
});
