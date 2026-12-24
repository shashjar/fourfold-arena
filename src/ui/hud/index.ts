// The HUD: assembles the widgets and fans the per-frame state out to them.
// Every widget diffs against what it already shows, so pushing the same state
// again costs comparisons only.

import type { DamageNumberKind, HitMarkerKind, HudState, KillFeedEntry, ModeHud, Nameplate } from '../api';
import type { Slot } from '../../sim/types';
import type { UiCtx } from '../ctx';
import { h, play, toggle } from '../dom';
import { AbilityBar } from './abilities';
import { Compass } from './compass';
import { KillFeed, ModeHeader, NetReadout, WeatherChip } from './corner';
import { FxLayers } from './fx';
import { InteractPrompt, RespawnPrompt, SpectateBar, TutorialPrompt } from './prompts';
import { Reticle } from './reticle';
import { Vitals } from './vitals';
import { DamageNumbers, Nameplates } from './world';

export class Hud {
  /** Effect layers (bottom of the stack). */
  readonly fxEl: HTMLElement;
  /** Name plates and damage numbers. */
  readonly worldEl: HTMLElement;
  /** Everything else. */
  readonly el: HTMLElement;

  private fx = new FxLayers();
  private plates = new Nameplates();
  private numbers: DamageNumbers;
  private reticle = new Reticle();
  private vitals: Vitals;
  private bar: AbilityBar;
  private compass: Compass;
  private mode = new ModeHeader();
  private weather = new WeatherChip();
  private net = new NetReadout();
  private feed = new KillFeed();
  private interact: InteractPrompt;
  private tutorial = new TutorialPrompt();
  private respawn = new RespawnPrompt();
  private spectate: SpectateBar;
  private combat: HTMLElement;

  private visible: boolean | null = null;
  private down: boolean | null = null;
  /** Screens that cover the world hide the HUD regardless of the pushed state. */
  private suppressed = false;
  private lastVisible = true;

  constructor(private ctx: UiCtx) {
    this.numbers = new DamageNumbers(ctx);
    this.vitals = new Vitals(ctx);
    this.bar = new AbilityBar(ctx);
    this.compass = new Compass(ctx);
    this.interact = new InteractPrompt(ctx);
    this.spectate = new SpectateBar(ctx);

    this.fxEl = this.fx.el;
    this.worldEl = h('div', 'ff-layer', this.plates.el, this.numbers.el);
    this.combat = h('div', 'ff-hud__combat',
      this.reticle.arcsEl, this.reticle.el, this.vitals.el, this.bar.el, this.bar.call, this.interact.el, this.tutorial.el);
    this.el = h('div', 'ff-hud is-hidden',
      this.compass.el, this.mode.el, this.weather.el, this.net.el, this.feed.el,
      this.combat, this.respawn.el, this.spectate.el);
  }

  set(s: HudState): void {
    this.lastVisible = s.visible;
    this.applyVisible();
    this.fx.set(s.fx);
    if (!s.visible || this.suppressed) return;
    const down = s.respawn !== null || s.spectate !== null;
    if (down !== this.down) {
      this.down = down;
      toggle(this.el, 'is-down', down);
    }
    this.reticle.set(s.crosshair);
    this.vitals.set(s);
    this.bar.set(s);
    this.compass.set(s.heading, s.markers);
    this.weather.set(s.weather);
    this.net.set(s.ping, s.fps, this.ctx.settings.get('showFps'));
    this.interact.set(down ? null : s.interact);
    this.tutorial.set(down ? null : s.tutorial);
    this.respawn.set(s.spectate ? null : s.respawn);
    this.spectate.set(s.spectate);
  }

  private applyVisible(): void {
    const v = this.lastVisible && !this.suppressed;
    if (v === this.visible) return;
    this.visible = v;
    toggle(this.el, 'is-hidden', !v);
    this.worldEl.style.visibility = v ? '' : 'hidden';
  }

  setSuppressed(on: boolean): void {
    this.suppressed = on;
    this.applyVisible();
  }

  setMode(m: ModeHud | null): void { this.mode.set(m); }
  setNameplates(p: Nameplate[]): void { this.plates.set(p); }
  hitMarker(kind: HitMarkerKind): void { this.reticle.hit(kind); }
  damageNumber(x: number, y: number, amount: number, kind: DamageNumberKind, label?: string): void {
    if (this.visible) this.numbers.spawn(x, y, amount, kind, label);
  }
  killFeed(e: KillFeedEntry): void { this.feed.add(e); }
  abilityDenied(slot: Slot): void { this.bar.deny(slot); }

  damageFrom(angle: number, strength: number): void {
    this.reticle.damageFrom(angle, strength);
    // The whole HUD takes the hit: a short shove away from the blow.
    const k = (0.5 + 0.9 * Math.min(1, Math.max(0, strength))) * this.ctx.u;
    const dx = -Math.sin(angle) * k, dy = Math.cos(angle) * k;
    play(this.combat, [{ transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)` }, { transform: 'translate(0, 0)' }], 240);
  }

  /** Fighter definitions were replaced. */
  fightersChanged(): void {
    this.bar.invalidate();
    this.vitals.invalidate();
    this.spectate.invalidate();
  }

  /** Key bindings changed. */
  refreshKeys(): void {
    this.bar.refreshKeys();
    this.interact.refreshKeys();
    this.spectate.refreshKeys();
  }

  resized(): void { this.compass.resized(); }

  update(dt: number): void {
    this.reticle.update(dt);
    this.vitals.update(dt);
    this.bar.update(dt);
    this.feed.update(dt);
  }
}
