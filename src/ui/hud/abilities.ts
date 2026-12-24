// Bottom-centre ability bar: strike/heavy and guard (small), the four cooldown
// abilities, and the ultimate with its ring meter and "ready" call-out.

import type { FighterDef, IconId, Slot } from '../../sim/types';
import type { HudSlot, HudState } from '../api';
import { keyCap, slotKey, type UiCtx } from '../ctx';
import { clamp01, h, markup, play, toggle } from '../dom';
import { ELEMENT_COLOR } from '../emblem';
import { abilityIcon, statusIcon, uiIcon } from '../icons';

const RING_C = 2 * Math.PI * 46;
const READY: HudSlot = { cooldown: 0, cooldownTotal: 0, charges: 1, active: false };

class Tile {
  readonly el: HTMLElement;
  private icon: HTMLElement;
  private sweep: HTMLElement;
  private cd: HTMLElement;
  private keyBox: HTMLElement;
  private pips: HTMLElement;
  private ringP: SVGCircleElement | null = null;
  private pct: HTMLElement | null = null;

  private iconId: IconId | '' = '';
  private maxCharges = 1;
  private p = -1;
  private cdText = '';
  private charges = -1;
  private flags = -1;
  private keyLabel = '';
  private ultShown = -1;
  private wasCooling = false;

  constructor(readonly slot: Slot, readonly alt: Slot | null, kind: 'basic' | 'normal' | 'ult') {
    this.icon = h('div', 'ff-ab__icon');
    this.sweep = h('div', 'ff-ab__sweep');
    this.cd = h('div', 'ff-ab__cd');
    this.keyBox = h('div', 'ff-ab__key');
    this.pips = h('div', 'ff-ab__pips');
    const badge = h('div', 'ff-ab__badge', markup('span', 'b-lock', statusIcon('Hushed')), markup('span', 'b-breath', uiIcon('breath')));
    this.el = h('div', `ff-ab${kind === 'basic' ? ' ff-ab--basic' : kind === 'ult' ? ' ff-ab--ult' : ''}`);
    this.el.dataset.slot = slot;
    if (kind === 'ult') {
      const ring = markup('div', 'ff-ab__ringbox', `<svg class="ff-ab__ring" viewBox="0 0 100 100"><circle class="t" cx="50" cy="50" r="46"/><circle class="p" cx="50" cy="50" r="46" stroke-dasharray="0 ${RING_C.toFixed(1)}"/></svg>`);
      this.ringP = ring.querySelector('.p');
      this.pct = h('div', 'ff-ab__pct', '0%');
      this.el.append(ring, this.icon, this.pct, badge, this.keyBox);
    } else {
      this.el.append(this.icon, this.sweep, this.cd, this.pips, badge, this.keyBox);
    }
  }

  setIcon(id: IconId, maxCharges: number): void {
    if (id !== this.iconId) {
      this.iconId = id;
      this.icon.innerHTML = abilityIcon(id);
    }
    if (maxCharges !== this.maxCharges || this.charges < 0) {
      this.maxCharges = maxCharges;
      this.pips.replaceChildren();
      if (maxCharges > 1) for (let i = 0; i < maxCharges; i++) this.pips.append(h('i'));
      this.charges = -1;
    }
  }

  setKey(label: string): void {
    if (label === this.keyLabel) return;
    this.keyLabel = label;
    this.keyBox.replaceChildren(keyCap(label));
  }

  set(s: HudSlot, breathless: boolean): void {
    const cooling = s.cooldown > 0.001;
    const p = cooling && s.cooldownTotal > 0 ? Math.round(clamp01(s.cooldown / s.cooldownTotal) * 120) / 120 : cooling ? 1 : 0;
    if (p !== this.p) {
      this.p = p;
      this.sweep.style.setProperty('--p', String(p));
    }
    const text = !cooling ? '' : s.cooldown >= 0.95 ? String(Math.ceil(s.cooldown - 0.05)) : s.cooldown.toFixed(1);
    if (text !== this.cdText) {
      this.cdText = text;
      this.cd.textContent = text;
    }
    if (s.charges !== this.charges) {
      this.charges = s.charges;
      const kids = this.pips.children;
      for (let i = 0; i < kids.length; i++) kids[i].classList.toggle('is-on', i < s.charges);
    }
    const flags = (cooling ? 1 : 0) | (s.active ? 2 : 0) | (s.locked ? 4 : 0) | (breathless && !s.locked ? 8 : 0) | (cooling && s.charges > 0 ? 16 : 0);
    if (flags !== this.flags) {
      this.flags = flags;
      const c = this.el.classList;
      c.toggle('is-cd', (flags & 1) !== 0);
      c.toggle('is-active', (flags & 2) !== 0);
      c.toggle('is-locked', (flags & 4) !== 0);
      c.toggle('is-nobreath', (flags & 8) !== 0);
      c.toggle('has-charge', (flags & 16) !== 0);
    }
    if (this.wasCooling && !cooling) {
      play(this.el, [
        { transform: 'scale(1.12)', boxShadow: '0 0 0 2px #fffaf0, 0 0 18px rgba(255,250,240,.85)' },
        { transform: 'scale(1)', boxShadow: '0 0 0 1px rgba(246,236,216,.22), 0 0 0 rgba(255,250,240,0)' },
      ], 320);
    }
    this.wasCooling = cooling;
  }

  /** Ultimate meter, 0–100. Returns true on the frame it becomes full. */
  setUlt(value: number): boolean {
    const shown = Math.floor(Math.min(100, Math.max(0, value)));
    if (shown === this.ultShown) return false;
    const becameFull = shown >= 100 && this.ultShown >= 0 && this.ultShown < 100;
    this.ultShown = shown;
    this.ringP?.setAttribute('stroke-dasharray', `${((RING_C * shown) / 100).toFixed(1)} ${RING_C.toFixed(1)}`);
    if (this.pct) this.pct.textContent = `${shown}%`;
    toggle(this.el, 'is-full', shown >= 100);
    return becameFull;
  }

  resetUlt(): void { this.ultShown = -1; }

  deny(): void {
    play(this.el, [
      { transform: 'translateX(0)', boxShadow: '0 0 0 2px #ec5f47' },
      { transform: 'translateX(-5px)', boxShadow: '0 0 0 2px #ec5f47' },
      { transform: 'translateX(5px)', boxShadow: '0 0 0 2px #ec5f47' },
      { transform: 'translateX(0)', boxShadow: '0 0 0 1px rgba(246,236,216,.22)' },
    ], 200, 'linear');
  }
}

export class AbilityBar {
  readonly el: HTMLElement;
  readonly call: HTMLElement;
  private tiles: Tile[];
  private bySlot = new Map<Slot, Tile>();
  private fighterId = '';
  private def: FighterDef | null = null;
  private heavyShown = false;
  private callTimer = 0;
  private callKey: HTMLElement;

  constructor(private ctx: UiCtx) {
    this.tiles = [
      new Tile('strike', 'heavy', 'basic'),
      new Tile('guard', null, 'basic'),
      new Tile('signature', null, 'normal'),
      new Tile('tech1', null, 'normal'),
      new Tile('tech2', null, 'normal'),
      new Tile('mobility', null, 'normal'),
      new Tile('ultimate', null, 'ult'),
    ];
    this.el = h('div', 'ff-abar');
    this.tiles.forEach((t, i) => {
      if (i === 2) this.el.append(h('div', 'ff-abar__sep'));
      this.el.append(t.el);
      this.bySlot.set(t.slot, t);
      if (t.alt) this.bySlot.set(t.alt, t);
    });
    this.callKey = h('span', null);
    this.call = h('div', 'ff-ultcall', h('span', null, 'Ultimate ready'), this.callKey);
  }

  refreshKeys(): void {
    for (const t of this.tiles) t.setKey(slotKey(this.ctx, t.slot));
    this.callKey.replaceChildren(keyCap(slotKey(this.ctx, 'ultimate')));
  }

  private applyFighter(id: string): void {
    this.fighterId = id;
    const def = this.ctx.fighters.get(id) ?? null;
    this.def = def;
    if (!def) return;
    const color = ELEMENT_COLOR[def.element] ?? ELEMENT_COLOR.neutral;
    this.el.style.setProperty('--el', color);
    this.call.style.setProperty('--el', color);
    for (const t of this.tiles) {
      if (t.slot === 'guard') t.setIcon(def.guard.icon, 1);
      else t.setIcon(def.abilities[t.slot].icon, def.abilities[t.slot].charges ?? 1);
    }
    this.heavyShown = false;
    this.bySlot.get('ultimate')?.resetUlt();
    this.refreshKeys();
  }

  /** Call again after setFighters replaced the definitions. */
  invalidate(): void { this.fighterId = ''; }

  set(s: HudState): void {
    if (s.fighterId !== this.fighterId) this.applyFighter(s.fighterId);
    const def = this.def;
    if (!def) return;
    const slots = s.slots;
    for (const t of this.tiles) {
      let st = slots[t.slot] ?? READY;
      if (t.slot === 'strike') {
        const heavy = slots.heavy;
        const charging = heavy?.active === true;
        if (charging !== this.heavyShown) {
          this.heavyShown = charging;
          t.setIcon(charging ? def.abilities.heavy.icon : def.abilities.strike.icon, 1);
        }
        if (charging && heavy) st = heavy;
      }
      t.set(st, st.noBreath === true);
    }
    const ult = this.bySlot.get('ultimate');
    if (ult && ult.setUlt(s.ult)) {
      this.callTimer = 2.6;
      this.call.classList.add('is-on');
      play(ult.el, [{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], 420);
    }
  }

  deny(slot: Slot): void { this.bySlot.get(slot)?.deny(); }

  update(dt: number): void {
    if (this.callTimer > 0) {
      this.callTimer -= dt;
      if (this.callTimer <= 0) this.call.classList.remove('is-on');
    }
  }
}
