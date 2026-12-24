// Widgets anchored to points in the world: name plates and floating damage
// numbers. The game supplies screen coordinates; nodes are pooled and moved
// with transforms only.

import type { DamageNumberKind, Nameplate } from '../api';
import type { UiCtx } from '../ctx';
import { clamp01, h, reducedMotion } from '../dom';

// ---- name plates ------------------------------------------------------------

interface Plate {
  el: HTMLElement;
  tag: HTMLElement;
  name: HTMLElement;
  bar: HTMLElement;
  hpFill: HTMLElement;
  shieldFill: HTMLElement;
  strain: HTMLElement;
  // cached
  x: number; y: number; scale: number; alpha: number;
  nameText: string; color: string; tagText: string; relation: string;
  hp: number; shield: number; strainText: string;
  seen: boolean;
}

export class Nameplates {
  readonly el: HTMLElement;
  private live = new Map<number, Plate>();
  private free: Plate[] = [];

  constructor() {
    this.el = h('div', 'ff-plates');
  }

  private make(): Plate {
    const tag = h('span', 'ff-plate__tag');
    const name = h('span', 'ff-plate__name');
    const hpFill = h('i', 'h');
    const shieldFill = h('i', 's');
    const bar = h('span', 'ff-plate__bar', hpFill, shieldFill);
    const strain = h('span', 'ff-plate__strain');
    const el = h('div', 'ff-plate', h('div', 'ff-plate__in', tag, h('span', 'ff-plate__row', h('i', 'ff-plate__pip'), name), bar, strain));
    this.el.append(el);
    return { el, tag, name, bar, hpFill, shieldFill, strain, x: NaN, y: NaN, scale: NaN, alpha: NaN, nameText: '', color: '', tagText: '\u0000', relation: '', hp: NaN, shield: NaN, strainText: '\u0000', seen: false };
  }

  set(plates: Nameplate[]): void {
    for (const p of this.live.values()) p.seen = false;
    for (let i = 0; i < plates.length; i++) {
      const src = plates[i];
      let p = this.live.get(src.id);
      if (!p) {
        p = this.free.pop() ?? this.make();
        p.el.style.display = '';
        p.x = NaN; p.alpha = NaN;
        this.live.set(src.id, p);
      }
      p.seen = true;
      const x = Math.round(src.x * 2) / 2, y = Math.round(src.y * 2) / 2;
      const scale = Math.round(src.scale * 50) / 50;
      if (x !== p.x || y !== p.y || scale !== p.scale) {
        p.x = x; p.y = y; p.scale = scale;
        p.el.style.transform = `translate3d(${x}px,${y}px,0) scale(${scale})`;
      }
      const alpha = Math.round(clamp01(src.alpha) * 20) / 20;
      if (alpha !== p.alpha) { p.alpha = alpha; p.el.style.opacity = String(alpha); }
      if (src.name !== p.nameText) { p.nameText = src.name; p.name.textContent = src.name; }
      if (src.color !== p.color) { p.color = src.color; p.el.style.setProperty('--c', src.color); }
      if (src.relation !== p.relation) { p.relation = src.relation; p.el.className = `ff-plate ff-plate--${src.relation}`; }
      const tag = src.tag ?? '';
      if (tag !== p.tagText) { p.tagText = tag; p.tag.textContent = tag; p.tag.hidden = tag === ''; }
      const strainText = src.strain !== undefined ? `${Math.round(src.strain)}%` : '';
      if (strainText !== p.strainText) {
        p.strainText = strainText;
        p.strain.textContent = strainText;
        p.strain.hidden = strainText === '';
      }
      const hp = src.strain !== undefined ? -1 : Math.round(src.hp * 200) / 200;
      const shield = Math.round((src.shield ?? 0) * 200) / 200;
      if (hp !== p.hp || shield !== p.shield) {
        p.hp = hp; p.shield = shield;
        p.bar.hidden = hp < 0;
        if (hp >= 0) {
          const total = Math.max(1, hp + shield);
          p.hpFill.style.transform = `scaleX(${(hp / total).toFixed(3)})`;
          p.shieldFill.style.transform = `translateX(${((hp / total) * 100).toFixed(1)}%) scaleX(${(shield / total).toFixed(3)})`;
        }
      }
    }
    for (const [id, p] of this.live) {
      if (!p.seen) {
        p.el.style.display = 'none';
        this.live.delete(id);
        this.free.push(p);
      }
    }
  }
}

// ---- damage numbers ---------------------------------------------------------

const POOL = 32;
const LIFE: Record<DamageNumberKind, number> = { normal: 800, heavy: 1000, reaction: 1150, heal: 900, blocked: 650 };

interface Num { el: HTMLElement; span: HTMLElement; label: HTMLElement; value: Text; anim: Animation | null }

export class DamageNumbers {
  readonly el: HTMLElement;
  private pool: Num[] = [];
  private next = 0;
  private flip = 1;

  constructor(private ctx: UiCtx) {
    this.el = h('div', 'ff-dmgnums');
    for (let i = 0; i < POOL; i++) {
      const label = h('small');
      const value = document.createTextNode('');
      const span = h('span', null, label, value);
      const el = h('div', 'ff-dn', span);
      this.el.append(el);
      this.pool.push({ el, span, label, value, anim: null });
    }
  }

  spawn(x: number, y: number, amount: number, kind: DamageNumberKind, label?: string): void {
    if (!this.ctx.settings.get('showDamageNumbers')) return;
    const n = this.pool[this.next];
    this.next = (this.next + 1) % POOL;
    this.flip = -this.flip;
    const u = this.ctx.u;
    const shown = Math.round(Math.abs(amount));
    n.el.className = `ff-dn ff-dn--${kind}`;
    n.el.style.transform = `translate3d(${Math.round(x + this.flip * (0.6 + Math.random() * 1.4) * u)}px,${Math.round(y - Math.random() * u)}px,0)`;
    const text = kind === 'heal' ? `+${shown}` : kind === 'blocked' && shown === 0 ? '' : String(shown);
    n.value.data = text;
    const lbl = label ?? (kind === 'blocked' && shown === 0 ? 'Blocked' : '');
    n.label.textContent = lbl;
    n.label.hidden = lbl === '';
    n.anim?.cancel();
    const ms = LIFE[kind];
    if (reducedMotion() || typeof n.span.animate !== 'function') {
      n.anim = typeof n.span.animate === 'function'
        ? n.span.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: ms, fill: 'forwards' })
        : null;
      return;
    }
    const rise = (kind === 'heavy' || kind === 'reaction' ? 6.5 : 5) * u;
    const drift = this.flip * (1 + Math.random() * 1.5) * u;
    const big = kind === 'heavy' || kind === 'reaction' ? 1.45 : 1.25;
    const tr = (dx: number, dy: number, s: number): string => `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% - ${dy.toFixed(1)}px)) scale(${s})`;
    n.anim = n.span.animate([
      { opacity: 0, transform: tr(0, 0, 0.6), offset: 0 },
      { opacity: 1, transform: tr(drift * 0.12, rise * 0.14, big), offset: 0.12 },
      { opacity: 1, transform: tr(drift * 0.3, rise * 0.32, 1), offset: 0.28 },
      { opacity: 1, transform: tr(drift * 0.75, rise * 0.8, 1), offset: 0.72 },
      { opacity: 0, transform: tr(drift, rise, 0.92), offset: 1 },
    ], { duration: ms, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'forwards' });
  }
}
