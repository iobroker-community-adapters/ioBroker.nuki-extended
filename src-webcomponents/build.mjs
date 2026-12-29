/**
 * Builds the web component into `admin/webcomponents`: the module, its manifest and its icon.
 * The texts of both come from the folder `i18n` of the adapter.
 */
import { build } from 'esbuild';
import { checkManifest } from '@iobroker/web-components';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = dirname(fileURLToPath(import.meta.url));
const root = join(src, '..');
const dest = join(root, 'admin', 'webcomponents');

const i18n = Object.fromEntries(
    readdirSync(join(root, 'i18n')).map(file => [
        file.replace('.json', ''),
        JSON.parse(readFileSync(join(root, 'i18n', file), 'utf8')),
    ]),
);

/**
 * A text in all languages
 *
 * @param key the English text
 */
function text(key) {
    return Object.fromEntries(
        Object.entries(i18n).map(([lang, texts]) => {
            if (!texts[key]) {
                throw new Error(`The text "${key}" is missing in i18n/${lang}.json`);
            }
            return [lang, texts[key]];
        }),
    );
}

const manifest = {
    $schema: 'https://raw.githubusercontent.com/ioBroker/web-components/main/schemas/manifest.json',
    manifestVersion: 1,
    tag: 'iob-nuki-lock',
    name: text('Nuki lock'),
    description: text('Shows and controls a Smart Lock or an Opener. Opening the door must be confirmed'),
    icon: 'nuki-lock.svg',
    module: 'nuki-lock.js',
    size: { width: 320, height: 340 },
    settings: {
        type: 'panel',
        items: {
            instance: {
                type: 'instance',
                adapter: 'nuki-extended',
                label: text('Instance'),
                default: 'nuki-extended.0',
            },
            device: {
                type: 'selectSendTo',
                label: text('Device'),
                command: 'getDevices',
                instance: '${data.instance}',
            },
            // not "name": vis-2 uses it for the name of the widget
            title: { type: 'text', label: text('Name') },
            readOnly: { type: 'checkbox', label: text('Only show, do not control'), default: false },
            showLastOpening: { type: 'checkbox', label: text('Show last opening'), default: true },
        },
    },
};
const problem = checkManifest(manifest);
if (problem) {
    throw new Error(`The manifest is not correct: ${problem}`);
}

// only the texts that are used by the component
const withoutEscapes = value => value.replaceAll('\\', '');
const code = withoutEscapes(['model.ts', 'nuki-lock.ts'].map(file => readFileSync(join(src, file), 'utf8')).join('\n'));
const texts = Object.fromEntries(
    Object.keys(i18n).map(lang => [
        lang,
        Object.fromEntries(
            Object.entries(i18n[lang]).filter(
                ([key]) => code.includes(`'${withoutEscapes(key)}'`) || code.includes(`"${key}"`),
            ),
        ),
    ]),
);

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
await build({
    entryPoints: [join(src, 'nuki-lock.ts')],
    outfile: join(dest, 'nuki-lock.js'),
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    charset: 'utf8',
    define: { NUKI_TEXTS: JSON.stringify(texts) },
});
writeFileSync(join(dest, 'nuki-lock.json'), `${JSON.stringify(manifest, null, 4)}\n`);
cpSync(join(src, 'nuki-lock.svg'), join(dest, 'nuki-lock.svg'));
console.log(`Built admin/webcomponents with ${Object.keys(texts.en).length} texts`);
