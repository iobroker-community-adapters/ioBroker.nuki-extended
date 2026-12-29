// ioBroker eslint template configuration file for js and ts files
// Please note that esm or react based modules need additional modules loaded.
import config from '@iobroker/eslint-config';

export default [
    ...config,
    {
        // specify files to exclude from linting here
        ignores: [
            '.dev-server/',
            '.vscode/',
            '*.test.js',
            'test/**/*.js',
            '*.config.mjs',
            'build',
            'dist',
            'admin/build',
            'admin/webcomponents',
            'www/**/*.js',
            '**/adapter-config.d.ts',
        ],
    },
    {
        rules: {
            // the types are described where it is necessary
            'jsdoc/require-jsdoc': 'off',
        },
    },
];
