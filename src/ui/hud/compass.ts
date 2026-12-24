// Top-centre compass strip with landmark, objective, ping and teammate markers.

import type { CompassMarker, CompassMarkerKind } from '../api';
import type { UiCtx } from '../ctx';
import { h, markup } from '../dom';
import { abilityIcon } from '../icons';

/** Width of one degree, in --u. The 64u strip shows 160°. */
const PPD = 0.4;
const HALF_SPAN = 76;
const NEAR = 8;
const CARDINALS: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };

interface Mark {
  el: HTMLElement;
  text: HTMLElement;
  dist: HTMLElement;
  kind: CompassMarkerKind;
  label: string;
  color: string;
  distText: string;
  x: number;
  state: number;
  seen: boolean;
}

const wrapDeg = (d: number): number => {
  d = ((d + 180) % 360 + 360) % 360 - 180;
  return d;
};

export class Compass {
  readonly el: HTMLElement;
  private strip: HTMLElement;
  private marksEl: HTMLElement;
  private marks = new Map<string, Mark>();
  private shownX = NaN;

  constructor(private ctx: UiCtx) {
    this.strip = h('div', 'ff-compass__strip');
    for (let d = -90; d <= 450; d += 15) {
      const norm = ((d % 360) + 360) % 360;
      const major = norm % 45 === 0;
      const x = (d + 90) * PPD;
      const tick = h('i', major ? 'ff-compass__tick ff-compass__tick--major' : 'ff-compass__tick');
      tick.style.left = `calc(var(--u) * ${x})`;
      this.strip.append(tick);
      if (major) {
        const card = norm % 90 === 0;
        const lbl = h('span', `ff-compass__lbl${card ? ' ff-compass__lbl--card' : ''}${norm === 0 ? ' ff-compass__lbl--n' : ''}`, CARDINALS[norm]);
        lbl.style.left = `calc(var(--u) * ${x})`;
        this.strip.append(lbl);
      }
    }
    this.marksEl = h('div', 'ff-compass__marks');
    this.el = h('div', 'ff-compass', this.strip, this.marksEl, h('i', 'ff-compass__needle'));
  }

  /** Forget cached pixel positions after a resize. */
  resized(): void {
    this.shownX = NaN;
    for (const m of this.marks.values()) m.x = NaN;
  }

  set(heading: number, markers: CompassMarker[]): void {
    const u = this.ctx.u;
    const headDeg = (((heading * 180) / Math.PI) % 360 + 360) % 360;
    const x = Math.round(-(headDeg + 90) * PPD * u * 2) / 2;
    if (x !== this.shownX) {
      this.shownX = x;
      this.strip.style.transform = `translate3d(${x}px,0,0)`;
    }

    // Only the labelled marker closest to the centre shows its name, so labels never collide.
    let best = -1, bestDelta = NEAR;
    for (let i = 0; i < markers.length; i++) {
      if (!markers[i].label) continue;
      const d = Math.abs(wrapDeg((markers[i].bearing * 180) / Math.PI - headDeg));
      if (d < bestDelta) { bestDelta = d; best = i; }
    }

    for (const m of this.marks.values()) m.seen = false;
    for (let i = 0; i < markers.length; i++) {
      const src = markers[i];
      let m = this.marks.get(src.id);
      if (m && m.kind !== src.kind) {
        m.el.remove();
        this.marks.delete(src.id);
        m = undefined;
      }
      if (!m) {
        const glyph = src.kind === 'voice' ? markup('span', 'ff-cmark__g', abilityIcon('bell')) : h('span', 'ff-cmark__g', h('i'));
        const text = h('span', null, '');
        const dist = h('b', null, '');
        const el = h('div', `ff-cmark ff-cmark--${src.kind}`, glyph, h('span', 'ff-cmark__t', text, dist));
        m = { el, text, dist, kind: src.kind, label: '', color: '', distText: '', x: NaN, state: -1, seen: true };
        this.marks.set(src.id, m);
        this.marksEl.append(el);
      }
      m.seen = true;
      const label = src.label ?? '';
      if (label !== m.label) { m.label = label; m.text.textContent = label; }
      const color = src.color ?? '';
      if (color !== m.color) {
        m.color = color;
        if (color) m.el.style.setProperty('--c', color); else m.el.style.removeProperty('--c');
      }
      const delta = wrapDeg((src.bearing * 180) / Math.PI - headDeg);
      const clamped = delta < -HALF_SPAN ? -HALF_SPAN : delta > HALF_SPAN ? HALF_SPAN : delta;
      const mx = Math.round(clamped * PPD * u * 2) / 2;
      if (mx !== m.x) {
        m.x = mx;
        m.el.style.transform = `translate3d(${mx}px,0,0)`;
      }
      const near = i === best;
      const state = (near ? 1 : 0) | (clamped !== delta ? 2 : 0);
      if (state !== m.state) {
        m.state = state;
        m.el.classList.toggle('is-near', near);
        m.el.classList.toggle('is-edge', (state & 2) !== 0);
      }
      const distText = near && src.distance !== undefined ? `${Math.round(src.distance)} m` : '';
      if (distText !== m.distText) { m.distText = distText; m.dist.textContent = distText; }
    }
    for (const [id, m] of this.marks) {
      if (!m.seen) {
        m.el.remove();
        this.marks.delete(id);
      }
    }
  }
}
