// The only thing at the centre of the screen: crosshair, heavy-charge ring,
// guard brackets, hit markers and the directional damage arcs around it.

import type { HitMarkerKind, HudCrosshair } from '../api';
import { clamp01, h, markup, play, toggle } from '../dom';

const CHARGE_C = 2 * Math.PI * 26;
const ARCS = 6;
const ARC_LIFE = 1.15;

const MARK_TIME: Record<HitMarkerKind, number> = { soft: 0.08, hit: 0.15, heavy: 0.24, kill: 0.5, blocked: 0.22, turned: 0.36 };

interface Arc { el: HTMLElement; path: SVGPathElement; life: number; peak: number; shown: number }

export class Reticle {
  readonly el: HTMLElement;
  readonly arcsEl: HTMLElement;
  private chargeP: SVGCircleElement;
  private mark: HTMLElement;
  private markRing: HTMLElement;
  private bracket: HTMLElement;
  private markKind: HitMarkerKind | '' = '';
  private markTimer = 0;
  private bracketKind = '';
  private bracketTimer = 0;
  private charge = -1;
  private flags = -1;
  private arcs: Arc[] = [];
  private nextArc = 0;

  constructor() {
    const guard = markup('div', 'ff-reticle__guard', '<svg viewBox="0 0 72 72" width="100%" height="100%"><path d="M22 12A30 30 0 0 0 22 60"/><path d="M50 12A30 30 0 0 1 50 60"/></svg>');
    const charge = markup('div', 'ff-reticle__charge', `<svg viewBox="0 0 60 60" width="100%" height="100%"><circle class="t" cx="30" cy="30" r="26"/><circle class="p" cx="30" cy="30" r="26" stroke-dasharray="0 ${CHARGE_C.toFixed(1)}"/></svg>`);
    this.chargeP = charge.querySelector('.p') as SVGCircleElement;
    this.markRing = h('b', 'ff-hitmark__ring');
    this.mark = h('div', 'ff-hitmark', h('i'), h('i'), h('i'), h('i'), this.markRing);
    this.bracket = markup('div', 'ff-hitarc', '<svg viewBox="0 0 64 64" width="100%" height="100%"><path d="M21 13A24 24 0 0 0 21 51"/><path d="M43 13A24 24 0 0 1 43 51"/></svg>');
    this.el = h('div', 'ff-reticle', guard, charge,
      h('div', 'ff-reticle__ticks', h('i'), h('i'), h('i'), h('i')),
      h('div', 'ff-reticle__dot'), this.mark, this.bracket);

    this.arcsEl = h('div', 'ff-dmgarcs');
    for (let i = 0; i < ARCS; i++) {
      const el = markup('div', 'ff-dmgarc', '<svg viewBox="0 0 340 340" width="100%" height="100%"><path/></svg>');
      this.arcs.push({ el, path: el.querySelector('path') as SVGPathElement, life: 0, peak: 0, shown: 0 });
      this.arcsEl.append(el);
    }
  }

  set(c: HudCrosshair): void {
    const charge = clamp01(c.charge);
    const q = Math.round(charge * 100);
    if (q !== this.charge) {
      this.charge = q;
      this.chargeP.setAttribute('stroke-dasharray', `${((CHARGE_C * q) / 100).toFixed(1)} ${CHARGE_C.toFixed(1)}`);
    }
    const flags = (q > 0 ? 1 : 0) | (q >= 100 ? 2 : 0) | (c.guarding ? 4 : 0) | (c.onEnemy ? 8 : 0);
    if (flags !== this.flags) {
      this.flags = flags;
      toggle(this.el, 'is-charging', (flags & 1) !== 0);
      toggle(this.el, 'is-full', (flags & 2) !== 0);
      toggle(this.el, 'is-guard', (flags & 4) !== 0);
      toggle(this.el, 'is-enemy', (flags & 8) !== 0);
    }
  }

  hit(kind: HitMarkerKind): void {
    if (kind === 'blocked' || kind === 'turned') {
      if (kind !== this.bracketKind) {
        this.bracketKind = kind;
        this.bracket.className = `ff-hitarc ff-hitarc--${kind} is-on`;
      } else {
        this.bracket.classList.add('is-on');
      }
      this.bracketTimer = MARK_TIME[kind];
      play(this.bracket, kind === 'turned'
        ? [{ transform: 'rotate(-80deg) scale(0.7)' }, { transform: 'rotate(0deg) scale(1)' }]
        : [{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], kind === 'turned' ? 240 : 150);
      return;
    }
    // A stronger marker is never replaced by a weaker one while it is still showing.
    const rank = { soft: 0, hit: 1, heavy: 2, kill: 3 } as const;
    if (this.markTimer > 0 && this.markKind && rank[kind] < rank[this.markKind as keyof typeof rank]) return;
    if (kind !== this.markKind) {
      this.markKind = kind;
      this.mark.className = `ff-hitmark ff-hitmark--${kind} is-on`;
    } else {
      this.mark.classList.add('is-on');
    }
    this.markTimer = MARK_TIME[kind];
    play(this.mark, [{ transform: 'scale(0.5)' }, { transform: 'scale(1.2)', offset: 0.55 }, { transform: 'scale(1)' }], kind === 'kill' ? 220 : 140);
    if (kind === 'kill') play(this.markRing, [{ transform: 'scale(0.4)', opacity: 0.95 }, { transform: 'scale(1.3)', opacity: 0 }], 440);
  }

  /** `angle`: where the blow came from, radians clockwise from straight ahead. `strength`: 0–1. */
  damageFrom(angle: number, strength: number): void {
    const s = clamp01(strength);
    const a = this.arcs[this.nextArc];
    this.nextArc = (this.nextArc + 1) % ARCS;
    const half = ((16 + 16 * s) * Math.PI) / 180;
    const r = 150;
    const x0 = 170 + r * Math.sin(-half), y0 = 170 - r * Math.cos(-half);
    const x1 = 170 + r * Math.sin(half), y1 = 170 - r * Math.cos(half);
    a.path.setAttribute('d', `M${x0.toFixed(1)} ${y0.toFixed(1)}A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`);
    a.path.setAttribute('stroke-width', (9 + 13 * s).toFixed(1));
    a.el.style.transform = `rotate(${((angle * 180) / Math.PI).toFixed(1)}deg)`;
    a.life = ARC_LIFE;
    a.peak = 0.55 + 0.45 * s;
  }

  update(dt: number): void {
    if (this.markTimer > 0) {
      this.markTimer -= dt;
      if (this.markTimer <= 0) this.mark.classList.remove('is-on');
    }
    if (this.bracketTimer > 0) {
      this.bracketTimer -= dt;
      if (this.bracketTimer <= 0) this.bracket.classList.remove('is-on');
    }
    for (const a of this.arcs) {
      if (a.life <= 0) continue;
      a.life -= dt;
      const t = Math.max(0, a.life / ARC_LIFE);
      const o = a.life <= 0 ? 0 : Math.round(a.peak * Math.min(1, t * 1.6) * 50) / 50;
      if (o !== a.shown) {
        a.shown = o;
        a.el.style.opacity = String(o);
      }
    }
  }
}
