// Fighter select: cards grouped by school in five columns, and a detail panel
// with the whole kit. Used from the title screen and in a match as an overlay.

import type { FighterDef, Slot } from '../../sim/types';
import { keyCap, SLOT_LABEL, slotKey } from '../ctx';
import { button, h, markup, setText } from '../dom';
import { ELEMENT_COLOR, FAMILY_COLOR, FAMILY_LABEL, FAMILY_ORDER, familyOf, fighterEmblem, fighterTextColor, type ElementFamily } from '../emblem';
import type { ScreenView, UiHost } from '../host';
import { abilityIcon, uiIcon, type UiIconId } from '../icons';

const MOVE_ORDER: Slot[] = ['strike', 'heavy', 'guard', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'];
const DIFFICULTY = ['', 'Easy to pick up', 'Takes practice', 'Hard to master'];
const FACTION_ICON: Record<string, UiIconId> = { Concord: 'concord', 'Ashen Court': 'ashen', Wild: 'unbound' };
const FAMILY_ICON: Record<ElementFamily, UiIconId> = { water: 'water', earth: 'earth', fire: 'fire', air: 'air', unbound: 'unbound' };

interface Card { el: HTMLButtonElement; def: FighterDef; current: HTMLElement }

export class FightersScreen implements ScreenView {
  readonly el: HTMLElement;
  private grid: HTMLElement;
  private detail: HTMLElement;
  private choose: HTMLButtonElement;
  private chooseLabel: HTMLElement;
  private cards: Card[] = [];
  private shown = '';
  private builtFor: readonly FighterDef[] | null = null;
  private keySig = '';

  constructor(private host: UiHost) {
    this.grid = h('div', 'ff-fgrid');
    this.detail = h('div', 'ff-fdetail__body ff-scroll');
    this.chooseLabel = h('span', null, 'Choose');
    this.choose = button('ff-btn ff-btn--primary ff-btn--big', [markup('span', 'ff-i', uiIcon('check')), this.chooseLabel], () => this.confirm());
    const back = button('ff-btn ff-btn--quiet', [markup('span', 'ff-i', uiIcon('back')), 'Back'], () => host.back());
    this.el = h('div', 'ff-screen ff-fighters',
      h('div', 'ff-page',
        h('div', 'ff-page__head',
          back,
          h('div', 'ff-page__title', h('h1', 'ff-display', 'Choose your fighter'), h('p', null, 'Ten Callers, four schools. Counters follow the role, not the element, so pick who you like.'))),
        h('div', 'ff-fighters__body',
          this.grid,
          h('div', 'ff-panel ff-fdetail', this.detail, h('div', 'ff-fdetail__foot', this.choose)))));
  }

  /** Fighter list changed. */
  invalidate(): void { this.builtFor = null; }

  enter(): void {
    const list = this.host.playable;
    if (list !== this.builtFor) this.build(list);
    const sel = this.host.selectedFighter;
    for (const c of this.cards) c.current.hidden = c.def.id !== sel;
    const keySig = MOVE_ORDER.map((s) => slotKey(this.host.ctx, s)).join('|');
    if (keySig !== this.keySig) { this.keySig = keySig; this.shown = ''; }
    this.show(this.cards.some((c) => c.def.id === this.shown) ? this.shown : sel || (list[0]?.id ?? ''));
  }

  private build(list: readonly FighterDef[]): void {
    this.builtFor = list;
    this.cards = [];
    this.shown = '';
    const cols = new Map<ElementFamily, FighterDef[]>();
    for (const f of FAMILY_ORDER) cols.set(f, []);
    for (const def of list) cols.get(familyOf(def))?.push(def);
    const frag = document.createDocumentFragment();
    for (const fam of FAMILY_ORDER) {
      const defs = cols.get(fam) ?? [];
      if (defs.length === 0) continue;
      const col = h('div', 'ff-fcol',
        h('div', 'ff-fcol__head', markup('span', 'ff-i', uiIcon(FAMILY_ICON[fam])), h('span', null, FAMILY_LABEL[fam])));
      col.style.setProperty('--fam', FAMILY_COLOR[fam]);
      for (const def of defs) col.append(this.makeCard(def));
      frag.append(col);
    }
    this.grid.replaceChildren(frag);
  }

  private makeCard(def: FighterDef): HTMLElement {
    const pips = h('span', 'ff-pips');
    for (let i = 1; i <= 3; i++) pips.append(h('i', i <= def.difficulty ? 'is-on' : null));
    pips.title = DIFFICULTY[def.difficulty] ?? '';
    const current = h('span', 'ff-fcard__current', 'Current');
    const name = h('span', 'ff-fcard__name', def.name);
    const el = button('ff-fcard', [
      current,
      markup('span', 'ff-fcard__emblem', fighterEmblem(def)),
      name,
      h('span', 'ff-fcard__title', def.title),
      h('span', 'ff-fcard__role', def.role),
      h('span', 'ff-fcard__stats',
        pips,
        h('span', 'ff-fcard__hp', markup('span', 'ff-i', uiIcon('heart')), String(def.maxHp)),
        h('span', 'ff-fcard__faction', markup('span', 'ff-i', uiIcon(FACTION_ICON[def.faction] ?? 'unbound')), def.faction)),
    ], () => this.show(def.id));
    el.addEventListener('dblclick', () => { this.show(def.id); this.confirm(); });
    el.style.setProperty('--el', ELEMENT_COLOR[def.element] ?? ELEMENT_COLOR.neutral);
    el.setAttribute('aria-pressed', 'false');
    this.cards.push({ el, def, current });
    return el;
  }

  private show(id: string): void {
    if (id === this.shown) return;
    const card = this.cards.find((c) => c.def.id === id);
    if (!card) return;
    this.shown = id;
    for (const c of this.cards) c.el.setAttribute('aria-pressed', String(c === card));
    const def = card.def;
    setText(this.chooseLabel, id === this.host.selectedFighter ? `Keep ${def.name.split(' ')[0]}` : `Play as ${def.name.split(' ')[0]}`);

    const ctx = this.host.ctx;
    const name = h('h2', 'ff-display', def.name);
    name.style.color = fighterTextColor(def.colors);
    const pips = h('span', 'ff-pips');
    for (let i = 1; i <= 3; i++) pips.append(h('i', i <= def.difficulty ? 'is-on' : null));
    const head = h('div', 'ff-fdetail__head',
      markup('div', 'ff-fdetail__emblem', fighterEmblem(def)),
      h('div', 'ff-fdetail__id',
        name,
        h('div', 'ff-fdetail__epithet', def.title),
        h('div', 'ff-fdetail__meta',
          h('span', null, def.school),
          h('span', null, markup('span', 'ff-i', uiIcon(FACTION_ICON[def.faction] ?? 'unbound')), def.faction),
          h('span', null, def.role))),
      h('div', 'ff-fdetail__stats',
        h('div', null, h('b', null, String(def.maxHp)), h('small', null, 'Health')),
        h('div', null, pips, h('small', null, DIFFICULTY[def.difficulty] ?? ''))));

    const moves = h('div', 'ff-moves');
    for (const slot of MOVE_ORDER) {
      const a = slot === 'guard' ? def.guard : def.abilities[slot];
      const keys = h('span', 'ff-move__keys');
      if (slot === 'heavy') keys.append(h('small', null, 'Hold'));
      if (slot === 'guard') keys.append(h('small', null, 'Hold'));
      keys.append(keyCap(slotKey(ctx, slot)));
      const cd = slot !== 'guard' && def.abilities[slot].cooldown > 0 ? `${def.abilities[slot].cooldown}s` : '';
      const label = cd ? `${SLOT_LABEL[slot]} · ${cd}` : SLOT_LABEL[slot];
      // The slot label sits beside the name; in a small window, where that row runs out of
      // width, the stylesheet shows the copy that leads the description instead.
      moves.append(h('div', slot === 'ultimate' ? 'ff-move ff-move--ult' : 'ff-move',
        markup('span', 'ff-move__ico', abilityIcon(a.icon)),
        h('div', 'ff-move__body',
          h('div', 'ff-move__top', h('b', null, a.name), h('span', 'ff-move__slot', label), keys),
          h('p', null, h('span', 'ff-move__slot ff-move__slot--lead', label), a.text))));
    }

    this.detail.replaceChildren(
      head,
      h('blockquote', 'ff-fdetail__quote', `“${def.quote}”`),
      h('p', 'ff-fdetail__bio', def.bio),
      h('div', 'ff-fdetail__passive', h('span', 'ff-eyebrow', 'Passive'), h('b', null, def.passive.name), h('span', null, def.passive.text)),
      moves);
    this.detail.style.setProperty('--el', ELEMENT_COLOR[def.element] ?? ELEMENT_COLOR.neutral);
    this.detail.scrollTop = 0;
  }

  private confirm(): void {
    if (!this.shown) return;
    this.host.emit('pickFighter', { id: this.shown });
    this.host.back();
  }

  /** Arrow keys walk the card grid, starting from the focused card or the one on show. */
  private arrow(e: KeyboardEvent): boolean {
    const dir = e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : e.code === 'ArrowDown' ? 2 : e.code === 'ArrowUp' ? -2 : 0;
    if (!dir) return false;
    const active = document.activeElement;
    let i = this.cards.findIndex((c) => c.el === active);
    if (i < 0) {
      // Leave the arrows alone while another control (a button, say) has the focus.
      if (active instanceof HTMLElement && active !== document.body && this.el.contains(active)) return false;
      i = this.cards.findIndex((c) => c.def.id === this.shown);
      if (i < 0) return false;
    }
    // Cards are stored column by column; left/right jump a column, up/down move within it.
    const col = this.cards[i].el.parentElement;
    const siblings = this.cards.filter((c) => c.el.parentElement === col);
    const row = siblings.indexOf(this.cards[i]);
    let target: Card | undefined;
    if (Math.abs(dir) === 2) {
      target = siblings[row + dir / 2];
    } else {
      const cols = Array.from(this.grid.children);
      const next = cols[cols.indexOf(col as Element) + dir];
      const inNext = this.cards.filter((c) => c.el.parentElement === next);
      target = inNext[Math.min(row, inNext.length - 1)];
    }
    if (target) {
      target.el.focus();
      this.show(target.def.id);
    }
    return true;
  }

  /** Keys reach a screen only through here: the interface takes them before the page does. */
  key(e: KeyboardEvent): boolean {
    if (this.arrow(e)) return true;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      // Enter confirms the fighter on show, unless another button has the focus and should get it.
      const active = document.activeElement;
      const onCard = this.cards.some((c) => c.el === active);
      if (onCard || !(active instanceof HTMLButtonElement)) {
        this.confirm();
        return true;
      }
    }
    return false;
  }
}
