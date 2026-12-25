// The game: boots every subsystem, shows the title, opens or joins a room, and runs the play loop.

import * as THREE from 'three';
import { AudioEngine } from '../audio';
import { Input } from '../core/input';
import { GameLoop } from '../core/loop';
import { v3, type Vec3 } from '../core/math';
import { SettingsStore, type Quality, type Settings } from '../core/settings';
import { PUBLIC_ROOMS, Session, createTransport, makeRoomCode, quickPlay, roomFromUrl, toNetError, urlForRoom } from '../net';
import { Environment } from '../render/environment';
import { GameRenderer } from '../render/renderer';
import { MoveMode } from '../sim/physics/api';
import { Vfx } from '../render/vfx';
import type { SimFighter } from '../sim';
import { CharacterController, CollisionWorld } from '../sim/physics';
import { fighterDef, hasFighter, playableFighters } from '../sim/registry';
import { Status, type Slot } from '../sim/types';
import {
  GameUi, fighterTextColor, type CompassMarker, type DamageNumberKind, type HitMarkerKind, type HudFx, type HudPrompt, type HudRespawn,
  type KillFeedEntry, type ModeId, type PingKind,
} from '../ui';
import type { WorldData } from '../world/api';
import { generateWorld } from '../world/gen';
import { WorldQuery } from '../world/query';
import { WorldView } from '../world/render/worldview';
import { FpCamera, type CameraFrame } from './camera';
import { loadContent } from './content';
import { Explore } from './explore';
import { HudBuilder, bearingTo, rosterRows, type HudFrame } from './hud';
import { PlayerIntent } from './intent';
import { Match } from './match/match';
import { createBots, createCombatView, GAME_MODES, type CombatLike } from './presentation';
import { PropView } from './props';
import { WorldFx } from './worldfx';

const APP_VERSION = 'fa-1';
const WORLD_SEED = 1;
/** Set once the player has picked a graphics quality themselves. */
const QUALITY_CHOSEN_KEY = 'fourfold.qualityChosen';
const EYE_DEAD_LIFT = 0.4;
/** While burrowed the view rides this far above the ground he is travelling under (there is nothing to see below it). */
const EYE_BURROW = 0.5;
const TIPS = [
  'Tap guard just before a hit lands to Turn it back.',
  'Heavy attacks break a guard. Guarding costs Breath.',
  'Wet things freeze, shock and scald. Burning things spread.',
  'At zero Breath your strikes weaken and your guard breaks.',
  'Ring the bells. The island is listening.',
  'Knockback grows as health falls: finish near a ledge.',
];

const CLICK_PROMPT: HudPrompt = { text: 'Click to take control', key: 'Click' };

interface PingMark { id: string; from: number; kind: PingKind; pos: Vec3; until: number }

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

export class Game {
  readonly settings = new SettingsStore();
  readonly input = new Input();
  readonly ui: GameUi;
  readonly audio = new AudioEngine();
  readonly params = new URLSearchParams(location.search);
  gr!: GameRenderer;
  env!: Environment;
  world!: WorldData;
  query!: WorldQuery;
  worldView!: WorldView;
  vfx!: Vfx;
  cam!: FpCamera;
  fx!: WorldFx;
  explore!: Explore;
  readonly intent: PlayerIntent;
  readonly loop: GameLoop;

  session: Session | null = null;
  match: Match | null = null;
  combat: CombatLike | null = null;
  /** Photo mode: HUD and first-person hands hidden. */
  private photo = false;
  /** Automatic step down in quality on a slow machine: see watchFrameRate. */
  private qualityWatch = false;
  private slowFor = 0;
  private matchFor = 0;
  props: PropView | null = null;

  private readonly hud = new HudBuilder();
  private readonly hudFrame: HudFrame = { yaw: 0, fps: 60, ping: -1, fx: {}, markers: [], onEnemy: false, visible: false };
  private readonly screenFx: HudFx = {};
  private readonly camFrame: CameraFrame = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, grounded: true, sliding: false, fov: 95, shakeScale: 1, fovBias: 0 };
  private readonly eyePrev = v3();
  private readonly eyeNow = v3();
  private readonly eye = v3();
  private readonly focus = new THREE.Vector3();
  private readonly tmpV = new THREE.Vector3();
  private readonly aim = v3();
  private readonly pings: PingMark[] = [];
  private readonly offs: (() => void)[] = [];
  private respawn: HudRespawn | null = null;
  private respawnTotal = 0;
  private titleTime = 0;
  private slowAt = 0;
  private rosterDirty = true;
  private modeAt = 0;
  private connecting = false;
  private combatHeat = 0;
  private readonly noLock: boolean;

  constructor(private readonly canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.ui = new GameUi(uiRoot, { settings: this.settings, input: this.input });
    this.intent = new PlayerIntent(this.input);
    this.noLock = this.params.get('nolock') === '1';
    // not under automation: a headless browser draws a frame a second and would always be stepped down
    let chosen = false;
    try { chosen = localStorage.getItem(QUALITY_CHOSEN_KEY) === '1'; } catch { /* private mode */ }
    this.qualityWatch = !chosen && !navigator.webdriver;
    this.loop = new GameLoop({
      fixedUpdate: (dt) => this.fixedUpdate(dt),
      render: (dt, alpha) => this.frame(dt, alpha),
    });
  }

  // =========================================================================
  // Boot
  // =========================================================================

  async boot(): Promise<void> {
    const ui = this.ui;
    const s = this.settings;
    try {
      loadContent();
      // development only: play with the test kit (?testkit=1&fighter=test.brawler) before real kits exist
      if (import.meta.env.DEV && this.params.has('testkit')) await import('../../tests/helpers/kit');
      ui.setFighters(playableFighters(), this.fighterChoice());
      ui.show('loading');
      ui.setLoading('Waking the bells', 0.05);
      await nextFrame();

      this.gr = new GameRenderer(this.canvas, s.get('quality'));
      this.gr.setResolutionScale(s.get('resolutionScale'));
      this.gr.setFov(s.get('fov'));
      this.env = new Environment(this.gr.scene, s.get('quality'));
      this.cam = new FpCamera(this.gr.camera);
      ui.setLoading('Raising the island', 0.2);
      await nextFrame();

      this.world = generateWorld(WORLD_SEED);
      this.query = new WorldQuery(this.world);
      ui.setLoading('Planting reeds and pines', 0.45);
      await nextFrame();

      this.worldView = new WorldView(this.gr, this.env, this.world, this.query);
      ui.setLoading('Tuning the instruments', 0.75);
      await nextFrame();

      this.vfx = new Vfx(this.gr.scene, { quality: s.get('quality'), groundHeight: (x, z) => this.query.heightAt(x, z) });
      this.vfx.onFlash = (strength) => this.env.flash(strength);
      this.fx = new WorldFx(this.env, this.audio, this.world, this.query);
      this.explore = new Explore({
        world: this.world, query: this.query, scene: this.gr.scene, ui, audio: this.audio, vfx: this.vfx, input: this.input, settings: s,
      });
      this.applySettings();
      ui.setLoading('Lighting the lanterns', 0.92);
      await nextFrame();
      this.gr.warmUp();
    } catch (err) {
      console.error(err);
      ui.showError('The island would not wake', err instanceof Error ? err.message : String(err));
      return;
    }

    // development aid for slow headless browsers: ?lite=1 leaves the island undrawn
    if (this.params.has('lite')) this.worldView.group.visible = false;
    this.wire();
    this.input.attach(this.canvas);
    window.addEventListener('resize', () => this.gr.resize());
    this.loop.start();

    const code = roomFromUrl();
    ui.show('title');
    if (code) ui.setJoinCode(code);
    this.fx.setMusic('menu', 0.4);
    // a phone or tablet can load the island but has nothing to play it with
    try {
      if (matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches) {
        ui.setStatus('Fourfold Arena is played with a keyboard and mouse. Open this link on a computer to play.', 'error');
      }
    } catch { /* no matchMedia: say nothing */ }

    const auto = this.params.get('auto');
    const autoName = this.params.get('name') ?? (this.settings.get('playerName') || 'Caller');
    if (auto === 'solo' || auto === 'create' || auto === 'quick') void this.play(auto, autoName);
    else if (auto === 'join' && code) void this.play('join', autoName, code);
    (window as unknown as { __game: Game }).__game = this;
  }

  private fighterChoice(): string {
    const want = this.params.get('fighter') ?? this.settings.get('lastFighter');
    if (want && hasFighter(want) && (!fighterDef(want).hidden || this.params.has('testkit'))) return want;
    const list = playableFighters();
    return list.length > 0 ? list[0].id : '';
  }

  private applySettings(): void {
    const s = this.settings;
    this.audio.setVolumes({ master: s.get('masterVolume'), sfx: s.get('sfxVolume'), music: s.get('musicVolume'), ambience: s.get('ambienceVolume') });
    this.input.invertY = s.get('invertY');
  }

  private wire(): void {
    const ui = this.ui;
    const unlock = (): void => { void this.audio.unlock(); };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);

    this.canvas.addEventListener('click', () => {
      if (this.match && ui.screen === null && !ui.wantsPointer) this.input.requestLock();
    });
    this.input.on('lockchange', ({ locked }) => {
      if (!locked && this.match && ui.screen === null && !ui.wantsPointer && !document.hidden) ui.open('pause');
    });

    // a stray Ctrl+W or back gesture in the middle of a fight should ask first
    window.addEventListener('beforeunload', (e) => {
      if (!this.session || this.noLock) return;
      e.preventDefault();
      e.returnValue = '';
    });

    ui.on('play', ({ how, name, code }) => { void this.play(how, name, code); });
    ui.on('pickFighter', ({ id }) => {
      if (!hasFighter(id)) return;
      this.settings.set('lastFighter', id);
      this.match?.pickFighter(id);
      ui.setFighters(playableFighters(), id);
    });
    // closing any screen back to the game (Resume included) takes the pointer again
    ui.on('closeScreen', () => { if (this.match) this.input.requestLock(); });
    ui.on('leave', () => this.leaveRoom());
    ui.on('startMode', ({ mode }) => this.match?.ask('mode', mode));
    ui.on('stopMode', () => this.match?.ask('stop'));
    ui.on('addBot', () => this.match?.ask('addBot'));
    ui.on('removeBot', () => this.match?.ask('removeBot'));
    ui.on('kick', ({ id }) => this.session?.kick(id));
    ui.on('chat', ({ text }) => this.match?.chat(text));
    ui.on('emote', ({ index }) => this.match?.emote(index));
    ui.on('ping', ({ kind }) => {
      const m = this.match;
      const me = m?.me;
      if (m && me) m.ping(kind, m.sim.aimPoint(me, 120, this.aim));
    });
    ui.on('retry', () => location.reload());
    ui.on('settingsChanged', ({ key }) => {
      // a quality the player picked is theirs: never second-guess it
      if (key === 'quality') { try { localStorage.setItem(QUALITY_CHOSEN_KEY, '1'); } catch { /* private mode */ } this.qualityWatch = false; }
      this.onSetting(key);
    });
  }

  /**
   * A machine that cannot hold a playable frame rate at the default quality is moved down a level, once per level,
   * and told so. Only until the player has picked a quality themselves.
   */
  private watchFrameRate(dt: number, inMatch: boolean): void {
    if (!this.qualityWatch || !inMatch || document.hidden || this.ui.screen !== null) { this.slowFor = 0; return; }
    this.matchFor += dt;
    if (this.matchFor < 6) return; // shaders and the island are still warming up
    if (this.loop.fps < 27) this.slowFor += dt; else this.slowFor = Math.max(0, this.slowFor - dt * 2);
    if (this.slowFor < 5) return;
    const q = this.settings.get('quality');
    if (q === 'low') { this.qualityWatch = false; return; }
    const next: Quality = q === 'high' ? 'medium' : 'low';
    this.settings.set('quality', next);
    this.onSetting('quality');
    this.ui.toast(`Frame rate was low, so graphics are now on ${next === 'low' ? 'Low' : 'Medium'}. You can change this in Settings.`);
    this.slowFor = 0;
    this.matchFor = 0;
  }

  private onSetting(key: keyof Settings | 'bindings'): void {
    const s = this.settings;
    switch (key) {
      case 'quality': {
        const q = s.get('quality');
        this.gr.setQuality(q);
        this.env.setQuality?.(q);
        this.worldView.setQuality(q);
        this.vfx.setQuality(q);
        this.combat?.setQuality(q);
        break;
      }
      case 'resolutionScale': this.gr.setResolutionScale(s.get('resolutionScale')); break;
      case 'fov': this.gr.setFov(s.get('fov')); break;
      case 'playerName': this.session?.updateSelf({ name: s.get('playerName') }); break;
      default: this.applySettings();
    }
  }

  // =========================================================================
  // Rooms
  // =========================================================================

  private async play(how: 'create' | 'join' | 'quick' | 'solo', name: string, code?: string): Promise<void> {
    if (this.connecting || this.session) return;
    const fighter = this.fighterChoice();
    if (!fighter) { this.ui.setStatus('No fighters are installed in this build.', 'error'); return; }
    this.connecting = true;
    void this.audio.unlock();
    const me = { name: (name || 'Caller').slice(0, 20), fighter };
    const opts = { appVersion: APP_VERSION };
    const ui = this.ui;
    try {
      let session: Session;
      if (how === 'solo') {
        ui.setStatus('Stepping onto the island…', 'busy');
        session = await Session.host(makeRoomCode(), me, createTransport('loopback'), opts);
      } else if (how === 'create') {
        ui.setStatus('Opening a room…', 'busy');
        session = await Session.host(makeRoomCode(), me, createTransport(), opts);
      } else if (how === 'join') {
        ui.setStatus('Finding the room…', 'busy');
        session = await Session.join((code ?? '').trim(), me, createTransport(), opts);
      } else {
        ui.setStatus('Looking for a public room…', 'busy');
        session = await quickPlay(me, opts);
      }
      this.enterRoom(session, how === 'solo');
    } catch (err) {
      const e = toNetError(err);
      console.warn('[game] could not start', e.code, e.message);
      const text: Record<string, string> = {
        'no-host': 'Nobody is in that room. Check the code, or create a room and share its link.',
        'room-full': 'That room is full (eight Callers).',
        'room-taken': 'That room code is already in use. Try again.',
        'broker-unreachable': 'Could not reach the matchmaking service. Check your connection, or play solo.',
        'version-mismatch': 'That room runs a different version of the game. Reload the page.',
        timeout: 'The room did not answer in time. Try again.',
      };
      ui.setStatus(text[e.code] ?? `Could not connect (${e.message}).`, 'error');
    } finally {
      this.connecting = false;
    }
  }

  private enterRoom(session: Session, solo: boolean): void {
    const ui = this.ui;
    this.session = session;
    const col = new CollisionWorld(this.query, this.world.colliders);
    const ctl = new CharacterController(col);
    const match = new Match({
      world: this.query, col, ctl, session, modes: GAME_MODES, seed: (Math.random() * 0x7fffffff) | 0,
      bots: (sim) => createBots(sim, this.world),
    });
    this.match = match;
    const botsParam = this.params.get('bots');
    if (botsParam !== null && botsParam !== '') match.setBotCount(Number(botsParam) || 0);

    this.combat = createCombatView({
      renderer: this.gr, sim: match.sim, vfx: this.vfx, audio: this.audio, camera: this.cam, quality: this.settings.get('quality'),
      ground: (x, z) => this.query.heightAt(x, z),
      hud: {
        hitMarker: (kind: HitMarkerKind) => {
          ui.hitMarker(kind);
          this.combatHeat = 1;
        },
        damageNumber: (pos: Vec3, amount: number, kind: DamageNumberKind, label?: string) => this.damageNumber(pos, amount, kind, label),
        damageFrom: (angle: number, strength: number) => { ui.damageFrom(angle, strength); this.combatHeat = 1; },
        killFeed: (killerId: number, victimId: number, ability?: string) => this.killFeed(killerId, victimId, ability),
        screenFx: (f) => {
          const s = this.screenFx;
          if (f.damage !== undefined) s.damage = f.damage;
          if (f.lowHealth !== undefined) s.lowHealth = f.lowHealth;
          if (f.blind !== undefined) s.blind = f.blind;
          if (f.frozen !== undefined) s.frost = f.frozen;
          if (f.burning !== undefined) s.burn = f.burning;
          if (f.hush !== undefined) s.hush = f.hush;
        },
      },
    });
    this.props = new PropView(this.gr.scene, match);

    const me = (): number => session.myId;
    this.offs.push(
      match.events.on('chat', ({ from, name, text }) => {
        const f = match.sim.fighters.get(from);
        ui.chatMessage(name, text, f ? fighterTextColor(f.def.colors) : undefined);
        if (from !== me()) this.audio.play('ui.chat');
      }),
      match.events.on('emote', ({ from, index }) => this.combat?.emote(from, index)),
      match.events.on('ping', ({ from, kind, pos }) => {
        const id = `ping${from}`;
        const i = this.pings.findIndex((p) => p.id === id);
        if (i >= 0) this.pings.splice(i, 1);
        this.pings.push({ id, from, kind, pos: v3(pos.x, pos.y, pos.z), until: performance.now() / 1000 + 7 });
        this.audio.play('ui.ping', { pos });
        const f = match.sim.fighters.get(from);
        this.vfx.telegraph({ pos, radius: 1.6, duration: 1.2, color: f ? f.def.colors[0] : 0xffffff, shape: 'ring' });
      }),
      match.events.on('banner', (b) => ui.banner(b.title, b.subtitle, b.seconds, b.tone)),
      match.events.on('toast', (t) => ui.toast(t.text, t.kind)),
      match.events.on('roster', () => { this.rosterDirty = true; }),
      match.events.on('awards', (data) => {
        const mine = match.me;
        for (const a of data.awards) a.me = a.playerId === me();
        for (const r of data.standings) r.me = !!mine && r.name === mine.name;
        this.input.exitLock();
        ui.showAwards(data);
        const won = data.standings.length > 0 && data.standings[0].me === true;
        this.fx.setMusic(won ? 'victory' : 'defeat', 0.8);
        this.audio.play('ui.award');
      }),
      match.events.on('mode', (mode) => {
        this.modeAt = 0;
        if (mode.phase === 'starting') this.audio.play('ui.countdown');
        else if (mode.phase === 'live' && mode.id !== 'roam') this.audio.play('ui.start');
      }),
      match.events.on('host', () => ui.toast('You are the host now.', 'info')),
      match.sim.events.on('denied', ({ f, slot }) => { if (f === match.sim.localPlayer) this.denied(slot); }),
      match.sim.events.on('ultReady', ({ f }) => {
        if (f === match.sim.localPlayer) { this.audio.play('ult.ready'); ui.toast('Ultimate ready', 'good'); }
      }),
      match.sim.events.on('ko', ({ victim, killer, cause }) => {
        if (victim !== match.sim.localPlayer) return;
        const r: HudRespawn = { seconds: 0, total: 1, tip: TIPS[Math.floor(Math.random() * TIPS.length)] };
        if (killer && killer !== victim) { r.by = killer.name; r.byColor = fighterTextColor(killer.def.colors); }
        else r.cause = cause === 'lava' ? 'Took a lava bath' : cause === 'ringout' ? 'Rang out' : cause === 'fall' ? 'Fell a long way' : cause === 'burn' ? 'Burned out' : 'Knocked out';
        this.respawn = r;
        this.respawnTotal = 0;
      }),
      match.sim.events.on('respawn', ({ f }) => {
        if (f !== match.sim.localPlayer) return;
        this.respawn = null;
        // face the way the spawn point faces (a duel starts looking at the opponent)
        this.intent.yaw = f.body.yaw;
        this.intent.pitch = 0;
      }),
      session.on('playerJoin', ({ player }) => {
        if (player.isBot) return;
        ui.chatMessage('', `${player.name} joined the room`);
        this.audio.play('ui.join');
      }),
      session.on('playerLeave', ({ player }) => {
        if (player.isBot) return;
        ui.chatMessage('', `${player.name} left`);
        this.audio.play('ui.leave');
      }),
      session.on('hostLost', () => ui.toast('The host left. Choosing a new one…', 'warn')),
      session.on('closed', ({ text }) => {
        if (this.session !== session) return;
        this.leaveRoom(true);
        ui.setStatus(text || 'The room closed.', 'error');
      }),
      session.on('warning', ({ text }) => console.warn('[net]', text)),
    );

    match.start();
    this.explore.enter(match);
    this.fx.snapWeather(match.env.weather);
    this.snapCamera();

    const code = session.room;
    const isPublic = (PUBLIC_ROOMS as readonly string[]).includes(code);
    if (solo) {
      ui.setRoom(null);
    } else {
      const link = urlForRoom(code);
      ui.setRoom({ code, link, isPublic });
      try { history.replaceState(null, '', link); } catch { /* not allowed in some embeds */ }
    }
    ui.setStatus('', 'info');
    ui.show(null);
    this.input.requestLock();
    this.fx.setMusic('explore', 0.4);
    ui.banner('The Isle of Quire', solo ? 'Free roam' : `Room ${code} · Tab shows who is here`, 4);
    this.rosterDirty = true;
  }

  private leaveRoom(silent = false): void {
    const session = this.session;
    if (!session) return;
    this.session = null;
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.explore.leave();
    this.props?.dispose();
    this.props = null;
    this.combat?.dispose();
    this.combat = null;
    this.match?.dispose();
    this.match = null;
    session.leave();
    this.pings.length = 0;
    this.respawn = null;
    this.input.exitLock();
    this.ui.setRoom(null);
    this.ui.setMode(null);
    this.ui.show('title');
    this.fx.setMusic('menu', 0.4);
    try {
      const url = new URL(location.href);
      url.searchParams.delete('room');
      history.replaceState(null, '', url);
    } catch { /* ignore */ }
    if (!silent) this.ui.setStatus('', 'info');
  }

  // =========================================================================
  // Interface glue
  // =========================================================================

  private denied(slot: Slot): void {
    this.ui.abilityDenied(slot);
    this.audio.play('ui.error', { volume: 0.5 });
  }

  private damageNumber(pos: Vec3, amount: number, kind: DamageNumberKind, label?: string): void {
    if (!this.settings.get('showDamageNumbers')) return;
    const v = this.tmpV.set(pos.x, pos.y, pos.z).project(this.gr.camera);
    if (v.z > 1 || v.z < -1) return;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.ui.damageNumber((v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h, amount, kind, label);
  }

  private killFeed(killerId: number, victimId: number, ability?: string): void {
    const m = this.match;
    if (!m) return;
    const victim = m.sim.fighters.get(victimId);
    if (!victim || victim.def.hidden) return;
    const killer = m.sim.fighters.get(killerId);
    let icon: KillFeedEntry['icon'] = null;
    if (killer && ability) {
      for (const ab of Object.values(killer.def.abilities)) if (ab.id === ability) { icon = ab.icon; break; }
    }
    const meId = this.session?.myId ?? -1;
    const entry: KillFeedEntry = {
      killer: killer ? killer.name : '', victim: victim.name, icon,
      killerColor: killer ? fighterTextColor(killer.def.colors) : '#cccccc', victimColor: fighterTextColor(victim.def.colors),
      mine: killerId === meId || victimId === meId,
    };
    this.ui.killFeed(entry);
    if (killerId === meId && victimId !== meId) this.audio.play('hit.kill');
  }

  private markers(me: SimFighter): CompassMarker[] {
    const out = this.hudFrame.markers;
    out.length = 0;
    const m = this.match!;
    const pois = this.world.pois;
    for (let i = 0; i < pois.length; i++) {
      const p = pois[i];
      if (p.kind !== 'bellShrine' && p.kind !== 'hub') continue;
      const d = Math.hypot(p.x - me.body.pos.x, p.z - me.body.pos.z);
      if (d < p.r) continue;
      out.push({ id: p.id, kind: 'landmark', bearing: bearingTo(me, p.x, p.z), label: p.name, distance: d });
    }
    const list = m.sim.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (f === me || !f.alive || m.sim.isEnemy(me, f)) continue;
      out.push({ id: `ally${f.id}`, kind: 'teammate', bearing: bearingTo(me, f.body.pos.x, f.body.pos.z), label: f.name, color: fighterTextColor(f.def.colors), distance: Math.hypot(f.body.pos.x - me.body.pos.x, f.body.pos.z - me.body.pos.z) });
    }
    const now = performance.now() / 1000;
    for (let i = this.pings.length - 1; i >= 0; i--) {
      const p = this.pings[i];
      if (now > p.until) { this.pings.splice(i, 1); continue; }
      const f = m.sim.fighters.get(p.from);
      const mk: CompassMarker = { id: p.id, kind: 'ping', bearing: bearingTo(me, p.pos.x, p.pos.z), label: f ? f.name : '', distance: Math.hypot(p.pos.x - me.body.pos.x, p.pos.z - me.body.pos.z) };
      if (f) mk.color = fighterTextColor(f.def.colors);
      out.push(mk);
    }
    this.explore.markers(out);
    return out;
  }

  // =========================================================================
  // Loop
  // =========================================================================

  private get playing(): boolean {
    return (this.input.locked || this.noLock) && !this.ui.capturesInput;
  }

  private snapCamera(): void {
    const me = this.match?.me;
    if (!me) return;
    this.intent.yaw = me.body.yaw;
    this.intent.pitch = 0;
    this.match!.sim.eye(me, this.eyeNow);
    this.eyePrev.x = this.eyeNow.x; this.eyePrev.y = this.eyeNow.y; this.eyePrev.z = this.eyeNow.z;
    this.cam.reset();
  }

  private fixedUpdate(dt: number): void {
    const m = this.match;
    if (!m) return;
    const me = m.me;
    if (me) this.intent.fill(me.intent, this.playing);
    m.tick(dt);
    const now = m.me;
    if (now) {
      const p = this.eyePrev, c = this.eyeNow;
      p.x = c.x; p.y = c.y; p.z = c.z;
      m.sim.eye(now, c);
      // a respawn or teleport must not be smeared across a frame
      if (Math.abs(c.x - p.x) + Math.abs(c.y - p.y) + Math.abs(c.z - p.z) > 6) { p.x = c.x; p.y = c.y; p.z = c.z; }
      if (now !== me) this.snapCamera();
    }
  }

  private frame(dt: number, alpha: number): void {
    const ui = this.ui;
    const m = this.match;
    const me = m?.me ?? null;
    ui.update(dt);
    this.input.uiCapture = ui.capturesInput;
    // photo mode: P hides the HUD and the hands until it is pressed again or a screen opens
    if (this.photo && (!m || ui.screen !== null)) this.photo = false;
    else if (m && ui.screen === null && this.input.pressed('photo')) {
      this.photo = !this.photo;
      if (this.photo) ui.toast('Photo mode. Press P again to bring the HUD back.');
    }
    if (this.combat) this.combat.hideHands = this.photo;
    this.watchFrameRate(dt, !!m);
    if (ui.wantsPointer && this.input.locked) this.input.exitLock();

    const cf = this.camFrame;
    cf.fov = this.settings.get('fov');
    cf.shakeScale = this.settings.get('screenShake');
    if (m && me) {
      if (this.playing && !ui.capturesLook) this.intent.look(this.settings.get('sensitivity'));
      else this.input.consumeLook();
      const p = this.eyePrev, c = this.eyeNow;
      cf.x = p.x + (c.x - p.x) * alpha;
      cf.y = p.y + (c.y - p.y) * alpha + (me.alive ? 0 : EYE_DEAD_LIFT);
      cf.z = p.z + (c.z - p.z) * alpha;
      cf.yaw = this.intent.yaw;
      cf.pitch = this.intent.pitch;
      const b = me.body;
      if (b.mode === MoveMode.Burrow) cf.y = Math.max(cf.y, this.query.heightAt(cf.x, cf.z) + EYE_BURROW);
      cf.speed = Math.hypot(b.vel.x, b.vel.z);
      cf.grounded = b.grounded;
      cf.sliding = b.sliding;
      const a = me.action;
      cf.fovBias = a && a.phase === 'charge' ? -5 * a.charge : 0;
      m.sim.updateRemotes(m.sim.time + alpha * this.loop.simDt - m.sim.interpDelay);
    } else {
      // title screen: a slow orbit over the Green
      this.titleTime += dt;
      const t = this.titleTime * 0.035 + 0.6;
      const cx = -100, cz = 100, r = 86;
      cf.x = cx + Math.sin(t) * r;
      cf.z = cz + Math.cos(t) * r;
      cf.y = Math.max(this.query.heightAt(cf.x, cf.z) + 9, 58 + Math.sin(t * 0.7) * 5);
      cf.yaw = Math.atan2(-(cx - cf.x), -(cz - cf.z));
      cf.pitch = -0.2;
      cf.speed = 0; cf.grounded = true; cf.sliding = false; cf.fovBias = -18;
      this.input.consumeLook();
    }
    this.cam.update(dt, cf);
    const eye = this.eye;
    eye.x = cf.x; eye.y = cf.y; eye.z = cf.z;

    this.fx.update(dt, m, eye, 0.3 + (this.titleTime / 600) % 0.4);
    this.focus.set(eye.x, eye.y, eye.z);
    this.env.update(dt, this.gr.camera, this.focus);
    this.worldView.update(dt, this.gr.camera);
    if (m) {
      this.combat?.setView(me ? me.id : -1);
      this.combat?.update(dt);
      this.props?.update(dt);
      this.explore.update(dt, me, this.gr.camera);
    }
    this.vfx.update(dt, this.gr.camera);

    const cam = this.gr.camera;
    cam.getWorldDirection(this.tmpV);
    this.aim.x = this.tmpV.x; this.aim.y = this.tmpV.y; this.aim.z = this.tmpV.z;
    this.audio.setListener(eye, this.aim);
    this.audio.update(dt);

    this.updateHud(dt, m, me);
    this.gr.post.setDesaturation(me && !me.alive ? 0.75 : (this.screenFx.hush ?? 0) * 0.8);
    this.gr.render(dt);
    this.input.endFrame();
  }

  private updateHud(dt: number, m: Match | null, me: SimFighter | null): void {
    const ui = this.ui;
    const hf = this.hudFrame;
    hf.yaw = this.camFrame.yaw;
    hf.fps = this.loop.fps;
    hf.visible = !!m && ui.screen === null && !this.photo;
    const fx = this.screenFx;
    fx.underwater = this.fx.underwater;
    hf.fx = fx;
    const now = performance.now() / 1000;
    const slow = now >= this.slowAt;
    if (slow) this.slowAt = now + 0.15;

    if (m && me) {
      hf.ping = this.session && !this.session.isHost ? this.session.rtt : -1;
      if (slow) {
        hf.onEnemy = me.alive && m.sim.targetInCone(me, 45, 0.035) !== null;
        this.markers(me);
        if (!this.combat) {
          // until the combat view reports them, derive the screen effects here
          fx.lowHealth = me.alive && me.hp < me.maxHp * 0.3 ? 1 - me.hp / (me.maxHp * 0.3) : 0;
          fx.frost = me.statuses[Status.Frozen].until > m.sim.time ? 1 : me.statuses[Status.Chilled].until > m.sim.time ? 0.4 : 0;
          fx.burn = me.statuses[Status.Burning].until > m.sim.time ? 0.8 : 0;
          fx.blind = me.statuses[Status.Blinded].until > m.sim.time ? 0.9 : 0;
          fx.hush = me.statuses[Status.Hushed].until > m.sim.time ? 1 : 0;
        }
      }
      const state = this.hud.build(m, me, hf);
      state.weather = this.fx.hudWeather;
      // the view is showing but the mouse is free (a refused pointer capture, or Escape): say how to get back in
      state.interact = hf.visible && !this.input.locked && !this.noLock && !ui.wantsPointer ? CLICK_PROMPT : this.explore.prompt;
      state.tutorial = m.mode.id === 'roam' ? this.explore.tutorial : null; // lessons wait while a match is on
      if (this.respawn && !me.alive) {
        const left = Math.max(0, me.respawnAt - m.sim.time);
        if (left > this.respawnTotal) this.respawnTotal = left;
        this.respawn.seconds = left;
        this.respawn.total = Math.max(this.respawnTotal, 0.1);
        state.respawn = this.respawn;
      } else {
        state.respawn = null;
      }
      ui.setHud(state);

      if (slow) {
        // music follows the fighting
        this.combatHeat = Math.max(0, this.combatHeat - 0.15 / 9);
        if (m.mode.phase !== 'ended') this.fx.setMusic(this.combatHeat > 0.45 ? 'combat' : this.combatHeat > 0.05 ? 'tension' : 'explore', 0.3 + this.combatHeat * 0.6);
      }
    } else {
      const state = this.hud.build(m, null, hf);
      state.visible = false;
      ui.setHud(state);
    }

    if (m) {
      if (this.rosterDirty) {
        this.rosterDirty = false;
        ui.setRoster(rosterRows(m, m.session), m.myId, m.isHost);
      }
      if (now >= this.modeAt) {
        this.modeAt = now + 0.25;
        ui.setMode(m.modeDef.hud(m, me));
      }
    }
  }
}

export type { ModeId };
