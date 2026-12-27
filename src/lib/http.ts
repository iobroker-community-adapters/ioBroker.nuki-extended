/** Options of a request */
export interface RequestOptions {
    /** Time in ms, after which the request is canceled */
    timeout: number;
    /** Token for the header `Authorization` */
    token?: string;
    /** Data to send. With data the method is POST, otherwise GET */
    body?: Record<string, any>;
    /** Signal to cancel the request */
    signal?: AbortSignal;
}

/**
 * Execute an HTTP request and parse the JSON answer.
 *
 * @param url URL to request
 * @param options options of the request
 * @returns parsed answer or `undefined`, if the answer is empty
 */
export async function requestJson<T>(url: string, options: RequestOptions): Promise<T | undefined> {
    const { timeout, token, body, signal } = options;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }
    if (body) {
        headers['Content-Type'] = 'application/json';
    }

    const signals = [AbortSignal.timeout(timeout)];
    if (signal) {
        signals.push(signal);
    }
    const response = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers,
        body: body && JSON.stringify(body),
        signal: AbortSignal.any(signals),
    });

    // always read the answer, otherwise the connection can not be reused
    const text = await response.text();
    if (!response.ok) {
        throw new Error(`${response.status} - ${text || response.statusText}`);
    }
    return text ? (JSON.parse(text) as T) : undefined;
}
