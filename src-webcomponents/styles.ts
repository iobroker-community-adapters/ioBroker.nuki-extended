/** Styles of the card. The colors and the font come from the host */
export const STYLES = `
:host { display: block; width: 100%; height: 100%; container-type: size; font-family: inherit; }
[hidden] { display: none !important; }
* { box-sizing: border-box; }

.card {
    --compact: 0;
    --tone: var(--iob-text-secondary);
    --dial: min(48cqh, 62cqw, 240px);
    position: relative;
    display: grid;
    grid-template: 'dial' auto 'info' auto 'actions' auto / minmax(0, 1fr);
    align-content: center;
    justify-items: center;
    gap: clamp(8px, 4cqh, 18px);
    width: 100%;
    height: 100%;
    padding: 12px;
    color: inherit;
    overflow: hidden;
}

[data-tone='ok'] { --tone: var(--iob-success); }
[data-tone='info'] { --tone: var(--iob-info); }
[data-tone='warning'] { --tone: var(--iob-warning); }
[data-tone='error'] { --tone: var(--iob-error); }
[data-tone='inactive'] { --tone: var(--iob-text-secondary); }

button { font: inherit; color: inherit; border: 0; background: none; cursor: pointer; -webkit-tap-highlight-color: transparent; }
button:disabled { cursor: default; }
button:focus-visible { outline: 2px solid var(--iob-primary); outline-offset: 2px; }

/* DIAL */
.dial { grid-area: dial; width: var(--dial); height: var(--dial); padding: 0; border-radius: 50%; transition: transform .15s; }
/* a click on it is a click on the card, which opens the dialog if the card is small */
.dial:disabled { pointer-events: none; }
.dial:not(:disabled):active { transform: scale(.97); }
.dial svg { display: block; width: 100%; height: 100%; overflow: visible; }
.dial circle, .dial path, .dial rect, .dial g { transition: transform .8s cubic-bezier(.3, 1.3, .5, 1), stroke .4s, fill .4s, stroke-dasharray .8s; }
.glow { fill: var(--tone); opacity: .14; }
.track, .ring, .ticks { fill: none; }
.track { stroke: var(--iob-divider); stroke-width: 6; }
.ring { stroke: var(--tone); stroke-width: 8; stroke-linecap: round; stroke-dasharray: 60 40; transform: rotate(-90deg); transform-origin: 100px 100px; }
.disc { fill: color-mix(in srgb, var(--iob-paper), var(--iob-text) 5%); stroke: var(--iob-divider); stroke-width: 1; }
.dial:not(:disabled):hover .disc { fill: color-mix(in srgb, var(--iob-paper), var(--tone) 14%); }
/* the knurled edge turns like the knob of the lock */
.ticks { stroke: var(--iob-text-secondary); stroke-width: 5; stroke-dasharray: 1 3; opacity: .45; transform-origin: 100px 100px; }
.spin { transform-origin: 100px 100px; }

.body, .clapper { fill: var(--tone); }
.shackle { fill: none; stroke: var(--tone); stroke-width: 9; stroke-linecap: round; transform-origin: 118px 94px; }
.keyhole { stroke: var(--iob-paper); stroke-width: 7; stroke-linecap: round; }
.bell { transform-origin: 100px 66px; }
.clapper { opacity: .7; }
[data-kind='lock'] .bell, [data-kind='opener'] .padlock, [data-ring='unknown'] .padlock, [data-ring='unknown'] .bell { display: none; }
.sign { display: none; font-size: 76px; font-weight: 700; fill: var(--tone); }
[data-ring='unknown'] .sign { display: inline; }

[data-ring='closed'] .ring { stroke-dasharray: 100 0; }
[data-ring='ajar'] .ring { stroke-dasharray: 72 28; }
[data-ring='open'] .ring { stroke-dasharray: 45 55; }
[data-ring='unknown'] .ring { stroke-dasharray: 2 5; stroke-width: 6; }
[data-ring='moving'] .ring { stroke-dasharray: 22 78; }
[data-ring='ajar'] .ticks { transform: rotate(-120deg); }
[data-ring='open'] .ticks { transform: rotate(-200deg); }
[data-ring='ajar'] .shackle, [data-ring='open'] .shackle { transform: translateY(-8px) rotate(24deg); }
[data-ring='moving'] .spin { animation: spin 1.2s linear infinite; }
[data-ring='moving'] .ticks { animation: spin 5s linear infinite reverse; }
[data-kind='opener'][data-ring='ajar'] .bell { animation: swing 2.4s ease-in-out infinite; }

@keyframes spin { to { transform: rotate(360deg); } }
@keyframes swing { 0%, 60%, 100% { transform: rotate(0); } 10%, 30% { transform: rotate(9deg); } 20%, 40% { transform: rotate(-9deg); } }
@keyframes shrink { to { transform: scaleX(0); } }

/* INFO */
.info { grid-area: info; display: grid; justify-items: center; gap: 4px; max-width: 100%; min-width: 0; text-align: center; }
.name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 1.15em; font-weight: 600; line-height: 1.25; }
.state { color: var(--tone); font-weight: 500; line-height: 1.3; }
.chips { display: flex; flex-wrap: wrap; justify-content: inherit; gap: 4px 12px; margin-top: 2px; }
.chip { display: inline-flex; align-items: center; gap: 5px; font-size: .85em; color: var(--iob-text-secondary); white-space: nowrap; }
.chip svg, .action svg { width: 1.45em; height: 1.45em; flex: none; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.chip[data-tone='warning'], .chip[data-tone='error'] { color: var(--tone); }
.leaf { fill: currentColor; fill-opacity: .25; transform-origin: 6px 12px; transition: transform .5s; }
[data-open='true'] .leaf { transform: perspective(40px) rotateY(-55deg); }
.level { fill: currentColor; stroke: none; transform: scaleX(var(--level)); transform-origin: 4px 12px; }
.last { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .8em; color: var(--iob-text-secondary); }

/* ACTIONS */
.actions { grid-area: actions; display: flex; gap: 8px; width: 100%; max-width: 420px; }
.actions:empty { display: none; }
.action {
    flex: 1 1 0; min-width: 0; min-height: 48px; padding: 7px 4px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
    border-radius: min(calc(var(--iob-border-radius) * 2), 14px);
    background: color-mix(in srgb, var(--iob-text) 8%, transparent);
    font-size: .8em; line-height: 1.3; transition: background .2s, opacity .2s;
}
.action span { max-width: 100%; hyphens: auto; overflow: hidden; text-overflow: ellipsis; }
.action:not(:disabled):hover { background: color-mix(in srgb, var(--iob-text) 15%, transparent); }
.action.primary, .answers .yes { background: var(--iob-primary); color: var(--iob-primary-contrast); }
.action.primary:not(:disabled):hover, .answers .yes:hover { background: color-mix(in srgb, var(--iob-primary), var(--iob-text) 15%); }
.action.pressed { background: color-mix(in srgb, var(--iob-warning) 25%, transparent); box-shadow: inset 0 0 0 1px var(--iob-warning); }
.action:disabled { opacity: .45; }

/* QUESTION */
.confirm {
    position: absolute; inset: 0; z-index: 1; padding: 16px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px;
    background: var(--iob-paper); color: var(--iob-text); border-radius: min(calc(var(--iob-border-radius) * 2), 14px);
    text-align: center; overflow: auto;
}
.question { font-size: 1.1em; font-weight: 500; line-height: 1.35; text-wrap: balance; overflow-wrap: anywhere; }
.answers { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.answers button { min-height: 44px; padding: 8px 18px; border-radius: min(calc(var(--iob-border-radius) * 2), 14px); font-weight: 500; }
.answers .cancel { background: color-mix(in srgb, var(--iob-text) 10%, transparent); }
.countdown { position: absolute; inset: auto 0 0; height: 3px; background: var(--iob-primary); transform-origin: left; animation: shrink 15s linear forwards; }

.hint { display: grid; place-items: center; height: 100%; padding: 12px; text-align: center; color: var(--iob-text-secondary); }

/* WIDE: the dial on the left */
@container (min-aspect-ratio: 13/10) and (min-width: 260px) {
    .card { --dial: min(76cqh, 38cqw, 220px); grid-template: 'dial info' auto 'dial actions' auto / auto minmax(0, 1fr); column-gap: 18px; row-gap: clamp(6px, 5cqh, 16px); align-content: center; }
    .dial { align-self: center; }
    .info { justify-self: start; justify-items: start; text-align: left; align-self: end; }
    .actions { align-self: start; }
}
/* LOW: icons only */
@container (max-height: 170px) and (min-width: 260px) {
    .last { display: none; }
    .action { min-height: 40px; }
    .action span { display: none; }
    .action svg { width: 1.9em; height: 1.9em; }
    .confirm { gap: 8px; padding: 8px; }
}
/* COMPACT: a click opens the big card in a dialog */
@container (max-width: 199.9px) {
    .card { --compact: 1; --dial: min(56cqh, 70cqw); gap: 6px; padding: 6px; cursor: pointer; }
    .actions, .last, .chips { display: none; }
    .name { font-size: 1em; }
    .state { font-size: .85em; }
}
@container (max-height: 109.9px) {
    .card { --compact: 1; --dial: min(80cqh, 34cqw); grid-template: 'dial info' minmax(0, 1fr) / auto minmax(0, 1fr); align-items: center; column-gap: 12px; padding: 6px 10px; cursor: pointer; }
    .info { align-self: center; justify-self: start; justify-items: start; gap: 0; text-align: left; }
    .actions, .last, .chips { display: none; }
}
@container (min-width: 200px) and (max-width: 259.9px) and (max-height: 230px) {
    .card { --compact: 1; --dial: min(52cqh, 50cqw); gap: 6px; padding: 8px; cursor: pointer; }
    .actions, .last { display: none; }
}

@media (prefers-reduced-motion: reduce) {
    .dial *, .leaf { transition: none !important; }
    .ticks, .bell { animation: none !important; }
    [data-ring='moving'] .spin { animation-duration: 3s; }
}
`;
