// Loads every fighter kit (and, on the render side, every skin) by importing its module:
// each one registers itself with the sim / skin registries when it is evaluated.

const kits = import.meta.glob('../sim/fighters/*.ts', { eager: true });
const skins = import.meta.glob('../render/skins/fighters/*.ts', { eager: true });

let loaded = false;

/** Returns how many kit and skin modules are present. Importing this module already registered them. */
export function loadContent(): { kits: number; skins: number } {
  loaded = true;
  return { kits: Object.keys(kits).length, skins: Object.keys(skins).length };
}

export const contentLoaded = (): boolean => loaded;
