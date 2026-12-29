/**
 * The web component `<iob-nuki-lock>`: a card for a Smart Lock or an Opener.
 *
 * The actions are written to the state `_ACTION` of the device, so the access rights of ioBroker are respected.
 */
import { defineWebComponent, IobWebComponent } from '@iobroker/web-components/element';
import {
    formatDate,
    getActions,
    getBattery,
    getDoor,
    getKind,
    getStateView,
    type CardAction,
    type DeviceValues,
    type Icon,
} from './model';
import { STYLES } from './styles';

/** Texts of `i18n/*.json`, added by the build */
declare const NUKI_TEXTS: Record<string, Record<string, string>>;

const TAG = 'iob-nuki-lock';

/** Time in ms after which an unanswered question is closed. The same time is in the CSS */
const CONFIRM_TIMEOUT = 15_000;
/** Time in ms to wait for a new state after an action. Bridge and device need some seconds */
const ACTION_TIMEOUT = 30_000;
/** Time in ms to show a message */
const MESSAGE_TIMEOUT = 8_000;

const ICONS: Record<Icon, string> = {
    lock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
    unlock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7.5a4 4 0 0 1 7.6-1.7"/>',
    door: '<path d="M4 21h16M6.5 21V4.5A1.5 1.5 0 0 1 8 3h8a1.5 1.5 0 0 1 1.5 1.5V21"/><path d="M14 12v1.5"/>',
    lockngo:
        '<rect x="3" y="11" width="11" height="9" rx="2.2"/><path d="M5.5 11V8a3 3 0 0 1 6 0v3M17 8.5l3.5 3.5-3.5 3.5"/>',
    ring: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4"/>',
    continuous: '<path d="M7.5 8.5a4 4 0 1 0 0 7c2.5-1 6.5-6 9-7a4 4 0 1 1 0 7c-2.5-1-6.5-6-9-7z"/>',
};

const TEMPLATE = `
<div class="card">
    <button class="dial" type="button">
        <svg viewBox="0 0 200 200" aria-hidden="true">
            <circle class="glow" cx="100" cy="100" r="84"/>
            <circle class="track" cx="100" cy="100" r="92"/>
            <g class="spin"><circle class="ring" cx="100" cy="100" r="92" pathLength="100"/></g>
            <circle class="disc" cx="100" cy="100" r="74"/>
            <circle class="ticks" cx="100" cy="100" r="67" pathLength="240"/>
            <g class="padlock">
                <path class="shackle" d="M82 94V78a18 18 0 0 1 36 0v16"/>
                <rect class="body" x="70" y="92" width="60" height="46" rx="10"/>
                <path class="keyhole" d="M100 109v12"/>
            </g>
            <text class="sign" x="100" y="126" text-anchor="middle"></text>
            <g class="bell">
                <path class="body" d="M72 122V94a28 28 0 0 1 56 0v28l8 10H64z"/>
                <path class="clapper" d="M91 141a9 9 0 0 0 18 0z"/>
            </g>
        </svg>
    </button>
    <div class="info">
        <div class="name"></div>
        <div class="state" role="status"></div>
        <div class="chips">
            <span class="chip door"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21h18M6 21V3h12v18"/><path class="leaf" d="M6 3h12v18H6z"/></svg><span></span></span>
            <span class="chip battery"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="7" width="17" height="10" rx="2.5"/><path d="M22 10.5v3"/><rect class="level" x="4" y="9" width="13" height="6" rx="1"/></svg><span></span></span>
        </div>
        <div class="last"></div>
    </div>
    <div class="actions"></div>
    <div class="confirm" role="alertdialog" aria-labelledby="question" hidden>
        <div class="question" id="question"></div>
        <div class="answers">
            <button class="cancel" type="button"></button>
            <button class="yes" type="button"></button>
        </div>
        <div class="countdown"></div>
    </div>
</div>
<div class="hint"></div>`;

interface Settings {
    /** ID of the channel of the device */
    device?: string;
    /** Shown instead of the name of the device */
    title?: string;
    readOnly?: boolean;
    showLastOpening?: boolean;
    [name: string]: string | number | boolean | undefined;
}

class NukiLock extends IobWebComponent<Settings> {
    readonly #root: ShadowRoot;

    /** The action that waits for the answer of the user */
    #question: CardAction | null = null;
    #questionTimer: ReturnType<typeof setTimeout> | undefined;

    /** The state and the mode when an action was sent, until one of them changes */
    #pending: string | null = null;
    #pendingTimer: ReturnType<typeof setTimeout> | undefined;

    #message = '';
    #messageTimer: ReturnType<typeof setTimeout> | undefined;

    #device = '';
    #shownActions = '';

    constructor() {
        super();
        this.#root = this.attachShadow({ mode: 'open' });
        this.#root.innerHTML = `<style>${STYLES}</style>${TEMPLATE}`;
        this.#get('.dial').addEventListener('click', () => this.#onDial());
        this.#get('.card').addEventListener('click', () => this.#onCard());
        this.#get('.cancel').addEventListener('click', () => this.#ask(null));
        this.#get('.yes').addEventListener('click', () => this.#onConfirmed());
        this.#get('.confirm').addEventListener('keydown', e => {
            if (e.key === 'Escape' && this.#question) {
                // do not close the dialog of the host
                e.preventDefault();
                e.stopPropagation();
                this.#ask(null);
            }
        });
    }

    disconnectedCallback(): void {
        super.disconnectedCallback();
        this.#reset();
    }

    protected getStateIds({ device, showLastOpening }: Settings): (string | undefined)[] {
        if (!device) {
            return [];
        }
        const [adapter, instance] = device.split('.');
        const states = [
            'name',
            'state.lockState',
            'state.mode',
            'state.doorState',
            'state.batteryCritical',
            'state.batteryChargeState',
            'state.batteryCharge',
        ];
        if (showLastOpening !== false) {
            states.push('lastOpening.name', 'lastOpening.date');
        }
        return [`system.adapter.${adapter}.${instance}.alive`, ...states.map(state => `${device}.${state}`)];
    }

    protected render(): void {
        const device = this.settings.device || '';
        if (device !== this.#device) {
            // never answer a question for another door
            this.#device = device;
            this.#reset();
        }
        // sample data, as long as the user has not selected a device in the editor
        const isSample = !device && this.editMode;
        const card = this.#get('.card');
        const hint = this.#get('.hint');
        card.hidden = !device && !isSample;
        hint.hidden = !card.hidden;
        hint.textContent = card.hidden ? this.#t('Select a device in the settings') : '';
        if (card.hidden) {
            return;
        }

        const kind = getKind(device);
        const values = isSample ? { lockState: 1, doorState: 2, batteryChargeState: 80 } : this.#getValues();
        const isOffline = !isSample && this.#getValue(`system.adapter.${this.#namespace}.alive`) === false;

        if (this.#pending !== null && this.#pending !== this.#getFingerprint()) {
            this.#setPending(null);
        }

        const view = getStateView(kind, values);
        const isBusy = this.#pending !== null || view.ring === 'moving';
        const name = this.#getName();

        card.lang = this.systemLang; // for the hyphens
        card.dataset.kind = kind;
        card.dataset.tone = isOffline ? 'inactive' : view.tone;
        card.dataset.ring = isOffline ? 'unknown' : isBusy ? 'moving' : view.ring;
        card.dataset.readonly = String(!!this.settings.readOnly);
        this.#root.querySelector('.sign')!.textContent = !isOffline && view.tone !== 'inactive' ? '!' : '?';
        this.#get('.name').textContent = name;
        this.#get('.state').textContent = this.#message || this.#t(isOffline ? 'Offline' : view.text);

        this.#renderChips(values);
        this.#renderLastOpening();

        const actions = this.settings.readOnly ? [] : getActions(kind, values);
        this.#renderActions(actions, isBusy || isOffline);

        const dial = this.#get<HTMLButtonElement>('.dial');
        dial.disabled = !actions.length || isBusy || isOffline;
        const dialTitle = actions.length ? this.#t(actions[0].title || actions[0].label) : '';
        dial.title = dialTitle;
        dial.setAttribute('aria-label', dialTitle ? `${name}: ${dialTitle}` : name);

        if (this.#question && (isOffline || this.settings.readOnly || this.editMode)) {
            this.#ask(null);
        }
    }

    /** Namespace of the instance, e.g. `nuki-extended.0` */
    get #namespace(): string {
        return this.#device.split('.').slice(0, 2).join('.');
    }

    #get<T extends HTMLElement = HTMLElement>(selector: string): T {
        return this.#root.querySelector<T>(selector)!;
    }

    #t(key: string, arg?: string): string {
        const text = NUKI_TEXTS[this.systemLang]?.[key] || NUKI_TEXTS.en[key] || key;
        // a function, as the name may contain replacement patterns like $&
        return arg === undefined ? text : text.replace('%s', () => arg);
    }

    #getValue(id: string): ioBroker.StateValue | undefined {
        return this.states[id]?.val;
    }

    #getName(): string {
        return (
            this.settings.title ||
            (this.#device
                ? String(this.#getValue(`${this.#device}.name`) || this.#device.split('.').pop())
                : this.#t('Front door'))
        );
    }

    #getValues(): DeviceValues {
        const get = (state: string): ioBroker.StateValue | undefined =>
            this.#getValue(`${this.#device}.state.${state}`);
        return {
            lockState: get('lockState'),
            mode: get('mode'),
            doorState: get('doorState'),
            batteryCritical: get('batteryCritical'),
            batteryChargeState: get('batteryChargeState'),
            batteryCharge: get('batteryCharge'),
        };
    }

    /** Changes as soon as the device has reacted to an action */
    #getFingerprint(): string {
        const { lockState, mode } = this.#getValues();
        return `${String(lockState)}/${String(mode)}`;
    }

    #renderChips(values: DeviceValues): void {
        const door = getDoor(values);
        const doorChip = this.#get('.chip.door');
        doorChip.hidden = !door;
        if (door) {
            doorChip.dataset.tone = door.tone;
            doorChip.dataset.open = String(door.open);
            doorChip.lastElementChild!.textContent = this.#t(door.text);
        }

        const battery = getBattery(values);
        const batteryChip = this.#get('.chip.battery');
        // a good battery without a level is no information
        batteryChip.hidden = !battery || (battery.level === null && !battery.critical);
        if (battery) {
            batteryChip.dataset.tone = battery.critical ? 'error' : 'ok';
            batteryChip.style.setProperty('--level', String((battery.level ?? 10) / 100));
            batteryChip.lastElementChild!.textContent =
                battery.level === null ? this.#t('Battery low') : `${battery.level} %`;
        }
    }

    #renderLastOpening(): void {
        const date = this.#getValue(`${this.#device}.lastOpening.date`);
        const last = this.#get('.last');
        last.hidden = this.settings.showLastOpening === false || typeof date !== 'number' || !date;
        if (!last.hidden) {
            const name = this.#getValue(`${this.#device}.lastOpening.name`);
            const time = formatDate(date as number, Date.now(), this.systemLang);
            last.textContent = `${this.#t('Last opening')}: ${name ? `${String(name)}, ` : ''}${time}`;
        }
    }

    #renderActions(actions: CardAction[], disabled: boolean): void {
        const container = this.#get('.actions');
        // keep the buttons, as long as they are the same: a new one would lose the focus
        const key = JSON.stringify([actions, this.systemLang]);
        if (key !== this.#shownActions) {
            this.#shownActions = key;
            container.replaceChildren(
                ...actions.map((action, i) => {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = i ? 'action' : 'action primary';
                    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[action.icon]}</svg><span></span>`;
                    button.lastElementChild!.textContent = this.#t(action.label);
                    button.title = this.#t(action.title || action.label);
                    if (action.pressed !== undefined) {
                        button.classList.toggle('pressed', action.pressed);
                        // the title already says what happens, so no aria-pressed
                        button.setAttribute('aria-label', button.title);
                    }
                    button.addEventListener('click', () => this.#start(action));
                    return button;
                }),
            );
        }
        for (const button of container.querySelectorAll('button')) {
            button.disabled = disabled;
        }
    }

    /** If the card is so small that it has no buttons. Only the CSS knows the size */
    get #isCompact(): boolean {
        return getComputedStyle(this.#get('.card')).getPropertyValue('--compact').trim() === '1';
    }

    #onDial(): void {
        const action = getActions(getKind(this.#device), this.#getValues())[0];
        if (!this.#isCompact && action) {
            this.#start(action);
        }
    }

    /** A click on the small card shows the big one in a dialog */
    #onCard(): void {
        if (this.editMode || !this.#device || !this.#isCompact) {
            return;
        }
        const element = document.createElement(TAG) as NukiLock;
        element.socket = this.socket;
        element.settings = { ...this.settings };
        element.theme = this.theme;
        element.style.cssText = 'display: block; width: 100%; height: 360px';
        void this.openDialog({ title: this.#getName(), element, width: 360 });
    }

    #start(action: CardAction): void {
        if (this.editMode) {
            return;
        }
        if (action.confirmation) {
            this.#ask(action);
        } else {
            void this.#execute(action);
        }
    }

    #ask(action: CardAction | null): void {
        const wasOpen = !!this.#question;
        this.#question = action;
        clearTimeout(this.#questionTimer);
        const confirm = this.#get('.confirm');
        confirm.hidden = !action;
        // nobody may click on the covered buttons, also not with the keyboard
        for (const selector of ['.dial', '.info', '.actions']) {
            this.#get(selector).inert = !!action;
        }
        if (action) {
            this.#get('.question').textContent = this.#t(action.confirmation!, this.#getName());
            this.#get('.cancel').textContent = this.#t('Cancel');
            this.#get('.yes').textContent = this.#t(action.title || action.label);
            this.#get('.cancel').focus({ preventScroll: true });
            this.#questionTimer = setTimeout(() => this.#ask(null), CONFIRM_TIMEOUT);
        } else if (wasOpen) {
            this.#get('.dial').focus({ preventScroll: true });
        }
    }

    #onConfirmed(): void {
        const action = this.#question;
        this.#ask(null);
        if (action) {
            void this.#execute(action);
        }
    }

    async #execute(action: CardAction): Promise<void> {
        const device = this.#device;
        if (!this.socket || this.#pending !== null) {
            return;
        }
        this.#showMessage('');
        this.#setPending(this.#getFingerprint());
        this.render();
        try {
            await this.setState(`${device}._ACTION`, action.id);
        } catch (e) {
            // e.g. the user has no permission
            console.warn(`<${TAG}>: cannot execute the action: ${String(e)}`);
            if (device === this.#device) {
                this.#setPending(null);
                this.#showMessage(this.#t('The action failed. See the log for details.'));
            }
        }
    }

    #setPending(fingerprint: string | null): void {
        this.#pending = fingerprint;
        clearTimeout(this.#pendingTimer);
        if (fingerprint !== null) {
            this.#pendingTimer = setTimeout(() => {
                this.#pending = null;
                this.#showMessage(this.#t('The device has not reported a change'));
            }, ACTION_TIMEOUT);
        }
    }

    #showMessage(message: string): void {
        this.#message = message;
        clearTimeout(this.#messageTimer);
        if (message) {
            this.#messageTimer = setTimeout(() => this.#showMessage(''), MESSAGE_TIMEOUT);
        }
        if (this.isConnected) {
            this.render();
        }
    }

    #reset(): void {
        this.#ask(null);
        this.#setPending(null);
        this.#message = '';
        clearTimeout(this.#messageTimer);
    }
}

defineWebComponent(TAG, NukiLock);
