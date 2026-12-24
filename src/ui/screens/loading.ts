// Loading screen with progress steps, and the fatal error screen.

import { button, clamp01, copyText, h, markup, setText } from '../dom';
import { gameEmblem } from '../emblem';
import type { ScreenView, UiHost } from '../host';
import { uiIcon } from '../icons';

const TIPS = [
  'Knockback grows as health falls. A full-health fighter is hard to move.',
  'Tap guard just as a shot arrives to Turn it back at its owner.',
  'Soaked fighters freeze from the cold and arc lightning to their neighbours.',
  'Ring all four Voices and the lake drains for three minutes.',
  'A heavy breaks a guard. A guard stops strikes. Strikes outpace heavies.',
  'Wind clears steam, dust and fog — and fans fire.',
];

export class LoadingScreen implements ScreenView {
  readonly el: HTMLElement;
  readonly closable = false;
  private step: HTMLElement;
  private bar: HTMLElement;
  private pct: HTMLElement;
  private done: HTMLElement;
  private tip: HTMLElement;
  private history: string[] = [];
  private current = '';
  private shown = -1;

  constructor() {
    this.step = h('div', 'ff-load__step', 'Raising the island…');
    this.bar = h('i');
    this.pct = h('span', 'ff-load__pct', '0%');
    this.done = h('ul', 'ff-load__done');
    this.tip = h('p', 'ff-load__tip', '');
    this.el = h('div', 'ff-screen ff-load',
      h('div', 'ff-load__col',
        markup('div', 'ff-load__emblem', gameEmblem('ff-emblem ff-emblem--live')),
        this.step,
        h('div', 'ff-load__barrow', h('div', 'ff-load__bar', this.bar), this.pct),
        this.done),
      this.tip);
    this.el.setAttribute('role', 'status');
  }

  set(step: string, progress: number): void {
    if (step !== this.current) {
      if (this.current) {
        this.history.push(this.current.replace(/[….]+$/, ''));
        if (this.history.length > 4) this.history.shift();
        this.done.replaceChildren(...this.history.map((s) => h('li', null, markup('span', 'ff-i', uiIcon('check')), s)));
      }
      this.current = step;
      setText(this.step, step);
    }
    const p = Math.round(clamp01(progress) * 100);
    if (p !== this.shown) {
      this.shown = p;
      this.bar.style.transform = `scaleX(${p / 100})`;
      this.pct.textContent = `${p}%`;
    }
  }

  enter(): void {
    this.tip.textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
  }

  /** Forget the steps of the previous load. */
  reset(): void {
    this.history = [];
    this.current = '';
    this.shown = -1;
    this.done.replaceChildren();
  }
}

export class ErrorScreen implements ScreenView {
  readonly el: HTMLElement;
  readonly closable = false;
  private title: HTMLElement;
  private detail: HTMLElement;
  private text = '';

  constructor(host: UiHost) {
    this.title = h('h1', 'ff-display', 'Something broke');
    this.detail = h('pre', 'ff-error__detail', '');
    const retry = button('ff-btn ff-btn--primary ff-btn--big', 'Try again', () => host.emit('retry', undefined));
    const copy = button('ff-btn', [markup('span', 'ff-i', uiIcon('copy')), 'Copy details'], () => {
      void copyText(this.text).then((ok) => host.toast(ok ? 'Details copied' : 'Could not reach the clipboard', ok ? 'good' : 'warn'));
    });
    this.el = h('div', 'ff-screen ff-error',
      h('div', 'ff-panel ff-error__card',
        markup('div', 'ff-error__ico', uiIcon('warn')),
        this.title,
        h('p', 'ff-error__lead', 'The island did not come up properly. Trying again usually sorts it out; if it keeps happening, the details below help whoever is fixing it.'),
        this.detail,
        h('div', 'ff-error__row', copy, retry)));
    this.el.setAttribute('role', 'alert');
  }

  set(title: string, detail: string): void {
    this.title.textContent = title;
    this.detail.textContent = detail;
    this.detail.hidden = detail === '';
    this.text = `${title}\n${detail}`;
  }
}
