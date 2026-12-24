// Contextual HUD prompts: interaction, tutorial, respawn countdown and the
// spectator bar.

import type { HudPrompt, HudRespawn, HudSpectate, HudTutorial } from '../api';
import { keyCap, type UiCtx } from '../ctx';
import { clamp01, h, markup, setText, toggle } from '../dom';
import { fighterEmblem } from '../emblem';

const KEY_RING_C = 2 * Math.PI * 15;
const RESPAWN_C = 2 * Math.PI * 44;

// ---- interaction ------------------------------------------------------------

export class InteractPrompt {
  readonly el: HTMLElement;
  private keyBox: HTMLElement;
  private ring: SVGCircleElement;
  private text: HTMLElement;
  private on = false;
  private keyLabel = '';
  private prog = -1;

  constructor(private ctx: UiCtx) {
    const ringBox = markup('span', 'ff-interact__ring', `<svg viewBox="0 0 34 34"><circle cx="17" cy="17" r="15" stroke-dasharray="0 ${KEY_RING_C.toFixed(1)}"/></svg>`);
    this.ring = ringBox.querySelector('circle') as SVGCircleElement;
    this.keyBox = h('span', 'ff-interact__key', ringBox);
    this.text = h('span', null, '');
    this.el = h('div', 'ff-interact', this.keyBox, this.text);
  }

  refreshKeys(): void { this.keyLabel = ''; }

  set(p: HudPrompt | null): void {
    const on = p !== null;
    if (on !== this.on) { this.on = on; toggle(this.el, 'is-on', on); }
    if (!p) return;
    const label = p.key ?? this.ctx.input.label('interact');
    if (label !== this.keyLabel) {
      this.keyLabel = label;
      this.keyBox.querySelector('.ff-key')?.remove();
      this.keyBox.append(keyCap(label));
    }
    setText(this.text, p.text);
    const prog = Math.round(clamp01(p.progress ?? 0) * 100);
    if (prog !== this.prog) {
      this.prog = prog;
      this.ring.setAttribute('stroke-dasharray', `${((KEY_RING_C * prog) / 100).toFixed(1)} ${KEY_RING_C.toFixed(1)}`);
    }
  }
}

// ---- tutorial ---------------------------------------------------------------

export class TutorialPrompt {
  readonly el: HTMLElement;
  private title: HTMLElement;
  private keys: HTMLElement;
  private text: HTMLElement;
  private prog: HTMLElement;
  private id: string | null = null;
  private keySig = '';
  private progShown = -1;

  constructor() {
    this.title = h('div', 'ff-eyebrow ff-tutorial__title', '');
    this.keys = h('span', 'ff-tutorial__keys');
    this.text = h('span', null, '');
    this.prog = h('i', 'ff-tutorial__prog');
    this.el = h('div', 'ff-panel ff-tutorial', this.title, h('div', 'ff-tutorial__body', this.keys, this.text), this.prog);
  }

  set(t: HudTutorial | null): void {
    const id = t ? t.id : null;
    if (id !== this.id) {
      this.id = id;
      toggle(this.el, 'is-on', t !== null);
    }
    if (!t) return;
    setText(this.title, t.title);
    setText(this.text, t.text);
    const sig = t.keys.join('\u0001');
    if (sig !== this.keySig) {
      this.keySig = sig;
      this.keys.replaceChildren();
      t.keys.forEach((k, i) => {
        if (i > 0) this.keys.append(h('span', 'ff-faint', '+'));
        this.keys.append(keyCap(k));
      });
      this.keys.hidden = t.keys.length === 0;
    }
    const p = Math.round(clamp01(t.progress ?? 0) * 100);
    if (p !== this.progShown) {
      this.progShown = p;
      this.prog.style.transform = `scaleX(${p / 100})`;
    }
  }
}

// ---- respawn ----------------------------------------------------------------

export class RespawnPrompt {
  readonly el: HTMLElement;
  private by: HTMLElement;
  private byName: HTMLElement;
  private byLead: Text;
  private ring: SVGCircleElement;
  private n: HTMLElement;
  private tip: HTMLElement;
  private on = false;
  private secs = -1;
  private frac = -1;
  private sig = '';

  constructor() {
    this.byLead = document.createTextNode('');
    this.byName = h('b', null, '');
    this.by = h('div', 'ff-respawn__by', this.byLead, this.byName);
    const ringBox = markup('div', 'ff-respawn__ring', `<svg viewBox="0 0 100 100"><circle class="t" cx="50" cy="50" r="44"/><circle class="p" cx="50" cy="50" r="44" stroke-dasharray="0 ${RESPAWN_C.toFixed(1)}"/></svg>`);
    this.ring = ringBox.querySelector('.p') as SVGCircleElement;
    this.n = h('div', 'ff-respawn__n', '');
    ringBox.append(this.n);
    this.tip = h('div', 'ff-respawn__tip', '');
    this.el = h('div', 'ff-respawn', this.by, ringBox, h('div', 'ff-respawn__lbl', 'Back in the fight'), this.tip);
  }

  set(r: HudRespawn | null): void {
    const on = r !== null;
    if (on !== this.on) { this.on = on; toggle(this.el, 'is-on', on); }
    if (!r) return;
    const sig = `${r.by ?? ''}\u0001${r.byColor ?? ''}\u0001${r.cause ?? ''}`;
    if (sig !== this.sig) {
      this.sig = sig;
      if (r.by) {
        this.byLead.data = 'Knocked out by ';
        this.byName.textContent = r.by;
        this.byName.style.color = r.byColor ?? '';
      } else {
        this.byLead.data = r.cause ?? 'Knocked out';
        this.byName.textContent = '';
      }
    }
    setText(this.tip, r.tip ?? '');
    const secs = Math.ceil(Math.max(0, r.seconds) - 1e-6);
    if (secs !== this.secs) { this.secs = secs; this.n.textContent = String(secs); }
    const frac = Math.round(clamp01(1 - r.seconds / Math.max(0.01, r.total)) * 200);
    if (frac !== this.frac) {
      this.frac = frac;
      this.ring.setAttribute('stroke-dasharray', `${((RESPAWN_C * frac) / 200).toFixed(1)} ${RESPAWN_C.toFixed(1)}`);
    }
  }
}

// ---- spectator bar ----------------------------------------------------------

export class SpectateBar {
  readonly el: HTMLElement;
  private emblem: HTMLElement;
  private name: HTMLElement;
  private hp: HTMLElement;
  private keys: HTMLElement;
  private actionEl: HTMLElement | null = null;
  private actionText: HTMLElement | null = null;
  private on = false;
  private fighterId = '\u0000';
  private hpShown = -1;
  private keySig = '';
  private actionShown = '';

  constructor(private ctx: UiCtx) {
    this.emblem = h('div', 'ff-spectate__emblem');
    this.name = h('b', null, '');
    this.hp = h('i');
    this.keys = h('div', 'ff-spectate__keys');
    this.el = h('div', 'ff-panel ff-spectate', this.emblem,
      h('div', 'ff-spectate__who', h('small', null, 'Watching as a wisp'), this.name, h('div', 'ff-spectate__hp', this.hp)),
      this.keys);
  }

  /** Fighter definitions were replaced. */
  invalidate(): void { this.fighterId = '\u0000'; }

  refreshKeys(): void { this.keySig = ''; }

  set(s: HudSpectate | null): void {
    const on = s !== null;
    if (on !== this.on) { this.on = on; toggle(this.el, 'is-on', on); }
    if (!s) return;
    if (s.fighterId !== this.fighterId) {
      this.fighterId = s.fighterId;
      const def = this.ctx.fighters.get(s.fighterId);
      this.emblem.innerHTML = def ? fighterEmblem(def) : '';
    }
    setText(this.name, s.name);
    this.name.style.color = s.color;
    const hp = Math.round(clamp01(s.hp) * 100);
    if (hp !== this.hpShown) { this.hpShown = hp; this.hp.style.transform = `scaleX(${hp / 100})`; }
    const input = this.ctx.input;
    const sig = `${input.label('primary')}|${input.label('guard')}|${input.label('jump')}|${s.action}`;
    if (sig !== this.keySig) {
      this.keySig = sig;
      this.keys.replaceChildren(
        h('span', null, keyCap(input.label('primary')), 'Next'),
        h('span', null, keyCap(input.label('guard')), 'Previous'),
      );
      this.actionEl = null;
      if (s.action) {
        this.actionText = h('span', null, '');
        this.actionEl = h('span', null, keyCap(input.label('jump')), this.actionText);
        this.keys.append(this.actionEl);
        this.actionShown = '';
      }
    }
    if (this.actionEl && this.actionText) {
      const cd = s.actionCooldown > 0.05;
      const text = cd ? `${s.action} in ${Math.ceil(s.actionCooldown)}` : s.action;
      if (text !== this.actionShown) {
        this.actionShown = text;
        this.actionText.textContent = text;
        toggle(this.actionEl, 'is-cd', cd);
      }
    }
  }
}
