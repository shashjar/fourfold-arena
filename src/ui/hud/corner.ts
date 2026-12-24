// Edge-of-screen HUD pieces: mode header, weather chip, ping / FPS readout and
// the kill feed.

import type { HudWeather, KillFeedEntry, ModeHud, ModeScore, WeatherKind } from '../api';
import { clock, h, markup, setText, toggle } from '../dom';
import { abilityIcon, uiIcon, weatherIcon } from '../icons';

// ---- mode header ------------------------------------------------------------

interface ScoreChip { el: HTMLElement; label: HTMLElement; value: HTMLElement; l: string; v: string; c: string; f: number }

export class ModeHeader {
  readonly el: HTMLElement;
  private name: HTMLElement;
  private round: HTMLElement;
  private timer: HTMLElement;
  private scoresEl: HTMLElement;
  private obj: HTMLElement;
  private chips: ScoreChip[] = [];
  private on = false;
  private timerText = '';
  private warn = false;
  private timerShown = true;

  constructor() {
    this.name = h('span', 'ff-mode__name');
    this.round = h('span', 'ff-mode__round');
    this.timer = h('span', 'ff-mode__timer');
    this.scoresEl = h('div', 'ff-mode__scores');
    this.obj = h('div', 'ff-mode__obj');
    this.el = h('div', 'ff-mode is-off', h('div', 'ff-mode__head', this.name, this.round, this.timer), this.scoresEl, this.obj);
  }

  set(m: ModeHud | null): void {
    const on = m !== null && m.phase !== 'starting';
    if (on !== this.on) {
      this.on = on;
      toggle(this.el, 'is-off', !on);
    }
    if (!m || !on) return;
    setText(this.name, m.name);
    const round = m.round ?? '';
    setText(this.round, round);
    this.round.hidden = round === '';
    const showTimer = m.timer !== null;
    if (showTimer !== this.timerShown) { this.timerShown = showTimer; this.timer.hidden = !showTimer; }
    if (m.timer !== null) {
      const text = clock(m.timer);
      if (text !== this.timerText) { this.timerText = text; this.timer.textContent = text; }
      const warn = m.phase === 'live' && m.timer <= 10;
      if (warn !== this.warn) { this.warn = warn; toggle(this.timer, 'is-warn', warn); }
    }
    this.setScores(m.scores);
    setText(this.obj, m.objective);
  }

  private setScores(scores: ModeScore[]): void {
    const n = Math.min(6, scores.length);
    while (this.chips.length < n) {
      const label = h('span');
      const value = h('b');
      const el = h('div', 'ff-mscore', h('i'), label, value, markup('span', 'ff-i', uiIcon('crown')));
      this.scoresEl.append(el);
      this.chips.push({ el, label, value, l: '', v: '', c: '', f: -1 });
    }
    for (let i = 0; i < this.chips.length; i++) {
      const chip = this.chips[i];
      if (i >= n) { if (chip.f !== -2) { chip.f = -2; chip.el.hidden = true; } continue; }
      const s = scores[i];
      const f = (s.me ? 1 : 0) | (s.lead ? 2 : 0);
      if (chip.f !== f) {
        chip.f = f;
        chip.el.hidden = false;
        chip.el.className = `ff-mscore${s.me ? ' is-me' : ''}${s.lead ? ' is-lead' : ''}`;
      }
      if (s.label !== chip.l) { chip.l = s.label; chip.label.textContent = s.label; }
      if (s.value !== chip.v) { chip.v = s.value; chip.value.textContent = s.value; }
      const c = s.color ?? '';
      if (c !== chip.c) { chip.c = c; if (c) chip.el.style.setProperty('--c', c); else chip.el.style.removeProperty('--c'); }
    }
  }
}

// ---- weather ----------------------------------------------------------------

export class WeatherChip {
  readonly el: HTMLElement;
  private ico: HTMLElement;
  private tag: HTMLElement;
  private name: HTMLElement;
  private time: HTMLElement;
  private kind: WeatherKind | '' = '';
  private state = -1;
  private timeText = '';

  constructor() {
    this.ico = h('span', 'ff-weather__ico');
    this.tag = h('small', null, '');
    this.name = h('span', null, '');
    this.time = h('span', 'ff-weather__t', '');
    this.el = h('div', 'ff-weather', this.ico, this.tag, this.name, this.time);
  }

  set(w: HudWeather | null): void {
    const state = !w ? 0 : w.incoming ? 1 : 2;
    if (state !== this.state) {
      this.state = state;
      toggle(this.el, 'is-on', state !== 0);
      toggle(this.el, 'is-incoming', state === 1);
      this.tag.textContent = state === 1 ? 'Incoming' : '';
      this.tag.hidden = state !== 1;
    }
    if (!w) return;
    if (w.kind !== this.kind) { this.kind = w.kind; this.ico.innerHTML = weatherIcon(w.kind); }
    setText(this.name, w.name);
    const t = clock(w.seconds);
    if (t !== this.timeText) { this.timeText = t; this.time.textContent = t; }
  }
}

// ---- ping / fps -------------------------------------------------------------

export class NetReadout {
  readonly el: HTMLElement;
  private pingEl: HTMLElement;
  private pingVal: HTMLElement;
  private fpsEl: HTMLElement;
  private fpsVal: HTMLElement;
  private ping = NaN;
  private fps = NaN;
  private showFps: boolean | null = null;

  constructor() {
    this.pingVal = h('b', null, '');
    this.pingEl = h('span', null, this.pingVal, ' ms');
    this.fpsVal = h('b', null, '');
    this.fpsEl = h('span', null, this.fpsVal, ' fps');
    this.el = h('div', 'ff-net', this.fpsEl, this.pingEl);
  }

  set(ping: number, fps: number, showFps: boolean): void {
    if (showFps !== this.showFps) { this.showFps = showFps; this.fpsEl.hidden = !showFps; }
    const p = ping < 0 ? -1 : Math.round(ping);
    if (p !== this.ping) {
      this.ping = p;
      this.pingEl.hidden = p < 0;
      this.pingVal.textContent = String(p);
      this.pingEl.className = p > 180 ? 'is-bad' : p > 110 ? 'is-mid' : '';
    }
    if (showFps) {
      const f = Math.round(fps);
      if (f !== this.fps) {
        this.fps = f;
        this.fpsVal.textContent = String(f);
        this.fpsEl.className = f < 30 ? 'is-bad' : f < 50 ? 'is-mid' : '';
      }
    }
  }
}

// ---- kill feed --------------------------------------------------------------

const FEED_MAX = 5;
const FEED_LIFE = 6.5;

interface FeedRow { el: HTMLElement; age: number; out: boolean }

export class KillFeed {
  readonly el: HTMLElement;
  private rows: FeedRow[] = [];

  constructor() {
    this.el = h('div', 'ff-feed');
  }

  add(e: KillFeedEntry): void {
    const killer = h('span', 'ff-feed__n', e.killer);
    killer.style.color = e.killerColor;
    const victim = h('span', 'ff-feed__n', e.victim);
    victim.style.color = e.victimColor;
    const el = h('div', e.mine ? 'ff-feed__row is-mine' : 'ff-feed__row',
      e.killer ? killer : null,
      markup('span', 'ff-feed__ico', e.icon ? abilityIcon(e.icon) : uiIcon('skull')),
      victim,
      e.note ? h('span', 'ff-feed__note', e.note) : null);
    this.el.append(el);
    this.rows.push({ el, age: 0, out: false });
    while (this.rows.length > FEED_MAX) this.rows.shift()?.el.remove();
  }

  update(dt: number): void {
    for (let i = this.rows.length - 1; i >= 0; i--) {
      const r = this.rows[i];
      r.age += dt;
      if (!r.out && r.age > FEED_LIFE) { r.out = true; r.el.classList.add('is-out'); }
      if (r.age > FEED_LIFE + 0.45) { r.el.remove(); this.rows.splice(i, 1); }
    }
  }

  clear(): void {
    for (const r of this.rows) r.el.remove();
    this.rows.length = 0;
  }
}
