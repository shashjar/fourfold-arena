// GameUi: the whole 2D interface behind one object. The game pushes state in
// through the methods below and listens to UiEvents; nothing here reads game
// objects.

import './css/theme.css';
import './css/hud.css';
import './css/overlays.css';
import './css/screens.css';

import { Emitter } from '../core/events';
import type { Action } from '../core/input';
import type { FighterDef, Slot } from '../sim/types';
import {
  EMOTES, PINGS,
  type AwardsData, type BannerTone, type ConfirmOptions, type DamageNumberKind, type HitMarkerKind, type HudState,
  type KillFeedEntry, type ModeHud, type Nameplate, type RoomInfo, type RosterRow, type ScreenId, type SongbookData,
  type StatusKind, type ToastKind, type UiDeps, type UiEvents, type VoteState,
} from './api';
import type { UiCtx } from './ctx';
import { copyText, h, reducedMotion } from './dom';
import type { ScreenView, UiHost } from './host';
import { Hud } from './hud/index';
import { pingIcon, uiIcon, type UiIconId } from './icons';
import { Chat } from './overlays/chat';
import { ConfirmDialog } from './overlays/confirm';
import { Banner, PlaceToast, StartBanner, Toasts } from './overlays/notices';
import { Scoreboard } from './overlays/scoreboard';
import { VoteStones } from './overlays/vote';
import { Wheel } from './overlays/wheel';
import { AwardsScreen } from './screens/awards';
import { FightersScreen } from './screens/fighters';
import { HelpScreen } from './screens/help';
import { ErrorScreen, LoadingScreen } from './screens/loading';
import { PauseScreen } from './screens/pause';
import { SettingsScreen } from './screens/settings';
import { SongbookScreen } from './screens/songbook';
import { TitleScreen } from './screens/title';

/** A scoreboard key released faster than this pins the board open. */
const TAP_SECONDS = 0.22;
/** The ping key held longer than this opens the ping wheel. */
/** Below this many pixels per unit (a window shorter than about 670 px) the compact layout applies. */
const COMPACT_BELOW = 6.7;
const PING_HOLD_SECONDS = 0.18;

const EMOTE_ICONS: UiIconId[] = ['emoteBow', 'emoteCheer', 'emoteLaugh', 'emoteTaunt', 'emoteSit', 'emoteWave'];

/** True while the key is going into a text box (sliders and toggles are inputs too, but take no text). */
const isTextField = (t: EventTarget | null): boolean =>
  t instanceof HTMLTextAreaElement
  || (t instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button'].includes(t.type))
  || (t instanceof HTMLElement && t.isContentEditable);

export class GameUi extends Emitter<UiEvents> implements UiHost {
  /** The element that holds the whole interface (a child of the root passed in). */
  readonly el: HTMLElement;
  readonly ctx: UiCtx;

  private hud: Hud;
  private overlays: HTMLElement;
  private toasts = new Toasts();
  private topBusy = false;
  private bannerView = new Banner();
  private startBanner = new StartBanner();
  private place = new PlaceToast();
  private chat: Chat;
  private emoteWheel: Wheel;
  private pingWheel: Wheel;
  private scoreboard: Scoreboard;
  private voteView: VoteStones;
  private dialog: ConfirmDialog;

  private titleScreen: TitleScreen;
  private fightersScreen: FightersScreen;
  private settingsScreen: SettingsScreen;
  private loadingScreen: LoadingScreen;
  private errorScreen: ErrorScreen;
  private awardsScreen: AwardsScreen;
  private songbookScreen: SongbookScreen;
  private screens: Record<ScreenId, ScreenView>;
  private stack: ScreenId[] = [];

  private _room: RoomInfo | null = null;
  private _mode: ModeHud | null = null;
  private _roster: readonly RosterRow[] = [];
  private _me = -1;
  private _isHost = false;
  private _playable: readonly FighterDef[] = [];
  private _selected = '';
  private modeSig = '';

  private scoreDownAt = -1;
  private pingDown = false;
  private pingHeld = 0;
  private clock = 0;
  private disposers: (() => void)[] = [];
  private observer: ResizeObserver | null = null;

  constructor(root: HTMLElement, deps: UiDeps) {
    super();
    this.ctx = { settings: deps.settings, input: deps.input, fighters: new Map(), u: 7.2, width: 1280, height: 720, reduced: reducedMotion() };

    this.hud = new Hud(this.ctx);
    this.chat = new Chat((text) => this.emit('chat', { text }), () => { /* capture state is read through the getters */ });
    this.emoteWheel = new Wheel(this.ctx, EMOTES.map((e, i) => ({ label: e.label, icon: uiIcon(EMOTE_ICONS[i]) })), 'Emotes');
    this.pingWheel = new Wheel(this.ctx, PINGS.map((p) => ({ label: p.label, icon: pingIcon(p.kind) })), 'Ping');
    this.scoreboard = new Scoreboard(this);
    this.voteView = new VoteStones((index) => this.emit('vote', { index }));
    this.dialog = new ConfirmDialog(() => { /* capture state is read through the getters */ });

    this.titleScreen = new TitleScreen(this);
    this.fightersScreen = new FightersScreen(this);
    this.settingsScreen = new SettingsScreen(this);
    this.loadingScreen = new LoadingScreen();
    this.errorScreen = new ErrorScreen(this);
    this.awardsScreen = new AwardsScreen(this);
    this.songbookScreen = new SongbookScreen(this);
    this.screens = {
      title: this.titleScreen,
      fighters: this.fightersScreen,
      settings: this.settingsScreen,
      help: new HelpScreen(this),
      pause: new PauseScreen(this),
      songbook: this.songbookScreen,
      loading: this.loadingScreen,
      error: this.errorScreen,
      awards: this.awardsScreen,
    };

    // Bottom to top: effects, world-anchored widgets, HUD, announcements,
    // scoreboard, screens, toasts, dialog.
    this.overlays = h('div', 'ff-layer ff-overlays',
      this.place.el, this.bannerView.el, this.startBanner.el, this.voteView.el, this.chat.el, this.emoteWheel.el, this.pingWheel.el);
    const screens = h('div', 'ff-layer ff-screens');
    for (const id of Object.keys(this.screens) as ScreenId[]) screens.append(this.screens[id].el);
    this.el = h('div', 'ff-ui',
      this.hud.fxEl, this.hud.worldEl, this.hud.el, this.overlays, this.scoreboard.el, screens, this.toasts.el, this.dialog.el);
    this.el.dataset.screen = 'hud';
    root.append(this.el);

    this.measure();
    if (typeof ResizeObserver === 'function') {
      this.observer = new ResizeObserver(() => this.measure());
      this.observer.observe(this.el);
    }
    const onResize = (): void => this.measure();
    window.addEventListener('resize', onResize);
    this.disposers.push(() => window.removeEventListener('resize', onResize));

    window.addEventListener('keydown', this.onKeyDown, true);
    this.disposers.push(() => window.removeEventListener('keydown', this.onKeyDown, true));

    if (typeof matchMedia === 'function') {
      const mq = matchMedia('(prefers-reduced-motion: reduce)');
      const onMq = (): void => { this.ctx.reduced = mq.matches; };
      mq.addEventListener('change', onMq);
      this.disposers.push(() => mq.removeEventListener('change', onMq));
    }

    if (deps.hotkeys !== false) {
      this.disposers.push(deps.input.on('action', ({ action, down }) => this.onAction(action, down)));
    }
    this.disposers.push(deps.input.on('lockchange', ({ locked }) => {
      // Losing the pointer mid-hold would leave a wheel hanging open.
      if (!locked) this.cancelHolds();
    }));
  }

  // ---- screens ---------------------------------------------------------------

  /** The visible screen, or null when only the HUD shows. */
  get screen(): ScreenId | null { return this.stack.length ? this.stack[this.stack.length - 1] : null; }

  /** True when the interface needs a free mouse cursor: the game should release pointer lock. */
  get wantsPointer(): boolean { return this.stack.length > 0 || this.scoreboard.pinned || this.dialog.isOpen; }

  /** True when gameplay input should be ignored (a screen, dialog, pinned scoreboard or the chat line is open). */
  get capturesInput(): boolean { return this.wantsPointer || this.chat.isOpen; }

  /** True while a radial wheel is open: mouse movement picks a segment, so the camera should hold still. */
  get capturesLook(): boolean { return this.emoteWheel.isOpen || this.pingWheel.isOpen; }

  /** Shows a screen, replacing whatever is open. null returns to the HUD. */
  show(screen: ScreenId | null): void {
    if (screen === 'loading' && this.screen !== 'loading') this.loadingScreen.reset();
    this.setStack(screen ? [screen] : []);
  }

  /** Opens a screen on top of the current one; Back returns to it. */
  open(screen: ScreenId): void {
    if (this.screen === screen) return;
    this.setStack([...this.stack.filter((s) => s !== screen), screen]);
  }

  /** Leaves the current screen: back to the one beneath it, or to the HUD. */
  back(): void {
    const top = this.screen;
    if (!top) return;
    this.setStack(this.stack.slice(0, -1));
    if (this.stack.length === 0) {
      if (top === 'pause') this.emit('resume', undefined);
      this.emit('closeScreen', { screen: top });
    }
  }

  private setStack(next: ScreenId[]): void {
    const prev = this.screen;
    this.stack = next;
    const top = this.screen;
    if (prev === top) return;
    if (prev) {
      const view = this.screens[prev];
      view.leave?.();
      view.el.classList.remove('is-open');
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.el.contains(active)) active.blur();
    if (top) {
      this.chat.close();
      this.cancelHolds();
      this.scoreboard.hide();
      const view = this.screens[top];
      view.enter?.();
      view.el.classList.add('is-open');
    }
    this.hud.setSuppressed(top !== null);
    this.overlays.classList.toggle('is-covered', top !== null);
    this.el.dataset.screen = top ?? 'hud';
    this.emit('screen', { screen: top });
  }

  // ---- state in ---------------------------------------------------------------

  /** Fighter definitions (hidden ones are kept for lookups but not offered) and the current pick. */
  setFighters(defs: FighterDef[], selectedId: string): void {
    this.ctx.fighters = new Map(defs.map((d) => [d.id, d]));
    this._playable = defs.filter((d) => !d.hidden);
    this._selected = selectedId;
    this.hud.fightersChanged();
    this.fightersScreen.invalidate();
    this.titleScreen.refresh();
    this.scoreboard.fightersChanged();
    if (this.screen === 'fighters') this.fightersScreen.enter();
  }

  /** Per-frame HUD state. Cheap: every widget compares before it touches the DOM. */
  setHud(state: HudState): void { this.hud.set(state); }

  setRoster(rows: RosterRow[], me: number, isHost: boolean): void {
    this._roster = rows;
    this._me = me;
    this._isHost = isHost;
    this.scoreboard.invalidate();
  }

  setRoom(info: RoomInfo | null): void {
    this._room = info;
    this.scoreboard.invalidate();
    if (this.screen === 'pause') this.screens.pause.enter?.();
  }

  /** Mode header, start banner and launcher state. Safe to call every frame. */
  setMode(info: ModeHud | null): void {
    this._mode = info;
    this.hud.setMode(info);
    this.startBanner.set(info);
    const sig = info ? `${info.mode}|${info.phase}|${info.name}` : '';
    if (sig !== this.modeSig) {
      this.modeSig = sig;
      this.scoreboard.invalidate();
    }
  }

  /** Vote stones after a match; null hides them. Number keys 1–3 and clicks emit `vote`. */
  setVote(state: VoteState | null): void { this.voteView.set(state); }

  /** Connection progress or an error on the title screen. 'busy' disables the play buttons. */
  setStatus(text: string, kind: StatusKind = 'info'): void { this.titleScreen.setStatus(text, kind); }

  /** Room code carried by the page URL: the Join button becomes "Join CODE". */
  setJoinCode(code: string | null): void { this.titleScreen.setJoinCode(code); }

  setLoading(step: string, progress: number): void { this.loadingScreen.set(step, progress); }

  /** Shows the fatal error screen. */
  showError(title: string, detail: string): void {
    this.errorScreen.set(title, detail);
    this.show('error');
  }

  /** Starts the award ceremony. */
  showAwards(data: AwardsData): void {
    this.awardsScreen.set(data);
    this.show('awards');
  }

  setSongbook(data: SongbookData): void { this.songbookScreen.set(data); }

  // ---- moments ----------------------------------------------------------------

  hitMarker(kind: HitMarkerKind): void { this.hud.hitMarker(kind); }

  /** A hit arrived from `angleRadians` (clockwise from straight ahead); strength 0–1. */
  damageFrom(angleRadians: number, strength: number): void { this.hud.damageFrom(angleRadians, strength); }

  damageNumber(x: number, y: number, amount: number, kind: DamageNumberKind = 'normal', label?: string): void {
    this.hud.damageNumber(x, y, amount, kind, label);
  }

  setNameplates(plates: Nameplate[]): void { this.hud.setNameplates(plates); }

  killFeed(entry: KillFeedEntry): void { this.hud.killFeed(entry); }

  /** Shakes an ability tile that was pressed but could not be used. */
  abilityDenied(slot: Slot): void { this.hud.abilityDenied(slot); }

  placeToast(title: string, subtitle?: string): void { this.place.show(title, subtitle); }

  toast(text: string, kind: ToastKind = 'info'): void { this.toasts.add(text, kind); }

  banner(title: string, subtitle?: string, seconds?: number, tone: BannerTone = 'neutral'): void {
    this.bannerView.show(title, subtitle, seconds, tone);
  }

  /** A chat line. An empty `from` makes it a system line. */
  chatMessage(from: string, text: string, color?: string): void { this.chat.message(from, text, color); }

  confirm(opts: ConfirmOptions): Promise<boolean> { return this.dialog.ask(opts); }

  // ---- manual drivers (what the hotkeys do) -------------------------------------

  openChat(): void {
    if (this.screen === null && !this.dialog.isOpen) {
      this.cancelHolds();
      this.chat.open();
    }
  }

  /** Opens the scoreboard (pinned = with the mouse free) or closes it. */
  setScoreboard(open: boolean, pinned = false): void {
    if (open && this.screen === null) this.scoreboard.show(pinned);
    else this.scoreboard.hide();
  }

  /** Opens a radial wheel. Closing with `choose` emits the highlighted entry. */
  setWheel(kind: 'emote' | 'ping' | null, choose = true): void {
    if (kind !== 'emote' && this.emoteWheel.isOpen) {
      const i = this.emoteWheel.close();
      if (choose && i >= 0) this.emit('emote', { index: i });
    }
    if (kind !== 'ping' && this.pingWheel.isOpen) {
      const i = this.pingWheel.close();
      if (choose && i >= 0) this.emit('ping', { kind: PINGS[i].kind });
    }
    if (kind && this.screen === null && !this.chat.isOpen) (kind === 'emote' ? this.emoteWheel : this.pingWheel).open();
    this.overlays.classList.toggle('has-wheel', this.emoteWheel.isOpen || this.pingWheel.isOpen);
  }

  // ---- frame ------------------------------------------------------------------

  update(dt: number): void {
    this.clock += dt;
    this.hud.update(dt);
    this.toasts.update(dt);
    this.bannerView.update(dt);
    // The start card and the vote stones take the top-centre strip from the mode header,
    // and any banner there takes it from the place name.
    const topBusy = this.startBanner.active || this.voteView.active;
    if (topBusy !== this.topBusy) {
      this.topBusy = topBusy;
      this.el.classList.toggle('is-topbusy', topBusy);
    }
    this.place.update(dt, topBusy || this.bannerView.active);
    this.chat.update(dt);
    if (this.pingDown) {
      this.pingHeld += dt;
      if (this.pingHeld >= PING_HOLD_SECONDS && !this.pingWheel.isOpen) this.setWheel('ping');
    }
    const top = this.screen;
    if (top) this.screens[top].update?.(dt);
  }

  destroy(): void {
    for (const d of this.disposers) d();
    this.disposers = [];
    this.observer?.disconnect();
    this.observer = null;
    this.cancelHolds();
    this.clear();
    this.el.remove();
  }

  // ---- UiHost -------------------------------------------------------------------

  override emit<K extends keyof UiEvents>(type: K, payload: UiEvents[K]): void {
    if (type === 'pickFighter') {
      // Show the pick at once; the game confirms it with setFighters.
      this._selected = (payload as UiEvents['pickFighter']).id;
      this.titleScreen.refresh();
    }
    super.emit(type, payload);
  }

  openModes(): void {
    this.setStack([]);
    this.scoreboard.show(true);
  }

  copyInvite(): void {
    const room = this._room;
    if (!room) return;
    void copyText(room.link).then((ok) => {
      if (ok) {
        this.toast('Invite link copied', 'good');
        this.emit('copyLink', undefined);
      } else {
        this.toast(`Could not reach the clipboard. Room code: ${room.code}`, 'warn');
      }
    });
  }

  keysChanged(): void {
    this.hud.refreshKeys();
    this.scoreboard.invalidate();
  }

  get room(): RoomInfo | null { return this._room; }
  get mode(): ModeHud | null { return this._mode; }
  get roster(): readonly RosterRow[] { return this._roster; }
  get me(): number { return this._me; }
  get isHost(): boolean { return this._isHost; }
  get playable(): readonly FighterDef[] { return this._playable; }
  get selectedFighter(): string { return this._selected; }
  get onTitle(): boolean { return this.stack[0] === 'title'; }

  // ---- internals ----------------------------------------------------------------

  private measure(): void {
    const r = this.el.getBoundingClientRect();
    const w = r.width || window.innerWidth, hgt = r.height || window.innerHeight;
    const u = Math.min(hgt / 100, w / 177.78);
    if (Math.abs(u - this.ctx.u) < 0.001 && w === this.ctx.width && hgt === this.ctx.height) return;
    this.ctx.u = u;
    this.ctx.width = w;
    this.ctx.height = hgt;
    this.el.style.setProperty('--u', `${u.toFixed(3)}px`);
    // Text has pixel floors, so in a small window it is large against the layout; the stylesheet
    // drops secondary copy there rather than letting panels overflow.
    this.el.classList.toggle('is-compact', u < COMPACT_BELOW);
    this.hud.resized();
  }

  private cancelHolds(): void {
    this.pingDown = false;
    this.scoreDownAt = -1;
    this.setWheel(null, false);
    if (this.scoreboard.isOpen && !this.scoreboard.pinned) this.scoreboard.hide();
  }

  private bound(action: Action, code: string): boolean {
    return this.ctx.input.bindings[action].includes(code);
  }

  /**
   * Keys that belong to the interface are taken here, in the capture phase,
   * so the game's Input never sees them.
   */
  private onKeyDown = (e: KeyboardEvent): void => {
    const typing = isTextField(e.target);
    const menuKey = e.code === 'Escape' || (!typing && this.bound('menu', e.code));

    if (this.dialog.isOpen) {
      if (menuKey && !e.repeat) this.dialog.key('Escape');
      e.stopPropagation();
      return;
    }

    const top = this.screen;
    if (top) {
      const view = this.screens[top];
      // Screens own the keyboard: nothing reaches gameplay while one is open.
      e.stopPropagation();
      if (e.repeat) return;
      if (view.key?.(e)) { e.preventDefault(); return; }
      if (menuKey) {
        e.preventDefault();
        if (view.closable !== false) this.back();
      } else if (top === 'fighters' && !typing && this.bound('swapFighter', e.code) && this.stack.length === 1) {
        this.back();
      }
      return;
    }

    if (this.chat.isOpen || e.repeat) return;

    if (this.scoreboard.pinned) {
      if (menuKey || this.bound('scoreboard', e.code)) {
        e.preventDefault();
        e.stopPropagation();
        this.scoreboard.hide();
      }
      return;
    }

    if (menuKey && this.capturesLook) {
      e.stopPropagation();
      this.setWheel(null, false);
      this.pingDown = false;
      return;
    }

    if (this.voteView.active && /^(Digit|Numpad)[1-9]$/.test(e.code)) {
      const index = Number(e.code.slice(-1)) - 1;
      if (index < this.voteView.count) this.emit('vote', { index });
    }
  };

  private onAction(action: Action, down: boolean): void {
    if (this.dialog.isOpen || this.screen !== null) {
      // Releases still have to close whatever a hold opened.
      if (!down) this.cancelHolds();
      return;
    }
    switch (action) {
      case 'menu':
        if (down && !this.chat.isOpen) {
          if (this.scoreboard.pinned) this.scoreboard.hide();
          else this.open('pause');
        }
        break;
      case 'scoreboard':
        if (down) {
          if (this.scoreboard.pinned) { this.scoreboard.hide(); this.scoreDownAt = -1; }
          else if (!this.chat.isOpen) { this.scoreboard.show(false); this.scoreDownAt = this.clock; }
        } else if (this.scoreDownAt >= 0) {
          const tapped = this.clock - this.scoreDownAt < TAP_SECONDS;
          this.scoreDownAt = -1;
          if (tapped) this.scoreboard.show(true);
          else this.scoreboard.hide();
        }
        break;
      case 'emote':
        if (down) { if (!this.chat.isOpen && !this.scoreboard.pinned) this.setWheel('emote'); }
        else if (this.emoteWheel.isOpen) this.setWheel(null);
        break;
      case 'ping':
        if (down) {
          if (!this.chat.isOpen && !this.scoreboard.pinned) { this.pingDown = true; this.pingHeld = 0; }
        } else if (this.pingDown) {
          this.pingDown = false;
          if (this.pingWheel.isOpen) this.setWheel(null);
          else this.emit('ping', { kind: 'here' });
        }
        break;
      case 'chat':
        if (down && !this.scoreboard.pinned) this.openChat();
        break;
      case 'swapFighter':
        if (down && !this.chat.isOpen) this.open('fighters');
        break;
      default:
        break;
    }
  }
}
