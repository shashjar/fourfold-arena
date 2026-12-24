// A radial wheel selected by mouse direction. Works with the pointer locked
// (relative movement) and with a free cursor (position from the centre).

import type { UiCtx } from '../ctx';
import { h, markup } from '../dom';

export interface WheelItem { label: string; icon: string }

const VB = 500;
const R_OUT = 232;
const R_IN = 96;
const R_ITEM = 164;
const GAP = 2.2;

const pt = (r: number, deg: number): string => {
  const a = (deg * Math.PI) / 180;
  return `${(VB / 2 + r * Math.sin(a)).toFixed(1)} ${(VB / 2 - r * Math.cos(a)).toFixed(1)}`;
};

export class Wheel {
  readonly el: HTMLElement;
  private segs: SVGPathElement[] = [];
  private items: HTMLElement[] = [];
  private label: HTMLElement;
  private cursor: HTMLElement;
  private n: number;
  private vx = 0;
  private vy = 0;
  private hot = -1;
  private _open = false;

  constructor(private ctx: UiCtx, private entries: readonly WheelItem[], private idleLabel: string) {
    this.n = entries.length;
    const step = 360 / this.n;
    let paths = '';
    for (let i = 0; i < this.n; i++) {
      const a0 = i * step - step / 2 + GAP, a1 = i * step + step / 2 - GAP;
      paths += `<path class="ff-wheel__seg" d="M${pt(R_OUT, a0)}A${R_OUT} ${R_OUT} 0 0 1 ${pt(R_OUT, a1)}L${pt(R_IN, a1)}A${R_IN} ${R_IN} 0 0 0 ${pt(R_IN, a0)}Z"/>`;
    }
    const svg = markup('div', 'ff-wheel__art', `<svg class="ff-wheel__svg" viewBox="0 0 ${VB} ${VB}">${paths}<circle class="ff-wheel__hub" cx="${VB / 2}" cy="${VB / 2}" r="${R_IN - 10}"/></svg>`);
    svg.querySelectorAll<SVGPathElement>('.ff-wheel__seg').forEach((p) => this.segs.push(p));
    this.el = h('div', 'ff-wheel', svg);
    const k = 50 / VB;
    entries.forEach((e, i) => {
      const a = (i * step * Math.PI) / 180;
      const x = Math.sin(a) * R_ITEM * k, y = -Math.cos(a) * R_ITEM * k;
      const item = h('div', 'ff-wheel__item', markup('span', 'ff-wheel__ico', e.icon), h('span', null, e.label));
      item.style.transform = `translate(calc(var(--u) * ${x.toFixed(2)}), calc(var(--u) * ${y.toFixed(2)} - 50%))`;
      this.items.push(item);
      this.el.append(item);
    });
    this.label = h('b', null, idleLabel);
    this.cursor = h('i', 'ff-wheel__cursor');
    this.el.append(h('div', 'ff-wheel__center', this.label, h('small', null, 'Release to use')), this.cursor);
  }

  get isOpen(): boolean { return this._open; }

  open(): void {
    if (this._open) return;
    this._open = true;
    this.vx = 0;
    this.vy = 0;
    this.setHot(-1);
    this.cursor.style.transform = 'translate3d(0,0,0)';
    this.el.classList.add('is-on');
    window.addEventListener('mousemove', this.onMove);
  }

  /** Closes the wheel and returns the chosen index, or -1. */
  close(): number {
    if (!this._open) return -1;
    this._open = false;
    window.removeEventListener('mousemove', this.onMove);
    this.el.classList.remove('is-on');
    return this.hot;
  }

  private onMove = (e: MouseEvent): void => {
    const u = this.ctx.u;
    const max = 19 * u;
    if (document.pointerLockElement) {
      this.vx += e.movementX || 0;
      this.vy += e.movementY || 0;
    } else {
      const r = this.el.getBoundingClientRect();
      this.vx = e.clientX - (r.left + r.width / 2);
      this.vy = e.clientY - (r.top + r.height / 2);
    }
    const d = Math.hypot(this.vx, this.vy);
    if (d > max) { this.vx *= max / d; this.vy *= max / d; }
    this.cursor.style.transform = `translate3d(${this.vx.toFixed(1)}px,${this.vy.toFixed(1)}px,0)`;
    if (Math.min(d, max) < 4.2 * u) { this.setHot(-1); return; }
    const deg = ((Math.atan2(this.vx, -this.vy) * 180) / Math.PI + 360) % 360;
    this.setHot(Math.round(deg / (360 / this.n)) % this.n);
  };

  private setHot(i: number): void {
    if (i === this.hot) return;
    if (this.hot >= 0) {
      this.segs[this.hot].classList.remove('is-hot');
      this.items[this.hot].classList.remove('is-hot');
    }
    this.hot = i;
    if (i >= 0) {
      this.segs[i].classList.add('is-hot');
      this.items[i].classList.add('is-hot');
    }
    this.label.textContent = i >= 0 ? this.entries[i].label : this.idleLabel;
  }
}
