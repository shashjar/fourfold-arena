// Entity views: every projectile, zone and construct of the sim gets a view
// from the skin registry at spawn, is updated every frame and ended with the
// reason it went away.

import { v3, type Vec3 } from '../../core/math';
import type { Construct, Entity, Projectile, RemoveReason, Zone } from '../../sim/types';
import type { Surface } from '../../world/api';
import { constructSkin, projectileSkin, zoneSkin, type ConstructView, type EntityView } from '../skins/api';
import { PALETTE, impactSound, poseIsLegs, poseSide, puff, setV, sfx, vfxElement } from '../skins/util';
import type { Stage } from './fighters';

/** Seconds over which the viewed fighter's projectile slides from the hand onto its simulated path. */
const MERGE_TIME = 0.1;

interface Rec {
  e: Entity;
  view: EntityView<Entity> | null;
  /** The view has played its ending (a stopped remote copy) and only waits for the sim to drop the entity. */
  ended: boolean;
  /** Stand-in handed to the skin while the projectile is still leaving the hand: the real one with a shifted `pos`. */
  proxy: Projectile | null;
  ox: number; oy: number; oz: number;
  mergeT: number;
}

const tA = v3(), tB = v3();
let warned = 0;
function complain(what: string, arch: string, err: unknown): void {
  if (warned++ < 12) console.error(`[combat] ${what} skin for "${arch}" failed`, err);
}

export class EntityViews {
  private readonly recs: Rec[] = [];
  private readonly byId = new Map<number, Rec>();

  constructor(private readonly st: Stage) {}

  get count(): number { return this.recs.length; }

  spawn(e: Entity): void {
    if (this.byId.has(e.id)) return;
    const st = this.st, fx = st.fx;
    const rec: Rec = { e, view: null, ended: false, proxy: null, ox: 0, oy: 0, oz: 0, mergeT: 0 };
    try {
      if (e.kind === 'proj') {
        let shown: Projectile = e;
        if (e.owner === st.viewId && st.fp && !e.def.hugGround && st.sim.time - e.born < 0.12) {
          const hand = this.handOf(e);
          if (hand) {
            const dx = hand.x - e.pos.x, dy = hand.y - e.pos.y, dz = hand.z - e.pos.z;
            const d = Math.hypot(dx, dy, dz);
            if (d > 0.02 && d < 1.8) {
              const proxy = Object.create(e) as Projectile;
              proxy.pos = v3(hand.x, hand.y, hand.z);
              rec.proxy = proxy;
              rec.ox = dx; rec.oy = dy; rec.oz = dz;
              shown = proxy;
            }
          }
        }
        rec.view = projectileSkin(e.arch, e.def.element)(fx, shown) as EntityView<Entity>;
      } else if (e.kind === 'zone') {
        rec.view = zoneSkin(e.arch, e.def.element)(fx, e) as EntityView<Entity>;
      } else {
        rec.view = constructSkin(e.arch, e.def.element)(fx, e) as EntityView<Entity>;
      }
    } catch (err) {
      complain(e.kind, e.arch, err);
      rec.view = null;
    }
    this.recs.push(rec);
    this.byId.set(e.id, rec);
  }

  /** The hand the viewed fighter is throwing with right now, or null when the throw comes from the legs. */
  private handOf(p: Projectile): Vec3 | null {
    const st = this.st;
    const owner = st.sim.fighters.get(p.owner);
    const act = owner?.action;
    const pose = act ? act.ability.steps[act.step]?.pose : undefined;
    if (pose && poseIsLegs(pose)) return null;
    const side = pose ? poseSide(pose) : 1;
    if (side !== 0) return st.fx.hand(p.owner, side, tA);
    st.fx.hand(p.owner, -1, tA);
    st.fx.hand(p.owner, 1, tB);
    return setV(tA, (tA.x + tB.x) / 2, (tA.y + tB.y) / 2, (tA.z + tB.z) / 2);
  }

  remove(e: Entity, reason: RemoveReason, pos: Vec3, normal: Vec3 | null, surface: Surface | null): void {
    const rec = this.byId.get(e.id);
    if (!rec) return;
    this.byId.delete(e.id);
    const i = this.recs.indexOf(rec);
    if (i >= 0) { this.recs[i] = this.recs[this.recs.length - 1]; this.recs.pop(); }
    if (rec.view && !rec.ended) {
      try { rec.view.end(reason, pos, normal, surface); } catch (err) { complain(e.kind, e.arch, err); }
    }
  }

  update(dt: number): void {
    const recs = this.recs, now = this.st.sim.time;
    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i];
      const view = rec.view;
      if (!view || rec.ended) continue;
      const e = rec.e;
      let shown = e;
      if (e.kind === 'proj') {
        if (e.stopped) {
          // a copy of someone else's projectile that ran into the world or ran out here: end it where it is
          // (the owner's word on what happened arrives a moment later and is then ignored)
          const spent = now - e.born >= e.def.life || (e.def.range !== undefined && e.travelled >= e.def.range - 0.05);
          rec.ended = true;
          try { view.end(spent ? 'expire' : 'world', e.pos, null, null); } catch (err) { complain(e.kind, e.arch, err); }
          continue;
        }
        const proxy = rec.proxy;
        if (proxy) {
          rec.mergeT += dt;
          const t = rec.mergeT / MERGE_TIME;
          if (t >= 1) {
            rec.proxy = null;
          } else {
            const k = (1 - t) * (1 - t);
            setV(proxy.pos, e.pos.x + rec.ox * k, e.pos.y + rec.oy * k, e.pos.z + rec.oz * k);
            shown = proxy;
          }
        }
      }
      try {
        view.update(dt, shown);
      } catch (err) {
        complain(e.kind, e.arch, err);
        rec.view = null;
      }
    }
  }

  bounce(p: Projectile, pos: Vec3, normal: Vec3): void {
    const st = this.st, el = p.def.element;
    st.vfx.impact(vfxElement(el), pos, normal, 0.6);
    puff(st.vfx, 'hitSparks', pos, 0.8, PALETTE[el].body, 1, normal);
    sfx(st.audio, impactSound(el, 'light'), pos, 0.6, 1.15);
  }

  constructHit(c: Construct, damage: number, pos: Vec3): void {
    const rec = this.byId.get(c.id);
    const view = rec?.view as ConstructView | null | undefined;
    if (!view || !view.hit) return;
    try { view.hit(damage, pos); } catch (err) { complain('con', c.arch, err); }
  }

  /** End every view (the sim is going away or being reset). */
  clear(): void {
    const recs = this.recs;
    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i];
      if (rec.view && !rec.ended) {
        try { rec.view.end('cancel', rec.e.pos, null, null); } catch (err) { complain(rec.e.kind, rec.e.arch, err); }
      }
    }
    recs.length = 0;
    this.byId.clear();
  }
}

export type { Zone };
