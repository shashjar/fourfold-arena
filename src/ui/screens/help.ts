// How to play: one page. A controls diagram drawn from the live key bindings,
// the three resources, the guard / Turn / heavy triangle and the reactions.

import { bindingLabel, type Action } from '../../core/input';
import { keyCap } from '../ctx';
import { button, h, markup } from '../dom';
import { ELEMENT_COLOR } from '../emblem';
import type { ScreenView, UiHost } from '../host';
import { abilityIcon, uiIcon } from '../icons';

/** Short action names for the diagram. */
const SHORT: Record<Action, string> = {
  forward: 'Move', back: 'Move', left: 'Move', right: 'Move',
  jump: 'Jump', crouch: 'Crouch', sprint: 'Sprint',
  primary: 'Strike', guard: 'Guard', secondary: 'Signature', ability1: 'Tech 1', ability2: 'Tech 2',
  mobility: 'Mobility', ultimate: 'Ultimate',
  interact: 'Interact', emote: 'Emotes', ping: 'Ping', scoreboard: 'Scores',
  chat: 'Chat', menu: 'Menu', swapFighter: 'Fighter', photo: 'Photo',
};
const COMBAT: Action[] = ['primary', 'guard', 'secondary', 'ability1', 'ability2', 'mobility', 'ultimate'];
const MOVE: Action[] = ['forward', 'back', 'left', 'right', 'jump', 'crouch', 'sprint'];

/** Physical keys drawn in the diagram: [code, column, row, width] on a grid of key units. */
const KEYS: [string, number, number, number][] = [
  ['Escape', 0, 0, 1.25],
  ['Tab', 0, 1.25, 1.5], ['KeyQ', 1.5, 1.25, 1], ['KeyW', 2.5, 1.25, 1], ['KeyE', 3.5, 1.25, 1], ['KeyR', 4.5, 1.25, 1],
  ['KeyA', 1.75, 2.25, 1], ['KeyS', 2.75, 2.25, 1], ['KeyD', 3.75, 2.25, 1], ['KeyF', 4.75, 2.25, 1], ['KeyG', 5.75, 2.25, 1], ['KeyH', 6.75, 2.25, 1],
  ['ShiftLeft', 0, 3.25, 2.25], ['KeyC', 4.25, 3.25, 1], ['KeyB', 6.25, 3.25, 1],
  ['ControlLeft', 0, 4.25, 1.5], ['Space', 2.75, 4.25, 4],
  ['Enter', 8, 2.25, 1.75],
];

const REACTIONS: [string, keyof typeof ELEMENT_COLOR, string, string, string][] = [
  ['Heat', 'fire', 'Soaked or water', 'Scald', 'Both cancel into steam that blocks sight.'],
  ['Heat', 'fire', 'Frozen or ice', 'Thaw', 'Ice takes triple damage; the freeze ends.'],
  ['Heat', 'fire', 'Wood and grass', 'Wildfire', 'Leaves a burning patch.'],
  ['Wet', 'water', 'Stone constructs', 'Slump', 'The construct takes double for 6 s.'],
  ['Cold', 'ice', 'Soaked or water', 'Flash-freeze', 'Frozen for 1.2 s; water becomes an ice sheet.'],
  ['Impact', 'earth', 'Frozen or ice', 'Shatter', 'Half again the damage and a burst of shards.'],
  ['Gust', 'air', 'Fire', 'Flashfire', 'A tongue of flame runs along the gust.'],
  ['Gust', 'air', 'Soaked', 'Windchill', 'The target is Chilled.'],
  ['Gust', 'air', 'Steam, dust, fog', 'Clear', 'Blows the cloud away.'],
  ['Shock', 'lightning', 'Soaked or water', 'Arc', 'More damage, longer Shock, jumps to wet neighbours.'],
];

export class HelpScreen implements ScreenView {
  readonly el: HTMLElement;
  private diagram: HTMLElement;
  private sig = '';

  constructor(private host: UiHost) {
    this.diagram = h('div', 'ff-help__diagram');
    const back = button('ff-btn ff-btn--quiet', [markup('span', 'ff-i', uiIcon('back')), 'Back'], () => host.back());

    const resources = h('div', 'ff-help__res',
      this.resource('Health', 'is-hp', '175 to 250 by fighter. Returns after six seconds out of trouble. Knockback grows as it drops.'),
      this.resource('Breath', 'is-breath', 'Strikes sip it; heavies, Turns and guarding drink it. Empty is winded: weak strikes and a guard that breaks.'),
      this.resource('Ultimate', 'is-ult', 'Fills as you deal and take damage, about once a minute in a real fight.'));

    const tri = markup('div', 'ff-tri',
      `<svg viewBox="0 0 340 235" aria-hidden="true">
        <defs><marker id="ff-tri-a" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#f3d49a"/></marker></defs>
        <g fill="none" stroke="#cf9a52" stroke-width="2.4" stroke-linecap="round">
          <path d="M146.2 52.2 73.8 125.8" marker-end="url(#ff-tri-a)"/>
          <path d="M86 150h168" marker-end="url(#ff-tri-a)"/>
          <path d="M266.2 125.8 193.8 52.2" marker-end="url(#ff-tri-a)"/>
        </g>
      </svg>`);
    const node = (cls: string, icon: string, name: string, how: HTMLElement): HTMLElement =>
      h('div', `ff-tri__node ${cls}`, markup('span', 'ff-tri__ico', icon), h('div', 'ff-tri__label', h('b', null, name), how));
    const edge = (cls: string, text: string): HTMLElement => h('span', `ff-tri__edge ${cls}`, text);
    this.triHow = [h('small'), h('small'), h('small')];
    tri.append(
      node('is-top', abilityIcon('fist'), 'Strike', this.triHow[0]),
      node('is-left', abilityIcon('shield'), 'Guard', this.triHow[1]),
      node('is-right', abilityIcon('slab'), 'Heavy', this.triHow[2]),
      edge('is-a', 'is stopped by'), edge('is-b', 'is broken by'), edge('is-c', 'is outpaced by'));
    this.turnKey = h('span', 'ff-help__turnkey');
    const turn = h('p', 'ff-help__turn', h('b', null, 'Turn'), ' — tap ', this.turnKey, ' just as something lands: a shot flies back at its owner, a blow is clashed. It costs Breath; a good one pays it back.');

    const table = h('div', 'ff-react');
    for (const [verb, el, meets, name, text] of REACTIONS) {
      const chip = h('span', 'ff-react__verb', verb);
      chip.style.setProperty('--c', ELEMENT_COLOR[el]);
      table.append(h('div', 'ff-react__row', chip, h('span', 'ff-react__meets', meets), h('span', 'ff-react__out', h('b', null, name), h('span', null, text))));
    }

    this.el = h('div', 'ff-screen ff-help',
      h('div', 'ff-page',
        h('div', 'ff-page__head', back, h('div', 'ff-page__title', h('h1', 'ff-display', 'How to play'), h('p', null, 'Knock people about with the elements. Knockback grows as health falls; falls and hazards finish the job.'))),
        h('div', 'ff-help__body',
          h('section', 'ff-panel ff-help__card ff-help__card--controls', h('h3', 'ff-eyebrow', 'Controls'), this.diagram),
          h('div', 'ff-help__mid',
            h('section', 'ff-panel ff-help__card ff-help__card--res', h('h3', 'ff-eyebrow', 'Three things to watch'), resources),
            h('section', 'ff-panel ff-help__card ff-help__card--tri', h('h3', 'ff-eyebrow', 'Strike, guard, heavy'), tri, turn)),
          h('section', 'ff-panel ff-help__card ff-help__card--react',
            h('h3', 'ff-eyebrow', 'Reactions'),
            h('p', 'ff-help__lead', 'Every hit carries a verb. Verbs react with statuses and with the island itself.'),
            table))));
  }

  private triHow: HTMLElement[];
  private turnKey: HTMLElement;

  private resource(name: string, cls: string, text: string): HTMLElement {
    const art = cls === 'is-ult'
      ? markup('span', 'ff-help__ring', '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="none" stroke="rgba(246,236,216,.16)" stroke-width="5"/><circle cx="20" cy="20" r="16" fill="none" stroke="#f3d49a" stroke-width="5" stroke-linecap="round" stroke-dasharray="72 101" transform="rotate(-90 20 20)"/></svg>')
      : h('span', `ff-help__bar ${cls}`, h('i'));
    return h('div', 'ff-help__resrow', art, h('div', null, h('b', null, name), h('p', null, text)));
  }

  enter(): void {
    const input = this.host.ctx.input;
    const sig = JSON.stringify(input.bindings);
    if (sig === this.sig) return;
    this.sig = sig;

    // Which action sits on each physical key.
    const byCode = new Map<string, Action>();
    for (const a of Object.keys(input.bindings) as Action[]) for (const code of input.bindings[a]) if (!byCode.has(code)) byCode.set(code, a);
    const cls = (a: Action | undefined): string => (!a ? ' is-idle' : COMBAT.includes(a) ? ' is-combat' : MOVE.includes(a) ? ' is-move' : '');

    const UX = 7, UY = 5.2;
    const board = h('div', 'ff-kbd');
    const drawn = new Set<string>();
    for (const [code, x, y, w] of KEYS) {
      const a = byCode.get(code);
      drawn.add(code);
      const key = h('div', `ff-kbd__key${cls(a)}`, h('b', null, bindingLabel(code)), h('span', null, a ? SHORT[a] : ''));
      key.style.left = `calc(var(--u) * ${(x * UX).toFixed(2)})`;
      key.style.top = `calc(var(--u) * ${(y * UY).toFixed(2)})`;
      key.style.width = `calc(var(--u) * ${(w * UX - 0.6).toFixed(2)})`;
      board.append(key);
    }

    const mouseLabel = (code: string, fallback: string): string => {
      const a = byCode.get(code);
      drawn.add(code);
      return a ? SHORT[a] : fallback;
    };
    const lmb = byCode.get('Mouse0'), rmb = byCode.get('Mouse2');
    const mouse = h('div', 'ff-mouse',
      markup('div', 'ff-mouse__art',
        `<svg viewBox="0 0 80 120" aria-hidden="true"><rect x="4" y="4" width="72" height="112" rx="36" fill="rgba(7,15,23,.55)" stroke="#cf9a52" stroke-width="2.5"/>` +
        `<path d="M40 4C20 4 4 20 4 40v8h36z" fill="${lmb ? 'rgba(243,212,154,.9)' : 'none'}"/><path d="M40 4c20 0 36 16 36 36v8H40z" fill="${rmb ? 'rgba(99,199,174,.85)' : 'none'}"/>` +
        `<path d="M40 4v44M4 48h72" stroke="#0c1620" stroke-width="2.5"/><rect x="34" y="16" width="12" height="22" rx="6" fill="#0c1620" stroke="#f6ecd8" stroke-width="2"/></svg>`),
      h('div', 'ff-mouse__l', h('b', null, mouseLabel('Mouse0', 'Unbound')), h('small', null, lmb === 'primary' ? 'Tap: light chain' : ''), h('small', null, lmb === 'primary' ? 'Hold: charged Heavy' : '')),
      h('div', 'ff-mouse__r', h('b', null, mouseLabel('Mouse2', 'Unbound')), h('small', null, rmb === 'guard' ? 'Hold: block the front' : ''), h('small', null, rmb === 'guard' ? 'Tap: Turn' : '')),
      h('div', 'ff-mouse__m', h('b', null, mouseLabel('Mouse1', 'Unbound')), h('small', null, 'Middle button')),
      h('div', 'ff-mouse__look', 'Move the mouse to look and aim'));

    // Anything bound to a key the diagram does not draw.
    const extra = h('div', 'ff-help__extra');
    for (const [code, a] of byCode) {
      if (drawn.has(code) || code.startsWith('Arrow')) continue;
      extra.append(h('span', null, keyCap(bindingLabel(code)), SHORT[a]));
    }
    extra.append(
      h('em', null, 'Crouch at a run to slide.'),
      h('em', null, 'Hold a strafe key as a Heavy leaves your hands to bend the shot.'));
    this.diagram.replaceChildren(h('div', 'ff-help__inputs', board, mouse), extra);

    const strike = input.label('primary'), guard = input.label('guard');
    this.triHow[0].replaceChildren('Tap ', keyCap(strike));
    this.triHow[1].replaceChildren('Hold ', keyCap(guard));
    this.triHow[2].replaceChildren('Hold ', keyCap(strike));
    this.turnKey.replaceChildren(keyCap(guard));
  }
}
