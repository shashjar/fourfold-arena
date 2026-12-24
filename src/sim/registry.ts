// Registries for everything the simulation looks up by name. Fighter modules
// call the define* functions at import time; `src/sim/fighters/index.ts`
// imports every fighter module so that all clients know the same definitions.

import type { ConstructDef, FighterDef, ProjectileDef, ZoneDef } from './types';

const projectiles = new Map<string, ProjectileDef>();
const zones = new Map<string, ZoneDef>();
const constructs = new Map<string, ConstructDef>();
const fighters = new Map<string, FighterDef>();

function put<T>(map: Map<string, T>, key: string, def: T, what: string): T {
  if (map.has(key)) throw new Error(`Duplicate ${what} definition: ${key}`);
  map.set(key, def);
  return def;
}

export const defineProjectile = (def: ProjectileDef): ProjectileDef => put(projectiles, def.arch, def, 'projectile');
export const defineZone = (def: ZoneDef): ZoneDef => put(zones, def.arch, def, 'zone');
export const defineConstruct = (def: ConstructDef): ConstructDef => put(constructs, def.arch, def, 'construct');
export const defineFighter = (def: FighterDef): FighterDef => put(fighters, def.id, def, 'fighter');

export function projectileDef(arch: string): ProjectileDef {
  const d = projectiles.get(arch);
  if (!d) throw new Error(`Unknown projectile: ${arch}`);
  return d;
}
export function zoneDef(arch: string): ZoneDef {
  const d = zones.get(arch);
  if (!d) throw new Error(`Unknown zone: ${arch}`);
  return d;
}
export function constructDef(arch: string): ConstructDef {
  const d = constructs.get(arch);
  if (!d) throw new Error(`Unknown construct: ${arch}`);
  return d;
}
export function fighterDef(id: string): FighterDef {
  const d = fighters.get(id);
  if (!d) throw new Error(`Unknown fighter: ${id}`);
  return d;
}
export const hasProjectile = (arch: string): boolean => projectiles.has(arch);
export const hasZone = (arch: string): boolean => zones.has(arch);
export const hasConstruct = (arch: string): boolean => constructs.has(arch);
export const hasFighter = (id: string): boolean => fighters.has(id);

/** Every registered fighter, in registration order. */
export const allFighters = (): FighterDef[] => [...fighters.values()];
/** Fighters offered at fighter select. */
export const playableFighters = (): FighterDef[] => allFighters().filter((f) => !f.hidden);
export const allProjectiles = (): ProjectileDef[] => [...projectiles.values()];
export const allZones = (): ZoneDef[] => [...zones.values()];
export const allConstructs = (): ConstructDef[] => [...constructs.values()];
