// Vote stones: after a match three mode stones stand on the Green. This
// overlay mirrors their tallies; number keys or a click also cast a vote.

import { MODES, type VoteState } from '../api';
import { keyCap } from '../ctx';
import { clamp01, h, toggle } from '../dom';
import { abilityIcon } from '../icons';

interface Stone { el: HTMLElement; ico: HTMLElement; name: HTMLElement; pips: HTMLElement; n: HTMLElement; mode: string; label: string; votes: number; state: number }

export class VoteStones {
  readonly el: HTMLElement;
  private stonesEl: HTMLElement;
  private time: HTMLElement;
  private bar: HTMLElement;
  private stones: Stone[] = [];
  private on = false;
  private total = 12;
  private secs = -1;
  private frac = -1;

  constructor(private onVote: (index: number) => void) {
    this.time = h('small', null, '');
    this.stonesEl = h('div', 'ff-vote__stones');
    this.bar = h('i');
    this.el = h('div', 'ff-vote',
      h('div', 'ff-vote__title', 'What next? Stand on a stone', this.time),
      this.stonesEl, h('div', 'ff-vote__bar', this.bar));
  }

  get active(): boolean { return this.on; }
  get count(): number { return this.on ? this.stones.filter((s) => !s.el.hidden).length : 0; }

  set(v: VoteState | null): void {
    const on = v !== null;
    if (on !== this.on) {
      this.on = on;
      toggle(this.el, 'is-on', on);
      if (v) this.total = Math.max(1, v.seconds);
    }
    if (!v) return;
    while (this.stones.length < v.options.length) {
      const i = this.stones.length;
      const ico = h('span', 'ff-stone__ico');
      const name = h('span', 'ff-stone__name');
      const pips = h('span', 'ff-stone__pips');
      const n = h('span', 'ff-stone__n');
      const el = h('button', 'ff-stone', keyCap(String(i + 1)), ico, name, pips, n);
      el.type = 'button';
      el.addEventListener('click', () => this.onVote(i));
      this.stonesEl.append(el);
      this.stones.push({ el, ico, name, pips, n, mode: '', label: '', votes: -1, state: -1 });
    }
    let top = 0;
    for (const o of v.options) top = Math.max(top, o.votes);
    for (let i = 0; i < this.stones.length; i++) {
      const s = this.stones[i];
      const o = v.options[i];
      if (!o) { s.el.hidden = true; continue; }
      s.el.hidden = false;
      if (o.mode !== s.mode) {
        s.mode = o.mode;
        s.ico.innerHTML = abilityIcon(MODES.find((m) => m.id === o.mode)?.icon ?? 'bell');
      }
      if (o.name !== s.label) { s.label = o.name; s.name.textContent = o.name; }
      if (o.votes !== s.votes) {
        s.votes = o.votes;
        s.pips.replaceChildren();
        for (let k = 0; k < Math.min(8, o.votes); k++) s.pips.append(h('i'));
        s.n.textContent = o.votes === 0 ? 'No votes yet' : o.votes === 1 ? '1 vote' : `${o.votes} votes`;
      }
      const state = (v.mine === i ? 1 : 0) | (o.votes > 0 && o.votes === top ? 2 : 0);
      if (state !== s.state) {
        s.state = state;
        toggle(s.el, 'is-mine', (state & 1) !== 0);
        toggle(s.el, 'is-lead', (state & 2) !== 0);
      }
    }
    if (v.seconds > this.total) this.total = v.seconds;
    const secs = Math.ceil(Math.max(0, v.seconds) - 1e-6);
    if (secs !== this.secs) { this.secs = secs; this.time.textContent = `${secs}s`; }
    const frac = Math.round(clamp01(v.seconds / this.total) * 200);
    if (frac !== this.frac) { this.frac = frac; this.bar.style.transform = `scaleX(${frac / 200})`; }
  }
}
