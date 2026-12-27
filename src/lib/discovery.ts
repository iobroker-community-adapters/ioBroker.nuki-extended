import { requestJson } from './http';
import { errorMessage } from './types';

const DISCOVERY_URL = 'https://api.nuki.io/discover/bridges';
const DISCOVERY_TIMEOUT = 10_000;
/** The bridge answers after its button was pressed, but after 30 seconds at the latest */
const AUTH_TIMEOUT = 35_000;
const DEFAULT_BRIDGE_PORT = 8080;

/** Bridge found by the discovery service of Nuki */
export interface DiscoveredBridge {
    bridgeId: number;
    /** Not set for software bridges */
    ip?: string;
    port?: number;
}

type BridgeRow = ioBroker.AdapterConfig['bridges'][number];

/** Answer for the button in the configuration */
export interface SearchResult {
    result?: string;
    error?: string;
    native?: { bridges: BridgeRow[] };
}

/** Find all bridges in the local network */
export async function discoverBridges(): Promise<DiscoveredBridge[]> {
    const answer = await requestJson<{ bridges: DiscoveredBridge[] }>(DISCOVERY_URL, { timeout: DISCOVERY_TIMEOUT });
    return answer?.bridges || [];
}

/**
 * Get the token of a bridge. The user must press the button of the bridge.
 *
 * @param ip IP address of the bridge
 * @param port port of the bridge
 */
export async function requestBridgeToken(ip: string, port: number | string): Promise<string | undefined> {
    const answer = await requestJson<{ token?: string }>(`http://${ip}:${port}/auth`, { timeout: AUTH_TIMEOUT });
    return answer?.token;
}

/**
 * Search for bridges and add the new ones to the table of the configuration.
 *
 * @param configured current rows of the table
 * @param log logger of the adapter
 */
export async function searchBridges(
    configured: BridgeRow[] | undefined,
    log: Pick<ioBroker.Logger, 'info' | 'warn'>,
): Promise<SearchResult> {
    const bridges = (Array.isArray(configured) ? configured : []).map(bridge => ({ ...bridge }));
    let found: DiscoveredBridge[];
    try {
        found = await discoverBridges();
    } catch (err) {
        log.warn(`Error while discovering bridges: ${errorMessage(err)}`);
        return { error: 'discoveryFailed' };
    }
    log.info(`Bridges discovered: ${found.length}`);
    if (!found.length) {
        return { error: 'noBridges' };
    }

    for (const { bridgeId, ip, port } of found) {
        if (!bridges.some(bridge => Number(bridge.bridge_id) === bridgeId)) {
            bridges.push({
                bridge_id: bridgeId,
                bridge_name: `Bridge ${bridgeId}`,
                bridge_ip: ip || '',
                bridge_port: port || DEFAULT_BRIDGE_PORT,
                bridge_token: '',
                active: true,
            });
        }
    }

    // ask all bridges at the same time, as the user has only 30 seconds to press the button
    const foundIds = found.map(({ bridgeId }) => bridgeId);
    await Promise.all(
        bridges
            .filter(bridge => !bridge.bridge_token && bridge.bridge_ip && foundIds.includes(Number(bridge.bridge_id)))
            .map(async bridge => {
                try {
                    bridge.bridge_token =
                        (await requestBridgeToken(bridge.bridge_ip!, bridge.bridge_port || DEFAULT_BRIDGE_PORT)) || '';
                } catch (err) {
                    log.warn(`Error while authenticating bridge ${bridge.bridge_id}: ${errorMessage(err)}`);
                }
            }),
    );

    const complete = bridges.every(bridge => bridge.bridge_token);
    return { result: complete ? 'bridgesFound' : 'tokenMissing', native: { bridges } };
}
