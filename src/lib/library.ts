import type { AdapterInstance } from '@iobroker/adapter-core';
import { LOCK } from './lock';
import { OPENER } from './opener';
import type { NodeDefinition } from './types';

interface CachedState {
    val?: any;
    ts?: number;
}

interface SetOptions {
    /** Write the value, even if it has not changed */
    force?: boolean;
    /** Subscribe on changes of the state */
    subscribe?: boolean;
}

/** These states change with every update, so they are not logged */
const UPDATES_EXCEPTIONS = ['timestamp', 'datetime', 'UTC', 'localtime', 'last_use_date', 'lastSeen'];

/** Characters that are removed or replaced in IDs */
const FORBIDDEN_CHARACTERS = /[<> ,;!?[\]*'"\\&^$()/]/g;

/**
 * Creates objects and writes states, but only the ones that have changed.
 *
 * Based on the library of Zefau (https://github.com/Zefau/, MIT License)
 */
export class Library {
    /** Definition of the connection indicator */
    static readonly CONNECTION: NodeDefinition = {
        node: 'info.connection',
        description: 'Adapter Connection Status',
        role: 'indicator.connected',
        type: 'boolean',
    };

    private readonly adapter: AdapterInstance;
    private readonly nodes: Record<string, NodeDefinition>;
    private readonly updatesInLog: boolean;
    /** Last known values. `null`: the object was created, but it has no value yet */
    private states: Record<string, CachedState | null | undefined> = {};
    private readonly subscriptions: string[] = [];
    /** Types of the states that were created in previous runs */
    private readonly oldTypes = new Map<string, ioBroker.CommonType>();

    /**
     * @param adapter instance of the adapter
     * @param options options
     * @param options.nodes definitions of the known states
     * @param options.updatesInLog log every change of a state
     */
    constructor(
        adapter: AdapterInstance,
        options: { nodes?: Record<string, NodeDefinition>; updatesInLog?: boolean } = {},
    ) {
        this.adapter = adapter;
        this.nodes = options.nodes || {};
        this.updatesInLog = options.updatesInLog || false;
    }

    /**
     * Show the instance as not connected and read all existing states, so later only changed values are written.
     *
     * The order is important: the connection of the previous run must be reset before the states are read.
     */
    async initialize(): Promise<void> {
        const { node: id, description: name, role, type } = Library.CONNECTION as Required<NodeDefinition>;
        await this.adapter.setObjectNotExistsAsync('info', {
            type: 'channel',
            common: { name: 'Adapter Information' },
            native: {},
        });
        await this.adapter.setObjectNotExistsAsync(id, {
            type: 'state',
            common: { name, role, type, read: true, write: false },
            native: {},
        });
        await this.adapter.setState(id, false, true);

        const states = await this.adapter.getStatesAsync(`${this.adapter.namespace}.*`);
        for (const [stateId, state] of Object.entries(states || {})) {
            this.setDeviceState(stateId.replace(`${this.adapter.namespace}.`, ''), state?.val);
        }

        const objects = await this.adapter.getAdapterObjectsAsync();
        for (const [objectId, object] of Object.entries(objects)) {
            if (object.type === 'state') {
                this.oldTypes.set(objectId.replace(`${this.adapter.namespace}.`, ''), object.common.type);
            }
        }
    }

    /**
     * Get a copy of the definition of a state.
     *
     * @param node name of the definition
     */
    getNode(node: string): NodeDefinition {
        return structuredClone(
            this.nodes[this.clean(node)] ||
                this.nodes[this.clean(node.replace(/\.\d+\./g, '.'))] || {
                    description: '(no description given)',
                    role: 'state',
                    type: 'string',
                    convert: null,
                },
        );
    }

    /**
     * Show the instance as not connected. The instance keeps running, so it can still be configured.
     *
     * @param message reason for the log
     */
    terminate(message: string): void {
        this.states = {};
        this.set(Library.CONNECTION, false);
        this.adapter.log.warn(message);
    }

    /**
     * Remove special characters from a string.
     *
     * @param string string to clean
     * @param lowerCase convert the string to lower case
     * @param replacement replacement for the special characters
     */
    clean(string: string, lowerCase?: boolean, replacement = ''): string {
        const result = string.replace(FORBIDDEN_CHARACTERS, replacement);
        return lowerCase ? result.toLowerCase() : result;
    }

    /**
     * Send the answer to a message.
     *
     * @param msg received message
     * @param response answer
     */
    respond(msg: ioBroker.Message, response: Record<string, any>): void {
        this.adapter.sendTo(msg.from, msg.command, response, msg.callback);
    }

    /**
     * Capitalize the first letter of a string.
     *
     * @param str string to capitalize
     */
    ucFirst(str: string): string {
        return str.charAt(0).toUpperCase() + str.slice(1);
    }

    /**
     * Get the cached value of a state. Empty values are returned as `false`, unknown states as `null`.
     *
     * @param state ID of the state
     */
    getDeviceState(state: string): any {
        const cached = this.states[state];
        return cached ? cached.val || false : null;
    }

    /**
     * Remember the value of a state without writing it.
     *
     * @param state ID of the state
     * @param value value of the state
     */
    setDeviceState(state: string, value: unknown): void {
        const cached = this.states[state];
        if (
            this.updatesInLog &&
            (!cached || cached.val != value) &&
            !UPDATES_EXCEPTIONS.includes(state.substring(state.lastIndexOf('.') + 1))
        ) {
            this.adapter.log.debug(
                `Updated state ${state} to value ${JSON.stringify(value)} (from ${JSON.stringify(cached?.val)}).`,
            );
        }
        this.states[state] = { ...cached, val: value, ts: Math.round(Date.now() / 1000) };
    }

    /**
     * Delete an object with all its states.
     *
     * @param id ID of the object
     * @param callback called after all objects were deleted
     */
    del(id: string, callback?: () => void): void {
        // create the object to have at least one deletion (in case no objects exist at all)
        this.createNode({ node: id, description: 'DELETED' }, () => {
            this.deleteObjects(id)
                .catch((e: unknown) => this.adapter.log.warn(`Could not delete ${id}: ${String(e)}`))
                .finally(() => callback?.());
        });
    }

    private async deleteObjects(id: string): Promise<void> {
        const states = await this.adapter.getStatesAsync(`${id}.*`);
        const ids = [...Object.keys(states || {}), id];
        for (const objectId of ids) {
            await this.adapter.delObjectAsync(objectId);
            this.states[objectId.replace(`${this.adapter.namespace}.`, '')] = undefined;
        }
        this.adapter.log.debug(`Deleted state ${id} with ${ids.length} objects.`);
    }

    /**
     * Set a value and create the object for it, if it is missing.
     *
     * @param node definition of the state or channel
     * @param value value to set
     * @param options additional options
     */
    set(node: NodeDefinition, value?: unknown, options: SetOptions = {}): void {
        const id = node.node;
        if (id && this.states[id] !== undefined) {
            this.setTypedValue(id, node, value, options);
            this.subscribe(id, options);
        } else if (!id || (node.name === undefined && node.description === undefined)) {
            this.adapter.log.error(`Error: State not properly defined (${JSON.stringify(node)})!`);
        } else {
            this.createNode(node, () => {
                this.subscribe(id, options);
                this.setTypedValue(id, node, value, options);
            });
        }
    }

    /**
     * Set a value and correct the type of the object before, if an older version has created it with a wrong type.
     *
     * @param id ID of the state
     * @param node definition of the state
     * @param value value to set
     * @param options additional options
     */
    private setTypedValue(id: string, node: NodeDefinition, value: unknown, options: SetOptions): void {
        const type = node.common?.type || node.type;
        const oldType = this.oldTypes.get(id);
        if (!type || !oldType || oldType === type || oldType === 'mixed' || typeof value !== type) {
            this.setValue(id, value, options);
            return;
        }

        this.oldTypes.delete(id);
        this.adapter.log.debug(`Correct type of ${id} from ${oldType} to ${type}`);
        this.adapter
            .extendObject(id, { common: { type } })
            .catch((e: unknown) => this.adapter.log.warn(`Cannot correct type of ${id}: ${String(e)}`))
            // force, as the old value may only differ in its type
            .finally(() => this.setValue(id, value, { ...options, force: true }));
    }

    private subscribe(id: string, options: SetOptions): void {
        if (options.subscribe && !this.subscriptions.includes(id)) {
            this.adapter.subscribeStates(id);
            this.subscriptions.push(id);
        }
    }

    private createNode(node: NodeDefinition, callback: () => void): void {
        const id = node.node!;
        const name = node.name || node.description || id;
        let object: ioBroker.SettableObject;

        if (node.role === 'device' || node.role === 'channel') {
            object = { type: node.role, common: { name }, native: node.native || {} };
        } else {
            const common: ioBroker.StateCommon = {
                name,
                read: true,
                write: false,
                ...node.common,
                role: node.common?.role || node.role || 'state',
                type: node.common?.type || node.type || 'string',
            };
            if (common.role.includes('button')) {
                common.read = false;
                common.write = true;
            }
            object = { type: 'state', common, native: node.native || {} };
        }

        void this.adapter.setObjectNotExists(id, object, () => {
            this.states[id] = null;
            callback();
        });
    }

    /**
     * Write a value, if it has changed.
     *
     * @param state ID of the state
     * @param value value to set
     * @param options additional options
     */
    setValue(state: string, value: unknown, options: SetOptions = {}): void {
        const cached = this.states[state];
        // the loose comparison is intended: the type of the stored value may differ from the type of the API
        if (value !== undefined && (options.force || !cached || cached.val != value)) {
            this.setDeviceState(state, value);
            this.adapter
                .setState(state, { val: value as ioBroker.StateValue, ts: Date.now(), ack: true })
                .catch((e: unknown) => this.adapter.log.warn(`Cannot set state ${state}: ${String(e)}`));
        } else {
            this.states[state] = { ...cached, ts: Math.round(Date.now() / 1000) };
        }
    }

    /**
     * Write the payload of an API to the states.
     *
     * @param key path in the payload, empty for the root
     * @param data payload
     * @param prefix ID of the channel to write to
     */
    readData(key: string, data: any, prefix: string): void {
        // only proceed if data is given
        if (data === undefined || data === 'undefined') {
            return;
        }

        // get node details
        key = key ? this.clean(key, false, '_') : '';
        const node = this.getNode(prefix.includes('users.') ? `users.${key}` : key);

        // add node details
        const isOpener = prefix.includes('opener');
        if (key.includes('.state')) {
            node.common = { states: isOpener ? OPENER.STATES : LOCK.STATES };
        }
        if (key.includes('.lastAction') || key === 'lastOpening.action') {
            node.common = { states: isOpener ? OPENER.ACTIONS : LOCK.ACTIONS };
        }

        // loop nested data
        if (data !== null && typeof data === 'object' && !node.convert) {
            if (Object.keys(data).length > 0) {
                // create channel
                if (node.role === 'channel') {
                    this.set({
                        node: `${prefix}.${node.state || key}`,
                        role: 'channel',
                        description: node.description || this.ucFirst(key.substring(key.lastIndexOf('.') + 1)),
                    });
                }

                // read nested data
                const isList = node.role === 'channel' && Array.isArray(data);
                for (const nestedKey in data) {
                    // the elements of a list need a channel, too
                    if (isList && data[nestedKey] && typeof data[nestedKey] === 'object') {
                        this.set({ node: `${prefix}.${key}.${nestedKey}`, role: 'channel', description: nestedKey });
                    }
                    this.readData((key ? `${key}.` : '') + nestedKey, data[nestedKey], prefix);
                }
            }
            return;
        }

        // write to states
        data = this.convertNode(node, data);

        if (node.skip) {
            return;
        }

        // create channel if node.state is nested
        if (
            node.state?.includes('.') &&
            node.state.substring(0, node.state.lastIndexOf('.')) !== key.substring(0, key.lastIndexOf('.'))
        ) {
            const pos = node.state.indexOf('.');
            this.readData(node.state.substring(0, pos), { [node.state.substring(pos + 1)]: data }, prefix);
        }

        const id = `${prefix}.${node.state || key}`;
        // only the configuration can be changed by the user
        const isConfig = id.toLowerCase().includes('config');
        this.set(
            {
                ...node,
                node: id,
                description: node.description || this.ucFirst(key.substring(key.lastIndexOf('.') + 1)),
                common: { ...node.common, write: isConfig },
            },
            data,
            // the time of the battery values shows that the device is still alive, so always write them
            { subscribe: isConfig, force: /\.state\.\w*battery\w*$/i.test(id) },
        );
    }

    /**
     * Convert a value to the type of the state.
     *
     * @param node definition of the state. The type is corrected, if there is no definition for this state
     * @param data value to convert
     */
    private convertNode(node: NodeDefinition, data: any): any {
        // flatten Array
        if (Array.isArray(data)) {
            data = data.join(',');
        }

        if (node.description === '(no description given)' && node.type === 'string' && !node.convert) {
            // there is no definition for this state, so take the type of the value
            if (typeof data === 'boolean' || typeof data === 'number') {
                node.type = typeof data as 'boolean' | 'number';
            }
        }

        if (node.type === 'number' && typeof data === 'string') {
            data = data.includes('.') ? parseFloat(data) : parseInt(data, 10);
        }

        if (node.type === 'boolean') {
            if (node.common?.states) {
                // type is boolean, but states are given
                data = (node.common.states as Record<string, string>)[data] === 'true';
            } else if (Number.isInteger(data)) {
                // type is boolean, but number given
                data = data === 1;
            }
        }

        return data;
    }
}
