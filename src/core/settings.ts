// Player settings persisted in localStorage.

import { Emitter } from './events';

export type Quality = 'low' | 'medium' | 'high';

export interface Settings {
  playerName: string;
  quality: Quality;
  /** Render resolution multiplier applied on top of devicePixelRatio (0.5–1). */
  resolutionScale: number;
  fov: number;
  sensitivity: number;
  invertY: boolean;
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  ambienceVolume: number;
  screenShake: number;
  showFps: boolean;
  showDamageNumbers: boolean;
  /** Take reduced knockback ("go easy on me"). */
  easyMode: boolean;
  lastFighter: string;
  /** Tutorial prompts already dismissed. */
  seenTutorial: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  playerName: '',
  quality: 'medium',
  resolutionScale: 1,
  fov: 95,
  sensitivity: 1,
  invertY: false,
  masterVolume: 0.8,
  sfxVolume: 0.9,
  musicVolume: 0.5,
  ambienceVolume: 0.7,
  screenShake: 1,
  showFps: false,
  showDamageNumbers: true,
  easyMode: false,
  lastFighter: '',
  seenTutorial: false,
};

const KEY = 'fourfold.settings.v1';

export class SettingsStore extends Emitter<{ change: { key: keyof Settings; value: Settings[keyof Settings] } }> {
  readonly values: Settings;

  constructor() {
    super();
    this.values = { ...DEFAULT_SETTINGS };
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Settings>;
        for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
          if (typeof parsed[k] === typeof DEFAULT_SETTINGS[k]) (this.values as any)[k] = parsed[k];
        }
      }
    } catch { /* ignore */ }
  }

  get<K extends keyof Settings>(key: K): Settings[K] {
    return this.values[key];
  }

  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    if (this.values[key] === value) return;
    this.values[key] = value;
    try { localStorage.setItem(KEY, JSON.stringify(this.values)); } catch { /* ignore */ }
    this.emit('change', { key, value });
  }
}

/** Small JSON-backed store for progression data (records, secrets, mastery). */
export const loadJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? ({ ...fallback, ...JSON.parse(raw) } as T) : fallback;
  } catch {
    return fallback;
  }
};
export const saveJson = (key: string, value: unknown): void => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
};
