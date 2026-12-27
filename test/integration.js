const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { tests } = require('@iobroker/testing');
const { encryptedNative, protectedNative } = require('../io-package.json');

const INSTANCE = 'system.adapter.nuki-extended.0';
const TOKEN = 'plainToken';

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        let encryptedToken;

        suite('Token stored as plain text by an older version', getHarness => {
            it('is used and then stored encrypted', async function () {
                this.timeout(60000);
                encryptedToken = await runWithToken(getHarness(), TOKEN, token => token !== TOKEN);
                assert.match(encryptedToken, /^\$\/aes-192-cbc:/);
            });
        });

        suite('Token stored encrypted', getHarness => {
            it('is used and not changed', async function () {
                this.timeout(60000);
                assert.ok(encryptedToken, 'The previous test has failed');
                assert.equal(await runWithToken(getHarness(), encryptedToken, () => true), encryptedToken);
            });
        });
    },
});

/**
 * Start the adapter with a simulated bridge and check that the bridge receives the right token.
 *
 * @param harness the test harness
 * @param token token to store in the configuration
 * @param isDone checks if the stored token has the expected value
 * @returns the token stored after the start
 */
async function runWithToken(harness, token, isDone) {
    const receivedTokens = new Set();
    const bridge = http.createServer((req, res) => {
        receivedTokens.add(new URL(req.url, 'http://localhost').searchParams.get('token'));
        res.setHeader('Content-Type', 'application/json');
        res.end(req.url.startsWith('/list') ? '[]' : '{"callbacks":[]}');
    });
    await new Promise(resolve => bridge.listen(0, '127.0.0.1', resolve));

    try {
        const systemConfig = await harness.objects.getObjectAsync('system.config');
        systemConfig.native = { ...systemConfig.native, secret: '0123456789abcdef'.repeat(3) };
        await harness.objects.setObjectAsync('system.config', systemConfig);

        const instance = await harness.objects.getObjectAsync(INSTANCE);
        // js-controller does the same during the update
        Object.assign(instance, { encryptedNative, protectedNative });
        instance.native.bridges = [
            {
                bridge_id: '1',
                bridge_name: 'Test',
                bridge_ip: '127.0.0.1',
                bridge_port: bridge.address().port,
                bridge_token: token,
                active: true,
            },
        ];
        await harness.objects.setObjectAsync(INSTANCE, instance);
        await harness.startAdapterAndWait();

        let storedToken;
        for (let i = 0; i < 100; i++) {
            storedToken = (await harness.objects.getObjectAsync(INSTANCE)).native.bridges[0].bridge_token;
            if (receivedTokens.size && isDone(storedToken)) {
                break;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.deepEqual([...receivedTokens], [TOKEN]);
        return storedToken;
    } finally {
        bridge.closeAllConnections();
        bridge.close();
    }
}
