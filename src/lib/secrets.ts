import type { AdapterInstance } from '@iobroker/adapter-core';
import { errorMessage } from './types';

const ENCRYPTED_PREFIX = '$/aes-192-cbc:';
const ENCRYPTED_ATTRIBUTES = ['api_token', 'bridges.bridge_token'];

/**
 * Take over tokens that an older version has stored as plain text.
 *
 * js-controller decrypts all attributes of `encryptedNative` on start without checking whether they are encrypted, so
 * plain text arrives as garbage in the configuration. The tokens are corrected in the configuration and stored encrypted.
 *
 * @param adapter instance of the adapter
 */
export async function migrateTokens(adapter: AdapterInstance): Promise<void> {
    try {
        const instance = await adapter.getForeignObjectAsync(`system.adapter.${adapter.namespace}`);
        if (!ENCRYPTED_ATTRIBUTES.every(attr => instance?.encryptedNative?.includes(attr))) {
            // js-controller neither decrypts nor encrypts, so storing would restart the instance again and again
            return;
        }
        const systemConfig = await adapter.getForeignObjectAsync('system.config');
        const native = (instance?.native || {}) as Partial<ioBroker.AdapterConfig>;
        // with another secret, js-controller uses a legacy encryption without prefix. As it mixes the text with the
        // secret, the result does not look like a token
        const hasPrefix = /^[0-9a-f]{48}$/.test(String(systemConfig?.native?.secret));
        const isPlainText = (value: unknown): value is string =>
            typeof value === 'string' &&
            !!value &&
            !value.startsWith(ENCRYPTED_PREFIX) &&
            (hasPrefix || /^[\w-]+$/.test(value));

        let found = false;
        if (isPlainText(native.api_token)) {
            adapter.config.api_token = native.api_token;
            found = true;
        }
        native.bridges?.forEach(({ bridge_token: token }, i) => {
            if (isPlainText(token) && adapter.config.bridges[i]) {
                adapter.config.bridges[i].bridge_token = token;
                found = true;
            }
        });

        if (found && hasPrefix) {
            adapter.log.info('Tokens are now stored encrypted. The instance will be restarted.');
            // all encrypted attributes are required, as the stored ones are decrypted without a check.
            // Copy them, as js-controller encrypts the passed objects
            const { api_token, bridges } = adapter.config;
            await adapter.updateConfig(structuredClone({ api_token, bridges }));
        }
    } catch (err) {
        adapter.log.warn(`Cannot check whether the tokens are stored encrypted: ${errorMessage(err)}`);
    }
}
