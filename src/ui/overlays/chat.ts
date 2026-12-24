// Chat: a small fading log above the vitals and a one-line input.

import { h } from '../dom';

const MAX_LINES = 7;
const FADE_AFTER = 9;
const MAX_LEN = 140;

interface Line { el: HTMLElement; age: number; old: boolean }

export class Chat {
  readonly el: HTMLElement;
  private log: HTMLElement;
  private input: HTMLInputElement;
  private lines: Line[] = [];
  private _open = false;
  private focusTimer = 0;

  constructor(private onSend: (text: string) => void, private onToggle: () => void) {
    this.log = h('div', 'ff-chat__log');
    this.input = h('input');
    this.input.type = 'text';
    this.input.maxLength = MAX_LEN;
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    this.input.placeholder = 'Say something…';
    this.input.setAttribute('aria-label', 'Chat message');
    this.input.addEventListener('keydown', (e) => {
      // Keep typing away from the game's input handling.
      e.stopPropagation();
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        const text = this.input.value.trim();
        this.close();
        if (text) this.onSend(text);
      } else if (e.code === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });
    this.input.addEventListener('keyup', (e) => e.stopPropagation());
    this.input.addEventListener('blur', () => { if (this._open) this.close(); });
    this.el = h('div', 'ff-chat', this.log, h('div', 'ff-chat__line', this.input, h('small', null, 'Enter to send · Esc to cancel')));
  }

  get isOpen(): boolean { return this._open; }

  message(from: string, text: string, color?: string): void {
    const el = h('div', from ? 'ff-chat__msg' : 'ff-chat__msg is-sys');
    if (from) {
      const who = h('b', null, from);
      if (color) who.style.color = color;
      el.append(who);
    }
    el.append(text.length > 240 ? text.slice(0, 240) + '…' : text);
    this.log.append(el);
    this.lines.push({ el, age: 0, old: false });
    while (this.lines.length > MAX_LINES) this.lines.shift()?.el.remove();
  }

  open(): void {
    if (this._open) return;
    this._open = true;
    this.input.value = '';
    this.el.classList.add('is-open');
    // Focus a tick later so the key that opened the box is not typed into it.
    clearTimeout(this.focusTimer);
    this.focusTimer = window.setTimeout(() => { if (this._open) this.input.focus({ preventScroll: true }); }, 0);
    this.onToggle();
  }

  close(): void {
    if (!this._open) return;
    this._open = false;
    this.el.classList.remove('is-open');
    this.input.blur();
    this.onToggle();
  }

  update(dt: number): void {
    for (const l of this.lines) {
      if (l.old) continue;
      l.age += dt;
      if (l.age > FADE_AFTER) { l.old = true; l.el.classList.add('is-old'); }
    }
  }
}
