import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NukiWebClient } from './nuki-web-client';
import { errorMessage } from './types';

const LOCK_ID = 0x41234abcd;
const OPENER_ID = 0x22222bbbb;

describe('NukiWebClient', () => {
    let server: Server;
    let client: NukiWebClient;
    let requests: string[];
    let connections: number;
    let answer: { status: number; body?: unknown } | null;

    beforeEach(async () => {
        requests = [];
        connections = 0;
        answer = { status: 200, body: [] };
        server = createServer((req, res) => {
            let body = '';
            req.on('data', chunk => (body += chunk));
            req.on('end', () => {
                requests.push(`${req.method} ${req.url} ${req.headers.authorization} ${body}`.trim());
                if (answer) {
                    res.writeHead(answer.status);
                    res.end(answer.body === undefined ? undefined : JSON.stringify(answer.body));
                }
            });
        });
        server.on('connection', () => connections++);
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        client = new NukiWebClient('abc', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    });

    afterEach(() => {
        client.close();
        server.closeAllConnections();
        server.close();
    });

    it('reads all lists and reuses the connections', async () => {
        await client.getSmartlocks();
        await client.getLogs(LOCK_ID, 1000);
        await client.getUsers(LOCK_ID);
        await client.getNotifications();
        assert.deepEqual(requests, [
            'GET /smartlock Bearer abc',
            `GET /smartlock/${LOCK_ID}/log?limit=1000 Bearer abc`,
            `GET /smartlock/${LOCK_ID}/auth Bearer abc`,
            'GET /notification Bearer abc',
        ]);
        // fetch may open a second connection, before the first one is free again
        assert.ok(connections <= 2, `${connections} connections`);
    });

    it('sends actions and configurations, which have an empty answer', async () => {
        answer = { status: 204 };
        await client.setAction(LOCK_ID, 2);
        await client.setConfig(LOCK_ID, { ledEnabled: true });
        await client.setAdvancedConfig(LOCK_ID, { autoLock: true });
        await client.setAdvancedConfig(OPENER_ID, { doorbellSuppression: 4 });
        // ID of a first generation lock, that starts with the digit of the opener
        await client.setAdvancedConfig(0x2222bbbb, { autoLock: true });
        assert.deepEqual(requests, [
            `POST /smartlock/${LOCK_ID}/action Bearer abc {"action":2}`,
            `POST /smartlock/${LOCK_ID}/config Bearer abc {"ledEnabled":true}`,
            `POST /smartlock/${LOCK_ID}/advanced/config Bearer abc {"autoLock":true}`,
            `POST /smartlock/${OPENER_ID}/advanced/openerconfig Bearer abc {"doorbellSuppression":4}`,
            `POST /smartlock/${0x2222bbbb}/advanced/config Bearer abc {"autoLock":true}`,
        ]);
    });

    it('reports errors of the server and unexpected answers', async () => {
        answer = { status: 401, body: { detailMessage: 'Your access token is not authorized' } };
        await assert.rejects(client.getSmartlocks(), {
            message: '401 - {"detailMessage":"Your access token is not authorized"}',
        });
        answer = { status: 200, body: {} };
        await assert.rejects(client.getSmartlocks(), { message: 'Unexpected answer for smartlock: {}' });
    });

    it('reports the reason of a network error', async () => {
        server.close();
        const err = await client.getSmartlocks().catch((e: unknown) => e);
        assert.match(errorMessage(err), /^fetch failed: .*ECONNREFUSED/);
    });

    it('cancels running requests', async () => {
        answer = null;
        const request = client.getSmartlocks();
        setTimeout(() => client.close(), 20);
        await assert.rejects(request, { name: 'AbortError' });
    });
});
