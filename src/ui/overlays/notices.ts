// Transient announcements: toasts, the big banner, the mode-start banner and
// the place-name toast.

import { MODES, type BannerTone, type ModeHud, type ToastKind } from '../api';
import { h, markup, play, setText, toggle } from '../dom';
import { abilityIcon, uiIcon } from '../icons';

// ---- toasts -----------------------------------------------------------------

interface ToastRow { el: HTMLElement; age: number; life: number; out: boolean }

export class Toasts {
  readonly el: HTMLElement;
  private rows: ToastRow[] = [];

  constructor() {
    this.el = h('div', 'ff-toasts');
    this.el.setAttribute('role', 'status');
    this.el.setAttribute('aria-live', 'polite');
  }

  add(text: string, kind: ToastKind = 'info'): void {
    // The same message twice in a row just refreshes the first.
    const last = this.rows[this.rows.length - 1];
    if (last && !last.out && last.el.dataset.text === text) { last.age = 0; return; }
    const ico = kind === 'good' ? uiIcon('check') : kind === 'warn' ? uiIcon('warn') : abilityIcon('bell');
    const el = h('div', `ff-toast ff-toast--${kind}`, markup('span', 'ff-toast__ico', ico), h('span', null, text));
    el.dataset.text = text;
    this.el.append(el);
    this.rows.push({ el, age: 0, life: Math.min(8, 2.6 + text.length * 0.045), out: false });
    while (this.rows.length > 4) this.rows.shift()?.el.remove();
  }

  update(dt: number): void {
    for (let i = this.rows.length - 1; i >= 0; i--) {
      const r = this.rows[i];
      r.age += dt;
      if (!r.out && r.age > r.life) { r.out = true; r.el.classList.add('is-out'); }
      if (r.age > r.life + 0.35) { r.el.remove(); this.rows.splice(i, 1); }
    }
  }
}

// ---- banner -----------------------------------------------------------------

export class Banner {
  readonly el: HTMLElement;
  private title: HTMLElement;
  private sub: HTMLElement;
  private timer = 0;
  private tone: BannerTone = 'neutral';

  constructor() {
    this.title = h('div', 'ff-banner__title');
    this.sub = h('div', 'ff-banner__sub');
    this.el = h('div', 'ff-banner', h('div', 'ff-rule ff-banner__rule', h('i')), this.title, this.sub, h('div', 'ff-rule ff-banner__rule', h('i')));
  }

  get active(): boolean { return this.timer > 0; }

  show(title: string, subtitle = '', seconds = 2.6, tone: BannerTone = 'neutral'): void {
    this.title.textContent = title;
    this.sub.textContent = subtitle;
    this.sub.hidden = subtitle === '';
    if (tone !== this.tone) {
      this.el.classList.remove(`ff-banner--${this.tone}`);
      this.tone = tone;
      if (tone !== 'neutral') this.el.classList.add(`ff-banner--${tone}`);
    }
    // Restart the entrance when a banner replaces one that is still up.
    if (this.timer > 0) play(this.title, [{ opacity: 0, transform: 'scale(1.08)' }, { opacity: 1, transform: 'scale(1)' }], 220);
    this.timer = Math.max(0.6, seconds);
    this.el.classList.add('is-on');
  }

  hide(): void {
    this.timer = 0;
    this.el.classList.remove('is-on');
  }

  update(dt: number): void {
    if (this.timer <= 0) return;
    this.timer -= dt;
    if (this.timer <= 0) this.el.classList.remove('is-on');
  }
}

// ---- mode start --------------------------------------------------------------

const COUNT_C = 2 * Math.PI * 46;

export class StartBanner {
  readonly el: HTMLElement;
  private ico: HTMLElement;
  private name: HTMLElement;
  private blurb: HTMLElement;
  private facts: HTMLElement;
  private hint: HTMLElement;
  private n: HTMLElement;
  private ring: SVGCircleElement;
  private on = false;
  private mode = '';
  private secs = -1;
  private total = 15;
  private frac = -1;

  constructor() {
    this.ico = h('span', 'ff-start__ico');
    this.name = h('span', null, '');
    this.blurb = h('div', 'ff-start__blurb');
    this.facts = h('div', 'ff-start__facts');
    this.hint = h('div', 'ff-start__hint');
    this.n = h('span', null, '');
    const count = markup('div', 'ff-start__count', `<svg viewBox="0 0 100 100"><circle class="t" cx="50" cy="50" r="46"/><circle class="p" cx="50" cy="50" r="46" stroke-dasharray="0 ${COUNT_C.toFixed(1)}"/></svg>`);
    this.ring = count.querySelector('.p') as SVGCircleElement;
    count.append(h('div', 'ff-start__n', this.n, h('small', null, 'seconds')));
    this.el = h('div', 'ff-panel ff-start',
      h('div', null, h('div', 'ff-eyebrow', 'Starting soon'), h('div', 'ff-start__name', this.ico, this.name), this.blurb, this.facts),
      count, this.hint);
  }

  get active(): boolean { return this.on; }

  set(m: ModeHud | null): void {
    const on = m !== null && m.phase === 'starting';
    if (on !== this.on) {
      this.on = on;
      toggle(this.el, 'is-on', on);
      if (on && m && m.timer !== null) this.total = Math.max(1, m.timer);
    }
    if (!m || !on) return;
    if (m.mode !== this.mode) {
      this.mode = m.mode;
      const info = MODES.find((x) => x.id === m.mode);
      this.ico.innerHTML = abilityIcon(info?.icon ?? 'bell');
      this.blurb.textContent = info?.blurb ?? m.objective;
      this.facts.textContent = info?.facts ?? '';
      if (m.timer !== null) this.total = Math.max(1, m.timer);
    }
    setText(this.name, m.name);
    const hint = m.hint ?? '';
    setText(this.hint, hint);
    this.hint.hidden = hint === '';
    const t = Math.max(0, m.timer ?? 0);
    if (t > this.total) this.total = t;
    const secs = Math.ceil(t - 1e-6);
    if (secs !== this.secs) {
      this.secs = secs;
      this.n.textContent = String(secs);
      play(this.n, [{ transform: 'scale(1.3)' }, { transform: 'scale(1)' }], 260);
    }
    const frac = Math.round((t / this.total) * 240);
    if (frac !== this.frac) {
      this.frac = frac;
      this.ring.setAttribute('stroke-dasharray', `${((COUNT_C * frac) / 240).toFixed(1)} ${COUNT_C.toFixed(1)}`);
    }
  }
}

// ---- place name ----------------------------------------------------------------

const PLACE_PATIENCE = 6;

export class PlaceToast {
  readonly el: HTMLElement;
  private title: HTMLElement;
  private sub: HTMLElement;
  private timer = 0;
  private blocked = false;
  private pending: { title: string; subtitle: string; age: number } | null = null;

  constructor() {
    this.title = h('div', 'ff-place__title');
    this.sub = h('div', 'ff-place__sub');
    this.el = h('div', 'ff-place', this.title, h('div', 'ff-rule ff-place__rule', h('i')), this.sub);
  }

  /** Shows the place name, or holds it briefly while a banner owns the same strip of screen. */
  show(title: string, subtitle = ''): void {
    if (this.blocked) {
      this.pending = { title, subtitle, age: 0 };
      return;
    }
    this.pending = null;
    this.title.textContent = title;
    this.sub.textContent = subtitle;
    this.sub.hidden = subtitle === '';
    this.timer = 3.4;
    this.el.classList.add('is-on');
  }

  hide(): void {
    this.timer = 0;
    this.pending = null;
    this.el.classList.remove('is-on');
  }

  update(dt: number, blocked = false): void {
    this.blocked = blocked;
    if (blocked) {
      if (this.timer > 0) { this.timer = 0; this.el.classList.remove('is-on'); }
      // A place name that waited too long is stale: the player has moved on.
      if (this.pending && (this.pending.age += dt) > PLACE_PATIENCE) this.pending = null;
      return;
    }
    if (this.pending) {
      const p = this.pending;
      this.show(p.title, p.subtitle);
      return;
    }
    if (this.timer <= 0) return;
    this.timer -= dt;
    if (this.timer <= 0) this.el.classList.remove('is-on');
  }
}
