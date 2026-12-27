import assert from 'node:assert/strict';
import { searchBridges } from './discovery';

const log = { info: (): void => {}, warn: (): void => {} };

describe('searchBridges', () => {
    const originalFetch = globalThis.fetch;
    let authRequests: string[] = [];

    /**
     * Simulate the discovery service and the bridges
     *
     * @param bridges answer of the discovery service
     * @param token answer of the bridges. Without it, the button was not pressed
     */
    function mock(bridges: Record<string, any>[], token?: string): void {
        authRequests = [];
        globalThis.fetch = ((url: string) => {
            if (url.includes('api.nuki.io')) {
                return Promise.resolve(Response.json({ bridges }));
            }
            authRequests.push(url);
            return Promise.resolve(token ? Response.json({ token }) : new Response('', { status: 403 }));
        }) as typeof fetch;
    }

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it('adds a new bridge with its token', async () => {
        mock([{ bridgeId: 5, ip: '192.168.1.5', port: 8081 }], 'abc');
        assert.deepEqual(await searchBridges([], log), {
            result: 'bridgesFound',
            native: {
                bridges: [
                    {
                        bridge_id: 5,
                        bridge_name: 'Bridge 5',
                        bridge_ip: '192.168.1.5',
                        bridge_port: 8081,
                        bridge_token: 'abc',
                        active: true,
                    },
                ],
            },
        });
    });

    it('keeps configured bridges unchanged, also with an ID stored as string', async () => {
        const configured = [{ bridge_id: '5', bridge_name: 'Door', bridge_ip: '10.0.0.1', bridge_token: 'old' }];
        mock([{ bridgeId: 5, ip: '192.168.1.5', port: 8080 }], 'new');
        const result = await searchBridges(configured, log);
        assert.deepEqual(result, { result: 'bridgesFound', native: { bridges: configured } });
        assert.deepEqual(authRequests, []);
    });

    it('reports a missing token, if the button was not pressed', async () => {
        mock([{ bridgeId: 5, ip: '192.168.1.5', port: 8080 }]);
        const result = await searchBridges(undefined, log);
        assert.equal(result.result, 'tokenMissing');
        assert.equal(result.native?.bridges[0].bridge_token, '');
    });

    it('reports errors', async () => {
        mock([]);
        assert.deepEqual(await searchBridges([], log), { error: 'noBridges' });
        globalThis.fetch = () => Promise.reject(new Error('offline'));
        assert.deepEqual(await searchBridges([], log), { error: 'discoveryFailed' });
    });
});
