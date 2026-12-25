// The island's clock, weather, tide, ambience and music, driven from the room's shared state.

import type { AudioEngine, AmbienceState, MusicState } from '../audio';
import type { Vec3 } from '../core/math';
import { Environment, WEATHER_PRESETS, type WeatherPresetName } from '../render/environment';
import { FLUID_SEA, FluidKind, Region, type IWorldQuery, type WorldData } from '../world/api';
import type { HudWeather, WeatherKind } from '../ui/api';
import type { Match } from './match/match';

const TIDE_RANGE = 1.2;
const TIDE_SECONDS = 240;

const WEATHER_NAMES: Record<string, string> = {
  downpour: 'Downpour', gale: 'Gale', heatwave: 'Heatwave', fog: 'Sea fog', thunderhead: 'Thunderhead', hush: 'The Hush',
};

const REGION_AMBIENCE: AmbienceState['region'][] = ['coast', 'coast', 'bowl', 'reedcrown', 'kiln', 'terraces', 'drumhead', 'green'];

export class WorldFx {
  /** What the HUD should show about the weather, or null in fair weather. */
  hudWeather: HudWeather | null = null;
  /** 0–1: the camera is under water. */
  underwater = 0;
  private weather = 'clear';
  private ambAt = 0;
  private thunderAt = 0;
  private time = 0;
  private music: MusicState = 'none';
  private readonly hud: HudWeather = { kind: 'downpour', name: '', incoming: false, seconds: 0 };

  constructor(
    private readonly env: Environment,
    private readonly audio: AudioEngine,
    private readonly world: WorldData,
    private readonly query: IWorldQuery,
  ) {}

  /** Jump straight to a weather (title screen, joining a room). */
  snapWeather(name: string): void {
    const key = (name in WEATHER_PRESETS ? name : 'clear') as WeatherPresetName;
    this.weather = key;
    this.env.setWeather(WEATHER_PRESETS[key], 0);
  }

  setMusic(state: MusicState, intensity = 0.5): void {
    if (state !== this.music) this.music = state;
    this.audio.setMusic(state, { intensity });
  }

  private shownDay = -1;
  private dayOf: Match | null = null;

  /**
   * @param match the room being played, or null on the title screen
   * @param eye   the camera position
   * @param titleDay day fraction to show when there is no room
   */
  update(dt: number, match: Match | null, eye: Vec3, titleDay: number): void {
    this.time += dt;
    const env = this.env;
    const now = match ? match.now : this.time;

    // ---- clock and tide ----
    // The clock normally creeps; when it is moved by hand (a mode that is played at night) the sky sweeps
    // to the new hour in a couple of seconds instead of jumping.
    const day = match ? match.dayFraction() : titleDay;
    if (this.shownDay < 0 || match !== this.dayOf) {
      this.shownDay = day;
      this.dayOf = match;
    } else {
      let d = day - this.shownDay;
      d -= Math.round(d);
      const step = dt * 0.2;
      this.shownDay += Math.abs(d) <= step ? d : Math.sign(d) * step;
      this.shownDay -= Math.floor(this.shownDay);
    }
    env.timeOfDay = this.shownDay;
    const sea = this.world.fluidBodies[FLUID_SEA - 1];
    if (sea) sea.offset = TIDE_RANGE * Math.sin((now / TIDE_SECONDS) * Math.PI * 2);

    // ---- weather ----
    const want = match ? match.env.weather : 'clear';
    if (want !== this.weather) {
      const key = (want in WEATHER_PRESETS ? want : 'clear') as WeatherPresetName;
      this.weather = want;
      env.setWeather(WEATHER_PRESETS[key], 18);
    }
    const w = env.weather;
    if (match) {
      const se = match.sim.env;
      se.rain = w.rain; se.heat = w.heat ?? 0; se.wind = w.wind;
      const e = match.env;
      if (e.next && e.nextAt > now) {
        this.hud.kind = e.next as WeatherKind; this.hud.name = WEATHER_NAMES[e.next] ?? e.next; this.hud.incoming = true; this.hud.seconds = e.nextAt - now;
        this.hudWeather = this.hud;
      } else if (e.weather in WEATHER_NAMES) {
        this.hud.kind = e.weather as WeatherKind; this.hud.name = WEATHER_NAMES[e.weather]; this.hud.incoming = false; this.hud.seconds = Math.max(0, e.wEnd - now);
        this.hudWeather = this.hud;
      } else {
        this.hudWeather = null;
      }
    } else {
      this.hudWeather = null;
    }

    // ---- thunder ----
    if (this.weather === 'thunderhead' && this.time >= this.thunderAt) {
      this.thunderAt = this.time + 5 + Math.random() * 11;
      const near = Math.random() < 0.35;
      env.flash(near ? 1 : 0.55);
      this.audio.play(near ? 'thunder.near' : 'thunder.far', { delay: near ? 0.25 : 1.2 + Math.random() * 1.5, volume: near ? 1 : 0.8 });
    }

    // ---- under water ----
    const fluid = this.query.fluidAt(eye.x, eye.z);
    const under = fluid !== null && fluid.kind !== FluidKind.Lava && eye.y < fluid.level - 0.05 ? 1 : 0;
    this.underwater += (under - this.underwater) * Math.min(1, dt * 10);
    this.audio.setMuffle(this.underwater);

    // ---- ambience (a few times a second) ----
    if (this.time >= this.ambAt) {
      this.ambAt = this.time + 0.3;
      const region = this.query.regionAt(eye.x, eye.z);
      const dWater = this.query.distanceToWater(eye.x, eye.z, 40);
      let fall = 0;
      const falls = this.world.waterfalls;
      for (let i = 0; i < falls.length; i++) {
        const d = Math.hypot(falls[i].x - eye.x, falls[i].z - eye.z);
        const v = 1 - d / 70;
        if (v > fall) fall = v;
      }
      const tod = env.timeOfDay;
      const night = tod < 0.2 || tod > 0.8 ? 1 : tod < 0.27 ? (0.27 - tod) / 0.07 : tod > 0.73 ? (tod - 0.73) / 0.07 : 0;
      this.audio.setAmbience({
        region: REGION_AMBIENCE[region] ?? 'coast',
        altitude: Math.max(0, eye.y - 30),
        water: dWater < 0 ? 0 : 1 - dWater / 40,
        waterfall: fall,
        lava: region === Region.Kiln ? 0.4 : 0,
        wind: Math.min(1, w.wind + Math.max(0, eye.y - 90) / 120),
        rain: w.rain,
        night,
        underwater: this.underwater,
        thunder: this.weather === 'thunderhead' ? 0.8 : this.weather === 'downpour' ? 0.2 : 0,
      });
    }
  }
}
