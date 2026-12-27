import type { AdapterInstance } from '@iobroker/adapter-core';
import assert from 'node:assert/strict';
import { migrateTokens } from './secrets';

const AES_SECRET = '0123456789abcdef'.repeat(3);
const ENCRYPTED = '$/aes-192-cbc:00:11';
type Config = Pick<ioBroker.AdapterConfig, 'api_token' | 'bridges'>;

/**
 * Run the migration.
 *
 * @param native stored configuration
 * @param config configuration as decrypted by js-controller
 * @param secret secret of the system
 * @param encryptedNative encrypted attributes of the instance
 */
async function migrate(
    native: Config,
    config: Config,
    secret = AES_SECRET,
    encryptedNative = ['api_token', 'bridges.bridge_token'],
): Promise<{ config: Config; stored: Config[] }> {
    const stored: Config[] = [];
    const adapter = {
        namespace: 'nuki-extended.0',
        config,
        log: { info: () => {}, warn: (text: string) => assert.fail(text) },
        getForeignObjectAsync: (id: string) =>
            Promise.resolve(
                id === 'system.config' ? { native: { secret } } : { native: structuredClone(native), encryptedNative },
            ),
        updateConfig: (newConfig: Config) => {
            stored.push(structuredClone(newConfig));
            // js-controller encrypts the passed objects
            newConfig.bridges.forEach(bridge => (bridge.bridge_token = ENCRYPTED));
            return Promise.resolve();
        },
    };
    await migrateTokens(adapter as unknown as AdapterInstance);
    return { config, stored };
}

const garbage = '\u0001\u0002';
const bridge = (bridge_token: string): Config['bridges'][number] => ({ bridge_name: 'Door', bridge_token });

describe('migrateTokens', () => {
    it('takes over plain text and stores it encrypted', async () => {
        const plain = { api_token: 'abc', bridges: [bridge('t1'), bridge('t2')] };
        const result = await migrate(plain, { api_token: garbage, bridges: [bridge(garbage), bridge(garbage)] });
        assert.deepEqual(result.config, plain);
        assert.deepEqual(result.stored, [plain]);
    });

    it('keeps the tokens that are already encrypted', async () => {
        const result = await migrate(
            { api_token: ENCRYPTED, bridges: [bridge(ENCRYPTED), bridge('t2')] },
            { api_token: 'abc', bridges: [bridge('t1'), bridge(garbage)] },
        );
        const expected = { api_token: 'abc', bridges: [bridge('t1'), bridge('t2')] };
        assert.deepEqual(result.config, expected);
        assert.deepEqual(result.stored, [expected]);
    });

    it('stores nothing, if all tokens are encrypted or empty', async () => {
        const result = await migrate(
            { api_token: '', bridges: [bridge(ENCRYPTED)] },
            { api_token: '', bridges: [bridge('t1')] },
        );
        assert.deepEqual(result.stored, []);
        assert.equal(result.config.bridges[0].bridge_token, 't1');
    });

    it('handles the legacy encryption', async () => {
        const result = await migrate(
            { api_token: 'abc-123', bridges: [bridge('\u0005\u0017x')] },
            { api_token: garbage, bridges: [bridge('t1')] },
            'Zgfr56gFe87jJOM',
        );
        assert.deepEqual(result.config, { api_token: 'abc-123', bridges: [bridge('t1')] });
        assert.deepEqual(result.stored, []);
    });

    it('stores nothing, if js-controller does not know the encrypted attributes', async () => {
        const plain = { api_token: 'abc', bridges: [bridge('t1')] };
        const result = await migrate(plain, structuredClone(plain), AES_SECRET, []);
        assert.deepEqual(result, { config: plain, stored: [] });
    });
});
