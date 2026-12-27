import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const readJson = (file: string): Record<string, any> => JSON.parse(readFileSync(join(root, file), 'utf8'));

describe('Configuration', () => {
    const jsonConfig = readJson('admin/jsonConfig.json');
    const panels: Record<string, any>[] = Object.values(jsonConfig.items);

    it('has a control for every native attribute', () => {
        const controls = panels.flatMap(panel => Object.keys(panel.items)).filter(id => !id.startsWith('_'));
        // the type of the refresh has only one supported value
        controls.push('refreshBridgeApiType');
        assert.deepEqual(controls.sort(), Object.keys(readJson('io-package.json').native).sort());
    });

    it('is translated to all languages', () => {
        const texts = new Set<string>();
        const collect = (item: Record<string, any>): void => {
            for (const attr of ['label', 'text', 'help', 'title']) {
                if (item[attr]) {
                    texts.add(item[attr]);
                }
            }
            for (const text of [...Object.values(item.result || {}), ...Object.values(item.error || {})]) {
                texts.add(text as string);
            }
            Object.values((item.items || {}) as Record<string, any>).forEach(collect);
        };
        panels.forEach(collect);

        const files = readdirSync(join(root, 'admin/i18n'));
        assert.equal(files.length, 11);
        for (const file of files) {
            const translations = readJson(`admin/i18n/${file}`);
            assert.deepEqual(Object.keys(translations).sort(), [...texts].sort(), file);
            assert.ok(Object.values(translations).every(Boolean), file);
        }
    });
});
