// Interface demo. A faux world behind the real GameUi, driven by mock data.
//
//   /dev/ui.html?screen=hud          (default) the HUD in motion
//   ?screen=title|fighters|settings|help|pause|songbook|loading|error|awards
//   ?screen=scoreboard|wheel|pingwheel|banner|start|vote|chat|confirm|place|icons|card|tour
//   &state=low|winded|hushed|dead|spectate|sumo|full   &fx=blind,frost,burn,water,hush,damage
//   &host=0  &fighter=miri  &join=QUIRE  &status=busy|error  &tone=win|loss  &nav=1
//
// window.__ui is the GameUi; window.__demo has the mock driver.

import { Input } from '../src/core/input';
import { SettingsStore } from '../src/core/settings';
import { ICON_IDS, STATUS_NAMES, Status, type FighterDef, type Slot } from '../src/sim/types';
import {
  GameUi, MODES, PINGS, EMOTES, abilityIcon, fighterEmblem, fighterTextColor, gameEmblem, renderResultCard, statusIcon, uiIcon,
  type CompassMarker, type HudFx, type HudSlot, type HudState, type HudStatus, type KillFeedEntry, type ModeHud, type ModeId,
  type Nameplate, type RosterRow, type ScreenId, type VoteState,
} from '../src/ui/index';
import { DEMO_AWARDS, DEMO_FIGHTERS, DEMO_ROOM, DEMO_ROSTER, DEMO_SONGBOOK } from '../src/ui/demo/fixtures';
import { PING_ICON_IDS, STATUS_ICON_IDS, UI_ICON_IDS, WEATHER_ICON_IDS, pingIcon, weatherIcon } from '../src/ui/icons';

const params = new URLSearchParams(location.search);
const scene = params.get('screen') ?? 'hud';
const stateFlags = new Set((params.get('state') ?? '').split(',').filter(Boolean));
const fxFlags = new Set((params.get('fx') ?? '').split(',').filter(Boolean));

const settings = new SettingsStore();
const input = new Input();
const world = document.getElementById('world') as HTMLElement;
input.attach(world);

const ui = new GameUi(document.getElementById('ui') as HTMLElement, { settings, input });
const fighters = new Map(DEMO_FIGHTERS.map((f) => [f.id, f]));
let myFighter = fighters.has(params.get('fighter') ?? '') ? (params.get('fighter') as string) : 'teo';
const ME = 1;
let roster: RosterRow[] = DEMO_ROSTER.map((r) => ({ ...r }));
let isHost = params.get('host') !== '0';
if (!isHost) roster = roster.map((r) => ({ ...r, isHost: r.id === 2 }));
const colorOf = (id: string): string => {
  const def = fighters.get(id);
  return def ? fighterTextColor(def.colors) : '#f6ecd8';
};
const row = (id: number): RosterRow => roster.find((r) => r.id === id) ?? roster[0];

ui.setFighters(DEMO_FIGHTERS, myFighter);
ui.setRoster(roster, ME, isHost);
ui.setRoom(DEMO_ROOM);
ui.setSongbook(DEMO_SONGBOOK);
ui.setJoinCode(params.get('join'));

// ---- mock match -------------------------------------------------------------

const SLOTS: Slot[] = ['strike', 'heavy', 'guard', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'];
interface Cd { cd: number; total: number; charges: number; max: number; active: number }

class MockMatch {
  t = 0;
  running = false;
  hp = 150;
  shield = 0;
  breath = 100;
  ult = 68;
  ultHold = 0;
  sinceHurt = 9;
  sinceSpend = 9;
  dmgFx = 0;
  charge = 0;
  guarding = false;
  statuses: HudStatus[] = [];
  cds = new Map<Slot, Cd>();
  mode: ModeHud | null = null;
  modeClock = 252;
  vote: VoteState | null = null;
  pings: CompassMarker[] = [];
  private fired = new Set<string>();
  private loop = -1;
  private feedIndex = 0;

  constructor() { this.resetCooldowns(); }

  resetCooldowns(): void {
    const def = fighters.get(myFighter) as FighterDef;
    for (const s of SLOTS) {
      const max = s === 'guard' ? 1 : def.abilities[s].charges ?? 1;
      this.cds.set(s, { cd: 0, total: 0, charges: max, max, active: 0 });
    }
  }

  private use(slot: Slot, active = 0): void {
    const def = fighters.get(myFighter) as FighterDef;
    const c = this.cds.get(slot) as Cd;
    if (c.charges <= 0) { ui.abilityDenied(slot); return; }
    c.charges -= 1;
    c.active = active;
    const total = slot === 'guard' ? 0 : Math.max(0.4, def.abilities[slot].cooldown);
    if (c.cd <= 0) { c.cd = total; c.total = total; }
  }

  private spend(n: number): void {
    this.breath = Math.max(0, this.breath - n);
    this.sinceSpend = 0;
  }

  private hurt(n: number, angle: number): void {
    const fromShield = Math.min(this.shield, n);
    this.shield -= fromShield;
    this.hp = Math.max(12, this.hp - (n - fromShield));
    this.sinceHurt = 0;
    this.dmgFx = Math.min(1, 0.45 + n / 60);
    ui.damageFrom(angle, Math.min(1, n / 50));
    this.ult = Math.min(100, this.ult + n / 16);
  }

  private status(id: HudStatus['id'], seconds: number): void {
    this.statuses = this.statuses.filter((s) => s.id !== id);
    this.statuses.push({ id, remaining: seconds, total: seconds });
  }

  /** Runs `fn` once per 24-second loop when the loop clock passes `at`. */
  private at(at: number, key: string, fn: () => void): void {
    const lt = this.t % 24;
    const k = `${Math.floor(this.t / 24)}:${key}`;
    if (lt >= at && !this.fired.has(k)) { this.fired.add(k); fn(); }
  }

  private plate(i: number): Nameplate {
    const w = ui.ctx.width, h = ui.ctx.height;
    const r = roster[(i + 1) % roster.length];
    const t = this.t;
    const sumo = stateFlags.has('sumo');
    return {
      id: r.id,
      x: w * (0.5 + 0.3 * Math.sin(t * 0.37 + i * 2.1) + (i - 1) * 0.07),
      y: h * (0.4 + 0.07 * Math.sin(t * 0.6 + i * 1.3) + i * 0.02),
      name: r.name,
      color: colorOf(r.fighterId),
      hp: sumo ? -1 : 0.25 + 0.7 * (0.5 + 0.5 * Math.sin(t * 0.21 + i * 1.7)),
      shield: i === 2 ? 0.18 : 0,
      alpha: i === 3 ? 0.55 : 1,
      scale: [1.05, 0.9, 0.78, 0.66][i] ?? 0.8,
      relation: i === 3 ? 'ally' : 'enemy',
      tag: r.isBot ? 'BOT' : r.tag === 'Leader' ? 'Leader' : undefined,
      strain: sumo ? Math.round(40 + 50 * (0.5 + 0.5 * Math.sin(t * 0.3 + i))) : undefined,
    };
  }

  private feed(): void {
    const pool: KillFeedEntry[] = [
      { killer: 'Salt Kettle', victim: 'Thistle', icon: 'palm', killerColor: colorOf('miri'), victimColor: colorOf('oskar'), note: 'ring-out' },
      { killer: 'Brass Heron', victim: 'Quiet Gong', icon: 'flame', killerColor: colorOf('teo'), victimColor: colorOf('honoria'), mine: true },
      { killer: 'Mossy Finch', victim: 'Pebble', icon: 'slab', killerColor: colorOf('ottoline'), victimColor: colorOf('idris'), note: 'Shatter' },
      { killer: 'Lantern Otter', victim: 'Brass Heron', icon: 'clap', killerColor: colorOf('tobias'), victimColor: colorOf('teo'), mine: true, note: '84 m' },
      { killer: 'The lava', victim: 'Thistle', icon: null, killerColor: '#ff9a4a', victimColor: colorOf('oskar') },
      { killer: 'Quiet Gong', victim: 'Salt Kettle', icon: 'beam', killerColor: colorOf('honoria'), victimColor: colorOf('miri'), note: '×2 leader' },
    ];
    ui.killFeed(pool[this.feedIndex++ % pool.length]);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.feed();
    this.feed();
    this.feed();
    ui.chatMessage('Salt Kettle', 'ok who keeps freezing the duel ring', colorOf('miri'));
    ui.chatMessage('Mossy Finch', 'not me. probably', colorOf('ottoline'));
    ui.chatMessage('', 'Lantern Otter joined the room');
    this.status(Status.Soaked, 5.2);
    this.status(Status.Empowered, 3.4);
    (this.cds.get('tech1') as Cd).cd = 5.2; (this.cds.get('tech1') as Cd).total = 8; (this.cds.get('tech1') as Cd).charges = Math.max(0, (this.cds.get('tech1') as Cd).max - 1);
    (this.cds.get('mobility') as Cd).cd = 2.1; (this.cds.get('mobility') as Cd).total = 6; (this.cds.get('mobility') as Cd).charges = Math.max(0, (this.cds.get('mobility') as Cd).max - 1);
    (this.cds.get('tech2') as Cd).cd = 9.6; (this.cds.get('tech2') as Cd).total = 14; (this.cds.get('tech2') as Cd).charges = 0;
  }

  setModeLive(mode: ModeId): void {
    const info = MODES.find((m) => m.id === mode) ?? MODES[0];
    if (mode === 'roam') { this.mode = null; return; }
    this.modeClock = mode === 'scramble' ? 252 : 45;
    this.mode = { mode, name: info.name, phase: 'live', timer: this.modeClock, scores: [], objective: '', round: undefined };
  }

  startMode(mode: ModeId, seconds = 15): void {
    const info = MODES.find((m) => m.id === mode) ?? MODES[0];
    if (mode === 'roam') { this.mode = null; return; }
    this.mode = { mode, name: info.name, phase: 'starting', timer: seconds, scores: [], objective: info.blurb, hint: `Hold ${input.label('interact')} to sit this one out` };
  }

  private modeFrame(dt: number): void {
    const m = this.mode;
    if (!m) { ui.setMode(null); return; }
    if (m.phase === 'starting') {
      m.timer = Math.max(0, (m.timer ?? 0) - dt);
      if (m.timer <= 0) {
        this.setModeLive(m.mode);
        ui.banner(m.name, 'Go!', 2.2);
      }
    } else {
      this.modeClock = Math.max(0, this.modeClock - dt);
      const sorted = [...roster].sort((a, b) => b.score - a.score);
      m.timer = this.modeClock;
      if (m.mode === 'ledgefall') {
        m.round = 'First to 5';
        m.objective = 'Knock them off the platform. The tiles crumble.';
        m.scores = sorted.slice(0, 4).map((r, i) => ({ label: r.name, value: String(Math.min(4, r.score % 5)), color: colorOf(r.fighterId), me: r.id === ME, lead: i === 0 }));
      } else if (m.mode === 'duel') {
        m.round = 'Round 2 of 3';
        m.objective = 'Winner stays. Next up: Mossy Finch.';
        m.scores = [{ label: row(ME).name, value: '1', color: colorOf(myFighter), me: true }, { label: 'Salt Kettle', value: '0', color: colorOf('miri') }];
      } else {
        m.objective = 'First to 15 KOs. The leader glows and is worth two.';
        m.scores = sorted.slice(0, 4).map((r, i) => ({ label: r.name, value: String(r.score), color: colorOf(r.fighterId), me: r.id === ME, lead: i === 0 }));
      }
    }
    ui.setMode(this.mode);
  }

  frame(dt: number): void {
    if (!this.running) return;
    this.t += dt;
    const lt = this.t % 24;
    const loop = Math.floor(this.t / 24);
    if (loop !== this.loop) { this.loop = loop; }
    const def = fighters.get(myFighter) as FighterDef;
    const w = ui.ctx.width, h = ui.ctx.height;
    const dead = stateFlags.has('dead'), spectate = stateFlags.has('spectate');
    const alive = !dead && !spectate;

    // Timers
    this.sinceHurt += dt;
    this.sinceSpend += dt;
    this.dmgFx = Math.max(0, this.dmgFx - dt * 1.6);
    for (const s of this.statuses) s.remaining -= dt;
    this.statuses = this.statuses.filter((s) => s.remaining > 0);
    for (const c of this.cds.values()) {
      c.active = Math.max(0, c.active - dt);
      if (c.cd > 0) {
        c.cd -= dt;
        if (c.cd <= 0) {
          c.charges = Math.min(c.max, c.charges + 1);
          if (c.charges < c.max) c.cd = c.total; else { c.cd = 0; c.total = 0; }
        }
      }
    }
    if (this.sinceHurt > 2.4) this.hp = Math.min(def.maxHp, this.hp + 16 * dt);
    if (this.sinceSpend > 0.8 && !this.guarding) this.breath = Math.min(100, this.breath + 30 * dt);
    this.ult = Math.min(100, this.ult + 0.3 * dt);

    // The script
    if (alive) {
      const p0 = this.plate(0), p1 = this.plate(1);
      const jab = (k: string, at: number, plate: Nameplate, amount: number): void => this.at(at, k, () => {
        this.use('strike');
        (this.cds.get('strike') as Cd).cd = 0; (this.cds.get('strike') as Cd).charges = 1;
        this.spend(5);
        ui.hitMarker('hit');
        ui.damageNumber(plate.x + 30, plate.y + 70, amount, 'normal');
        this.ult = Math.min(100, this.ult + amount / 8);
      });
      jab('j1', 0.5, p0, 10); jab('j2', 0.85, p0, 10); jab('j3', 1.2, p0, 12); jab('j4', 1.55, p0, 18);
      this.charge = lt > 2.2 && lt < 3.3 ? Math.min(1, (lt - 2.2) / 0.95) : 0;
      (this.cds.get('heavy') as Cd).active = this.charge > 0 ? 0.1 : 0;
      this.at(3.3, 'heavy', () => {
        this.spend(25);
        ui.hitMarker('heavy');
        ui.damageNumber(p0.x - 30, p0.y + 80, 52, 'heavy');
        this.ult = Math.min(100, this.ult + 6.5);
      });
      this.at(4.0, 'sig', () => { this.use('signature'); ui.hitMarker('soft'); ui.damageNumber(p1.x, p1.y + 40, 22, 'normal'); });
      this.at(4.8, 'hurt1', () => { this.hurt(28, -0.9); this.status(Status.Soaked, 4); });
      this.at(5.4, 'tech1', () => { this.use('tech1'); ui.hitMarker('hit'); ui.damageNumber(p1.x, p1.y + 40, 25, 'reaction', 'Scald'); });
      this.at(6.4, 'mob', () => this.use('mobility'));
      this.at(7.2, 'tech2', () => { this.use('tech2', 5); this.status(Status.Empowered, 5); });
      this.guarding = lt > 8.4 && lt < 9.8;
      if (this.guarding) this.spend(8 * dt);
      this.at(8.8, 'block', () => { ui.hitMarker('blocked'); this.spend(9); ui.damageNumber(w * 0.5, h * 0.56, 12, 'blocked'); });
      this.at(9.5, 'turn', () => { ui.hitMarker('turned'); this.breath = Math.min(100, this.breath + 20); });
      this.at(10.4, 'hurt2', () => { this.hurt(46, 2.4); this.status(Status.Burning, 3); });
      jab('j5', 11.2, p1, 10); jab('j6', 11.55, p1, 10); jab('j7', 11.9, p1, 12);
      this.at(12.4, 'kill', () => {
        ui.hitMarker('kill');
        ui.damageNumber(p1.x, p1.y + 40, 31, 'heavy');
        ui.killFeed({ killer: row(ME).name, victim: p1.name, icon: def.abilities.heavy.icon, killerColor: colorOf(myFighter), victimColor: p1.color, mine: true });
        this.ult = Math.min(100, this.ult + 12);
      });
      this.at(13.2, 'heal', () => { this.hp = Math.min(def.maxHp, this.hp + 40); this.shield = 25; ui.damageNumber(w * 0.5, h * 0.6, 40, 'heal'); this.status('secondWind', 6); });
      this.at(14.5, 'deny', () => ui.abilityDenied('tech2'));
      this.at(15.5, 'hurt3', () => { this.hurt(18, 0.5); this.status(Status.Slowed, 2.5); });
      this.at(17.0, 'sig2', () => { this.use('signature'); ui.hitMarker('hit'); ui.damageNumber(p0.x, p0.y + 40, 22, 'normal'); });
      this.at(19.0, 'feed', () => this.feed());
      this.at(21.0, 'chat', () => ui.chatMessage('Quiet Gong', 'gg, one more?', colorOf('honoria')));
      this.at(22.0, 'feed2', () => this.feed());
      this.at(2.0, 'place', () => ui.placeToast(loop % 2 === 0 ? 'Tuning Green' : 'Reedcrown', loop % 2 === 0 ? 'South-west shelf' : 'North · the High Voice'));

      if (this.ult >= 100) {
        this.ultHold += dt;
        if (this.ultHold > 5 && !stateFlags.has('full')) {
          this.ultHold = 0;
          this.ult = 0;
          this.use('ultimate', 3);
          (this.cds.get('ultimate') as Cd).cd = 0; (this.cds.get('ultimate') as Cd).charges = 1;
          ui.hitMarker('heavy');
        }
      }
    }

    // Forced states
    if (stateFlags.has('low')) this.hp = Math.min(this.hp, 34);
    if (stateFlags.has('full')) this.ult = 100;
    const winded = stateFlags.has('winded') || this.breath <= 0.5;
    if (stateFlags.has('winded')) this.breath = 0;
    const hushed = stateFlags.has('hushed');
    const statuses = [...this.statuses];
    if (hushed) statuses.push({ id: Status.Hushed, remaining: 1.2 + (this.t % 1), total: 2 });
    if (fxFlags.has('frost')) statuses.push({ id: Status.Chilled, remaining: 2.2, total: 3 });
    if (fxFlags.has('blind')) statuses.push({ id: Status.Blinded, remaining: 0.9, total: 1.5 });
    if (stateFlags.has('sumo')) statuses.push({ id: 'sprout', remaining: Infinity, total: 0 });

    const slots: Partial<Record<Slot, HudSlot>> = {};
    for (const s of SLOTS) {
      const c = this.cds.get(s) as Cd;
      const cost = s === 'heavy' ? 25 : s === 'strike' ? 5 : 0;
      slots[s] = {
        cooldown: Math.max(0, c.cd), cooldownTotal: c.total, charges: c.charges, active: c.active > 0 || (s === 'guard' && this.guarding),
        locked: hushed && (s === 'tech1' || s === 'tech2' || s === 'signature'),
        noBreath: winded && cost > 0,
      };
    }

    const fx: HudFx = {
      damage: fxFlags.has('damage') ? 0.9 : this.dmgFx,
      lowHealth: this.hp / def.maxHp < 0.3 ? 1 - this.hp / def.maxHp / 0.3 * 0.5 : 0,
      blind: fxFlags.has('blind') ? 0.85 : 0,
      frost: fxFlags.has('frost') ? 0.8 : 0,
      burn: fxFlags.has('burn') ? 0.9 : this.statuses.some((s) => s.id === Status.Burning) ? 0.7 : 0,
      underwater: fxFlags.has('water') ? 1 : 0,
      hush: fxFlags.has('hush') || hushed ? 1 : 0,
    };

    const heading = 0.5 + 0.55 * Math.sin(this.t * 0.17);
    const markers: CompassMarker[] = [
      { id: 'rest', kind: 'landmark', bearing: 0.42, label: 'The Rest', distance: 240 },
      { id: 'gong', kind: 'objective', bearing: 0.95, label: 'Gong', distance: 62 },
      { id: 'voice', kind: 'voice', bearing: -0.1, label: 'High Voice', color: '#7fe3c4', distance: 410 },
      { id: 'mate', kind: 'teammate', bearing: 0.7 + 0.2 * Math.sin(this.t * 0.4), label: 'Mossy Finch', color: colorOf('ottoline'), distance: 35 },
      ...this.pings,
    ];

    const weatherT = this.t % 80;
    const state: HudState = {
      visible: true,
      fighterId: myFighter,
      hp: this.hp, maxHp: def.maxHp, shield: this.shield,
      breath: this.breath, breathMax: 100, winded,
      ult: this.ult,
      slots, statuses,
      strain: stateFlags.has('sumo') ? Math.round(64 + 40 * (0.5 + 0.5 * Math.sin(this.t * 0.5))) : null,
      crosshair: { charge: this.charge, guarding: this.guarding, onEnemy: lt > 0.4 && lt < 4.2 },
      heading, markers,
      interact: lt > 16.2 && lt < 20 ? { text: 'Ring the Voice', progress: lt > 17.6 ? Math.min(1, (lt - 17.6) / 1.4) : 0 } : null,
      tutorial: lt > 20.5 && lt < 23.8 ? { id: 'turn', title: 'Lesson 2 of 3', text: 'Tap guard just as a shot arrives to Turn it back.', keys: [input.label('guard')], progress: 0.5 } : null,
      weather: weatherT < 15 ? { kind: 'downpour', name: 'Downpour', incoming: true, seconds: 15 - weatherT } : weatherT < 60 ? { kind: 'downpour', name: 'Downpour', incoming: false, seconds: 60 - weatherT } : null,
      ping: 38 + Math.round(6 * Math.sin(this.t * 1.3)),
      fps: 60 - Math.round(2 + 2 * Math.sin(this.t * 2.1)),
      fx,
      respawn: dead ? { seconds: 5 - (this.t % 5), total: 5, by: 'Salt Kettle', byColor: colorOf('miri'), tip: 'Tap guard just as a shot arrives to Turn it back.' } : null,
      spectate: spectate ? { name: 'Salt Kettle', fighterId: 'miri', color: colorOf('miri'), hp: 0.5 + 0.4 * Math.sin(this.t * 0.4), action: 'Cheer', actionCooldown: Math.max(0, 3 - (this.t % 6)) } : null,
    };
    ui.setHud(state);
    ui.setNameplates([this.plate(0), this.plate(1), this.plate(2), this.plate(3)]);
    this.modeFrame(dt);
    if (this.vote) {
      this.vote.seconds = Math.max(0, this.vote.seconds - dt);
      ui.setVote(this.vote);
    }
  }
}

const match = new MockMatch();

// ---- scenes -------------------------------------------------------------------

const LOAD_STEPS = ['Raising the island…', 'Filling the Bowl…', 'Hanging the bells…', 'Tuning the Voices…', 'Waking the fighters…', 'Finding your friends…'];
let loadT = -1;
let loadThen: (() => void) | null = null;
function runLoading(then: (() => void) | null, seconds = 4.5): void {
  loadT = 0;
  loadThen = then;
  loadSeconds = seconds;
  ui.show('loading');
}
let loadSeconds = 4.5;
function loadingFrame(dt: number): void {
  if (loadT < 0) return;
  loadT += dt;
  const p = Math.min(1, loadT / loadSeconds);
  ui.setLoading(LOAD_STEPS[Math.min(LOAD_STEPS.length - 1, Math.floor(p * LOAD_STEPS.length))], p);
  if (p >= 1 && loadThen) {
    const then = loadThen;
    loadT = -1;
    loadThen = null;
    then();
  }
}

function enterMatch(): void {
  match.setModeLive(stateFlags.has('sumo') ? 'ledgefall' : 'scramble');
  match.start();
  ui.show(null);
}

function showIconSheet(): void {
  const sheet = document.createElement('div');
  sheet.style.cssText = 'position:absolute;inset:0;overflow:auto;pointer-events:auto;background:#0f1e2a;padding:calc(var(--u)*2.4) calc(var(--u)*3);display:flex;flex-direction:column;gap:calc(var(--u)*1.4)';
  const group = (title: string, items: [string, string][], size = 5.2): void => {
    const head = document.createElement('div');
    head.className = 'ff-eyebrow';
    head.textContent = `${title} · ${items.length}`;
    const grid = document.createElement('div');
    grid.style.cssText = 'display:flex;flex-wrap:wrap;gap:calc(var(--u)*0.7)';
    for (const [label, svg] of items) {
      const cell = document.createElement('div');
      cell.style.cssText = `width:calc(var(--u)*${size + 2.4});display:flex;flex-direction:column;align-items:center;gap:calc(var(--u)*0.4);font:600 max(8px,calc(var(--u)*1.1))/1 var(--sans);color:var(--cream-2)`;
      const box = document.createElement('div');
      box.style.cssText = `width:calc(var(--u)*${size});height:calc(var(--u)*${size});padding:calc(var(--u)*0.7);border-radius:calc(var(--u)*0.9);background:rgba(7,15,23,.7);box-shadow:inset 0 0 0 1px var(--line);color:var(--cream)`;
      box.innerHTML = svg;
      const cap = document.createElement('span');
      cap.textContent = label;
      cell.append(box, cap);
      grid.append(cell);
    }
    sheet.append(head, grid);
  };
  group('Ability icons', ICON_IDS.map((id) => [id, abilityIcon(id)]));
  group('Status icons', STATUS_ICON_IDS.map((id) => [id, statusIcon(id)]), 4.2);
  group('Interface, ping and weather icons', [
    ...UI_ICON_IDS.map((id): [string, string] => [id, uiIcon(id)]),
    ...PING_ICON_IDS.map((id): [string, string] => [`ping ${id}`, pingIcon(id)]),
    ...WEATHER_ICON_IDS.map((id): [string, string] => [id, weatherIcon(id)]),
  ], 4.2);
  const emblems = document.createElement('div');
  emblems.style.cssText = 'display:flex;gap:calc(var(--u)*1.2);align-items:center';
  const big = document.createElement('div');
  big.style.cssText = 'width:calc(var(--u)*13);height:calc(var(--u)*13)';
  big.innerHTML = gameEmblem();
  emblems.append(big);
  for (const f of DEMO_FIGHTERS) {
    const e = document.createElement('div');
    e.style.cssText = 'width:calc(var(--u)*9);height:calc(var(--u)*9)';
    e.innerHTML = fighterEmblem(f);
    emblems.append(e);
  }
  sheet.append(emblems);
  ui.el.append(sheet);
}

function showResultCard(): void {
  const canvas = renderResultCard(DEMO_AWARDS, fighters);
  canvas.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);max-width:94%;max-height:94%;box-shadow:0 20px 60px rgba(0,0,0,.6)';
  const wrap = document.createElement('div');
  wrap.style.cssText = 'position:absolute;inset:0;background:#0a1118';
  wrap.append(canvas);
  ui.el.append(wrap);
}

const hoverWheel = (deg: number): void => {
  const r = ui.el.getBoundingClientRect();
  const d = ui.ctx.u * 15;
  const a = (deg * Math.PI) / 180;
  window.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + r.width / 2 + Math.sin(a) * d, clientY: r.top + r.height / 2 - Math.cos(a) * d }));
};

function applyScene(name: string): void {
  switch (name) {
    case 'title': {
      ui.show('title');
      const status = params.get('status');
      if (status === 'busy') ui.setStatus('Knocking on room QUIRE…', 'busy');
      else if (status === 'error') ui.setStatus('That room has closed. Ask for a fresh link.', 'error');
      else ui.setStatus('', 'info');
      break;
    }
    case 'fighters': case 'settings': case 'help': case 'songbook':
      enterMatch();
      ui.show(name);
      break;
    case 'pause':
      enterMatch();
      ui.open('pause');
      break;
    case 'loading':
      runLoading(null, 9);
      loadT = 5.2;
      break;
    case 'error':
      ui.showError('The island would not rise', 'WebGL2 context lost while building terrain (chunk 14 of 36)\n    at TerrainMesh.build (terrain.ts:212)\n    at World.raise (world.ts:88)\n    at async boot (main.ts:41)');
      break;
    case 'awards':
      enterMatch();
      ui.showAwards(DEMO_AWARDS);
      break;
    case 'scoreboard':
      enterMatch();
      ui.setScoreboard(true, true);
      break;
    case 'wheel':
      enterMatch();
      ui.setWheel('emote');
      hoverWheel(60);
      break;
    case 'pingwheel':
      enterMatch();
      ui.setWheel('ping');
      hoverWheel(120);
      break;
    case 'banner': {
      enterMatch();
      const tone = params.get('tone');
      if (tone === 'win') ui.banner('Victory', 'Salt Kettle takes the Scramble', 600, 'win');
      else if (tone === 'loss') ui.banner('Round lost', 'Salt Kettle 2 · you 1', 600, 'loss');
      else ui.banner('Round 2', 'First to three', 600);
      break;
    }
    case 'start':
      enterMatch();
      match.startMode('ledgefall', tourMode ? 6 : 15);
      break;
    case 'vote':
      enterMatch();
      match.mode = null;
      match.vote = { seconds: 12, mine: 1, options: [{ mode: 'scramble', name: 'Scramble', votes: 2 }, { mode: 'ledgefall', name: 'Ledgefall', votes: 3 }, { mode: 'roam', name: 'Free roam', votes: 1 }] };
      break;
    case 'chat':
      enterMatch();
      ui.openChat();
      break;
    case 'confirm':
      enterMatch();
      void ui.confirm({ title: 'Leave the room?', text: 'You go back to the title screen. The invite link still works if you want to return.', confirmLabel: 'Leave', danger: true });
      break;
    case 'place':
      enterMatch();
      match.mode = null;
      window.setInterval(() => ui.placeToast('Reedcrown', 'North · the High Voice'), 2500);
      ui.placeToast('Reedcrown', 'North · the High Voice');
      break;
    case 'icons':
      showIconSheet();
      break;
    case 'card':
      showResultCard();
      break;
    default:
      enterMatch();
      break;
  }
}

// ---- tour ----------------------------------------------------------------------

const TOUR = ['title', 'loading', 'hud', 'start', 'banner', 'scoreboard', 'wheel', 'pingwheel', 'vote', 'chat', 'fighters', 'pause', 'settings', 'help', 'songbook', 'awards', 'error'];
const tourMode = scene === 'tour';
let tourIndex = -1;
let tourT = 0;
function tourFrame(dt: number): void {
  if (!tourMode) return;
  tourT -= dt;
  if (tourT > 0) return;
  // Undo what the previous stop left open.
  ui.setWheel(null, false);
  ui.setScoreboard(false);
  ui.banner('', '', 0.01);
  match.vote = null;
  ui.setVote(null);
  tourIndex = (tourIndex + 1) % TOUR.length;
  const stop = TOUR[tourIndex];
  tourT = stop === 'awards' ? 14 : stop === 'hud' ? 9 : stop === 'start' ? 7 : 4.5;
  if (stop !== 'loading') loadT = -1;
  applyScene(stop);
  ui.toast(`Tour: ${stop}`);
}

// ---- events from the UI -----------------------------------------------------------

const log = (...a: unknown[]): void => console.log('[ui event]', ...a);
ui.on('play', (p) => {
  log('play', p);
  ui.setStatus(p.how === 'solo' ? 'Setting up the practice ring…' : p.how === 'join' ? `Knocking on room ${p.code}…` : 'Opening a room…', 'busy');
  window.setTimeout(() => {
    ui.setStatus('', 'info');
    roster = roster.map((r) => (r.id === ME ? { ...r, name: p.name } : r));
    ui.setRoster(roster, ME, isHost);
    ui.setRoom(p.how === 'solo' ? null : DEMO_ROOM);
    runLoading(() => { enterMatch(); ui.toast(p.how === 'create' ? 'Room open. Invite link copied.' : 'You are in.', 'good'); });
  }, 900);
});
ui.on('pickFighter', ({ id }) => {
  log('pickFighter', id);
  myFighter = id;
  roster = roster.map((r) => (r.id === ME ? { ...r, fighterId: id } : r));
  ui.setFighters(DEMO_FIGHTERS, id);
  ui.setRoster(roster, ME, isHost);
  match.resetCooldowns();
});
ui.on('resume', () => log('resume'));
ui.on('leave', () => { log('leave'); match.running = false; ui.show('title'); });
ui.on('copyLink', () => log('copyLink'));
ui.on('startMode', ({ mode }) => { log('startMode', mode); match.startMode(mode); });
ui.on('stopMode', () => { log('stopMode'); match.mode = null; ui.banner('Match ended', 'Back to free roam', 2.4); });
ui.on('kick', ({ id }) => { log('kick', id); roster = roster.filter((r) => r.id !== id); ui.setRoster(roster, ME, isHost); ui.toast('Player removed', 'info'); });
ui.on('addBot', () => {
  log('addBot');
  const id = Math.max(...roster.map((r) => r.id)) + 1;
  const f = DEMO_FIGHTERS[id % DEMO_FIGHTERS.length];
  roster = [...roster, { id, name: ['Pebble', 'Thistle', 'Marten', 'Wren'][id % 4], fighterId: f.id, score: 0, kos: 0, deaths: 0, ping: -1, isHost: false, isBot: true, tag: 'Steady' }];
  ui.setRoster(roster, ME, isHost);
});
ui.on('removeBot', () => {
  log('removeBot');
  const i = roster.map((r) => r.isBot).lastIndexOf(true);
  if (i >= 0) { roster = roster.filter((_, k) => k !== i); ui.setRoster(roster, ME, isHost); }
});
ui.on('chat', ({ text }) => { log('chat', text); ui.chatMessage(row(ME).name, text, colorOf(myFighter)); });
ui.on('emote', ({ index }) => { log('emote', index); ui.toast(`Emote: ${EMOTES[index].label}`); });
ui.on('ping', ({ kind }) => {
  log('ping', kind);
  const label = PINGS.find((p) => p.kind === kind)?.label ?? kind;
  match.pings = [{ id: `ping${Date.now()}`, kind: 'ping', bearing: 0.5 + 0.55 * Math.sin(match.t * 0.17), label, distance: 28 }];
  window.setTimeout(() => { match.pings = []; }, 6000);
});
ui.on('vote', ({ index }) => {
  log('vote', index);
  if (!match.vote) return;
  if (match.vote.mine !== null) match.vote.options[match.vote.mine].votes -= 1;
  match.vote.mine = index;
  match.vote.options[index].votes += 1;
});
ui.on('settingsChanged', (p) => log('settingsChanged', p));
ui.on('retry', () => { log('retry'); runLoading(() => enterMatch()); });
ui.on('closeScreen', (p) => log('closeScreen', p));
ui.on('screen', (p: { screen: ScreenId | null }) => log('screen', p.screen));

// ---- loop ------------------------------------------------------------------------------

world.addEventListener('click', () => { if (!ui.wantsPointer) input.requestLock(); });

const nav = document.getElementById('nav') as HTMLElement;
for (const s of ['hud', ...TOUR.filter((x) => x !== 'hud'), 'confirm', 'place', 'icons', 'card', 'tour']) {
  const a = document.createElement('a');
  a.href = `?screen=${s}&nav=1`;
  a.textContent = s;
  nav.append(a);
}
if (params.get('nav') === '1') nav.classList.add('on');
window.addEventListener('keydown', (e) => { if (e.code === 'F2') nav.classList.toggle('on'); });

if (!tourMode) applyScene(scene);

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  tourFrame(dt);
  loadingFrame(dt);
  match.frame(dt);
  ui.update(dt);
  input.uiCapture = ui.capturesInput;
  if (ui.wantsPointer && input.locked) input.exitLock();
  input.endFrame();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

Object.assign(window, { __ui: ui, __demo: { match, applyScene, settings, input, STATUS_NAMES } });
