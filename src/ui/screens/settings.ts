// Settings: every value is read from and written straight to SettingsStore;
// key bindings go through the Input rebinding API.

import { ACTION_LABELS, DEFAULT_BINDINGS, bindingLabel, type Action } from '../../core/input';
import type { Quality, Settings } from '../../core/settings';
import { keyCap } from '../ctx';
import { button, h, markup } from '../dom';
import type { ScreenView, UiHost } from '../host';
import { uiIcon } from '../icons';

type NumKey = 'sensitivity' | 'fov' | 'resolutionScale' | 'screenShake' | 'masterVolume' | 'sfxVolume' | 'musicVolume' | 'ambienceVolume';
type BoolKey = 'invertY' | 'showDamageNumbers' | 'showFps' | 'easyMode';

const pct = (v: number): string => `${Math.round(v * 100)}%`;

const GROUPS: { title: string; actions: Action[] }[] = [
  { title: 'Movement', actions: ['forward', 'back', 'left', 'right', 'jump', 'crouch', 'sprint'] },
  { title: 'Combat', actions: ['primary', 'guard', 'secondary', 'ability1', 'ability2', 'mobility', 'ultimate'] },
  { title: 'Island and friends', actions: ['interact', 'ping', 'emote', 'scoreboard', 'chat', 'swapFighter', 'photo', 'menu'] },
];

interface Listening { action: Action; index: number; el: HTMLButtonElement }

export class SettingsScreen implements ScreenView {
  readonly el: HTMLElement;
  private syncers: (() => void)[] = [];
  private bindBox: HTMLElement;
  private listening: Listening | null = null;
  private note: HTMLElement;
  /** The click that follows a captured mouse button must not press whatever is under the cursor. */
  private swallowClick = false;

  constructor(private host: UiHost) {
    const left = h('div', 'ff-set__col ff-scroll',
      this.section('Mouse and view',
        this.range('Mouse sensitivity', 'sensitivity', 0.2, 3, 0.05, (v) => `${v.toFixed(2)}×`),
        this.toggle('Invert vertical look', 'invertY'),
        this.range('Field of view', 'fov', 70, 120, 1, (v) => `${Math.round(v)}°`)),
      this.section('Graphics',
        this.quality(),
        this.range('Resolution scale', 'resolutionScale', 0.5, 1, 0.05, pct, 'Lower it if the island stutters.'),
        this.range('Screen shake', 'screenShake', 0, 1.5, 0.05, pct),
        this.toggle('Damage numbers', 'showDamageNumbers'),
        this.toggle('FPS counter', 'showFps')),
      this.section('Sound',
        this.range('Master volume', 'masterVolume', 0, 1, 0.01, pct),
        this.range('Effects', 'sfxVolume', 0, 1, 0.01, pct),
        this.range('Music', 'musicVolume', 0, 1, 0.01, pct),
        this.range('Ambience', 'ambienceVolume', 0, 1, 0.01, pct)),
      this.section('Fair play',
        this.toggle('Go easy on me', 'easyMode', 'You take a quarter less knockback. Everyone can see the sprout by your name.')));

    this.bindBox = h('div', 'ff-binds');
    this.note = h('div', 'ff-set__note', '');
    const reset = button('ff-btn ff-btn--small', 'Reset keys', () => { void this.resetKeys(); });
    const right = h('div', 'ff-set__col ff-set__col--keys',
      h('div', 'ff-set__keyhead', h('div', null, h('h3', 'ff-eyebrow', 'Key bindings'), this.note), reset),
      h('div', 'ff-scroll ff-set__keys', this.bindBox));

    const back = button('ff-btn ff-btn--quiet', [markup('span', 'ff-i', uiIcon('back')), 'Back'], () => host.back());
    this.el = h('div', 'ff-screen ff-settings',
      h('div', 'ff-page ff-page--narrow',
        h('div', 'ff-page__head', back, h('div', 'ff-page__title', h('h1', 'ff-display', 'Settings'), h('p', null, 'Changes apply at once and are remembered on this device.'))),
        h('div', 'ff-panel ff-set', left, right)));

    this.el.addEventListener('mousedown', (e) => this.onMouse(e), true);
    this.el.addEventListener('click', (e) => {
      if (!this.swallowClick) return;
      this.swallowClick = false;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    this.el.addEventListener('auxclick', (e) => { if (this.swallowClick) { this.swallowClick = false; e.preventDefault(); e.stopPropagation(); } }, true);
    this.el.addEventListener('wheel', (e) => this.onWheel(e), { capture: true, passive: false });
    this.el.addEventListener('contextmenu', (e) => { if (this.listening) e.preventDefault(); });
    this.setNote();
  }

  // ---- rows -----------------------------------------------------------------

  private section(title: string, ...rows: HTMLElement[]): HTMLElement {
    return h('section', 'ff-set__section', h('h3', 'ff-eyebrow', title), ...rows);
  }

  private row(label: string, control: HTMLElement, hint?: string): HTMLElement {
    return h('div', 'ff-set__row',
      h('div', 'ff-set__label', h('span', null, label), hint ? h('small', null, hint) : null),
      control);
  }

  private changed(key: keyof Settings): void {
    this.host.emit('settingsChanged', { key });
  }

  private range(label: string, key: NumKey, min: number, max: number, step: number, fmt: (v: number) => string, hint?: string): HTMLElement {
    const settings = this.host.ctx.settings;
    const input = h('input', 'ff-range');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.setAttribute('aria-label', label);
    const out = h('output', 'ff-set__value', '');
    const paint = (v: number): void => {
      out.textContent = fmt(v);
      input.style.setProperty('--fill', `${((v - min) / (max - min)) * 100}%`);
    };
    const sync = (): void => {
      const v = Math.min(max, Math.max(min, settings.get(key)));
      input.value = String(v);
      paint(v);
    };
    input.addEventListener('input', () => {
      const v = Number(input.value);
      paint(v);
      settings.set(key, v);
      this.changed(key);
    });
    this.syncers.push(sync);
    return this.row(label, h('div', 'ff-set__range', input, out), hint);
  }

  private toggle(label: string, key: BoolKey, hint?: string): HTMLElement {
    const settings = this.host.ctx.settings;
    const sw = h('button', 'ff-switch');
    sw.type = 'button';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-label', label);
    const sync = (): void => sw.setAttribute('aria-checked', String(settings.get(key)));
    sw.addEventListener('click', () => {
      settings.set(key, !settings.get(key));
      sync();
      this.changed(key);
    });
    this.syncers.push(sync);
    return this.row(label, sw, hint);
  }

  private quality(): HTMLElement {
    const settings = this.host.ctx.settings;
    const seg = h('div', 'ff-seg');
    seg.setAttribute('role', 'group');
    const opts: [Quality, string][] = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];
    const buttons = opts.map(([q, label]) => {
      const b = h('button', null, label);
      b.type = 'button';
      b.addEventListener('click', () => {
        settings.set('quality', q);
        sync();
        this.changed('quality');
      });
      seg.append(b);
      return [q, b] as const;
    });
    const sync = (): void => { for (const [q, b] of buttons) b.setAttribute('aria-pressed', String(settings.get('quality') === q)); };
    this.syncers.push(sync);
    return this.row('Graphics quality', seg);
  }

  // ---- key bindings ---------------------------------------------------------

  private renderBinds(): void {
    const input = this.host.ctx.input;
    const frag = document.createDocumentFragment();
    for (const g of GROUPS) {
      frag.append(h('div', 'ff-binds__group', g.title));
      for (const action of g.actions) {
        const codes = input.bindings[action] ?? [];
        const slots = h('div', 'ff-bind__slots');
        for (let i = 0; i < 2; i++) {
          const code = codes[i];
          const b = button(code ? 'ff-bind__slot' : 'ff-bind__slot is-empty', code ? keyCap(bindingLabel(code)) : (i === 0 ? 'Unbound' : '+'), () => this.listen(action, i, b));
          b.setAttribute('aria-label', `${ACTION_LABELS[action]}, ${i === 0 ? 'main' : 'second'} key: ${code ? bindingLabel(code) : 'none'}`);
          slots.append(b);
        }
        const unbound = codes.length === 0 && DEFAULT_BINDINGS[action].length > 0;
        frag.append(h('div', unbound ? 'ff-bind is-unbound' : 'ff-bind', h('span', null, ACTION_LABELS[action]), slots));
      }
    }
    this.bindBox.replaceChildren(frag);
  }

  private setNote(text = 'Click a key, then press the new one. Esc cancels, Backspace clears.'): void {
    this.note.textContent = text;
  }

  private listen(action: Action, index: number, el: HTMLButtonElement): void {
    this.stopListening();
    this.listening = { action, index, el };
    el.classList.add('is-listening');
    el.replaceChildren('Press a key…');
    this.setNote(`Waiting for a key for “${ACTION_LABELS[action]}”…`);
  }

  private stopListening(): void {
    if (!this.listening) return;
    this.listening = null;
    this.renderBinds();
    this.setNote();
  }

  private async assign(code: string | null): Promise<void> {
    const l = this.listening;
    if (!l) return;
    const input = this.host.ctx.input;
    this.listening = null;
    const current = [...(input.bindings[l.action] ?? [])];
    if (code === null) {
      current.splice(l.index, 1);
      input.setBinding(l.action, current);
    } else if (current[l.index] !== code) {
      // Another action already on this key?
      const clash = (Object.keys(input.bindings) as Action[]).filter((a) => a !== l.action && input.bindings[a].includes(code));
      if (clash.length > 0) {
        const names = clash.map((a) => `“${ACTION_LABELS[a]}”`).join(' and ');
        const ok = await this.host.confirm({
          title: `${bindingLabel(code)} is already in use`,
          text: `${bindingLabel(code)} is bound to ${names}. Move it to “${ACTION_LABELS[l.action]}”? ${clash.length > 1 ? 'Those actions lose' : 'That action loses'} the key.`,
          confirmLabel: 'Move the key',
          cancelLabel: 'Keep as it is',
        });
        if (!ok) { this.renderBinds(); this.setNote(); return; }
        for (const a of clash) input.setBinding(a, input.bindings[a].filter((c) => c !== code));
      }
      const next = current.filter((c) => c !== code);
      if (l.index < next.length) next[l.index] = code; else next.push(code);
      input.setBinding(l.action, next);
    }
    this.renderBinds();
    this.setNote();
    this.host.keysChanged();
    this.host.emit('settingsChanged', { key: 'bindings' });
  }

  private async resetKeys(): Promise<void> {
    this.stopListening();
    const ok = await this.host.confirm({ title: 'Reset every key?', text: 'All key bindings go back to the defaults: WASD, mouse buttons, Q, E, F, Shift and R.', confirmLabel: 'Reset keys' });
    if (!ok) return;
    this.host.ctx.input.resetBindings();
    this.renderBinds();
    this.host.keysChanged();
    this.host.emit('settingsChanged', { key: 'bindings' });
    this.host.toast('Key bindings reset', 'good');
  }

  private onMouse(e: MouseEvent): void {
    this.swallowClick = false;
    if (!this.listening) return;
    e.preventDefault();
    e.stopPropagation();
    this.swallowClick = true;
    void this.assign(`Mouse${e.button}`);
  }

  private onWheel(e: WheelEvent): void {
    if (!this.listening) return;
    e.preventDefault();
    e.stopPropagation();
    void this.assign(e.deltaY < 0 ? 'WheelUp' : 'WheelDown');
  }

  key(e: KeyboardEvent): boolean {
    if (!this.listening) return false;
    if (e.code === 'Escape') this.stopListening();
    else if (e.code === 'Backspace' || e.code === 'Delete') void this.assign(null);
    else if (e.code) void this.assign(e.code);
    return true;
  }

  enter(): void {
    for (const s of this.syncers) s();
    this.renderBinds();
    this.setNote();
  }

  leave(): void {
    this.listening = null;
    this.swallowClick = false;
  }
}
