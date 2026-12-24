# Brief: writing a fighter kit

You are writing the gameplay kit of fighters for "Fourfold Arena", an original browser game: online
multiplayer, first-person, 3D elemental martial-arts combat. Everything is original to this game: never use
names, characters, moves or designs from any existing show, film, book or game.

Repo: /home/user/fourfold-arena — Vite 8, TypeScript 7 (strict), ES modules, vitest.

## Rules (several engineers are working in this same checkout right now)
1. Create or modify ONLY your own files: `src/sim/fighters/<id>.ts` and `tests/fighter-<id>.test.ts` for each of
   your fighters. Never touch other files. If the engine or contract lacks something you need, work within what
   exists and describe the gap in your report.
2. Never run a git command that changes state (no add, commit, push, checkout, stash, reset, clean).
3. No new npm dependencies. No three.js and no DOM in kit code: it runs under Node for tests and bots.
4. Ship finished code: every move fully works; no TODOs, stubs or placeholders.
5. `npx tsc --noEmit` must show no errors in your files (ignore errors in files you do not own).
6. Tests: `npx vitest run tests/fighter-<id>.test.ts`.

## Read first
- `docs/DESIGN.md` §3 (controls, numbers, element identity, chemistry) and §7 (who decides what).
- `docs/ideation/roster.md` — your fighters' kits, the balance framework and the element identities. The
  roster's slot letters map to ours: P → `strike`, H → `heavy`, S → `signature`, Q → `tech1`, E → `tech2`,
  Shift → `mobility`, F → `guard`, R → `ultimate`.
- `src/sim/types.ts` — the contract (AbilityDef, ProjectileDef, ZoneDef, ConstructDef, GuardDef, PassiveDef,
  FighterDef, HitSpec, Status, ISim, PoseId, IconId, AbilityAi).
- `src/sim/kit.ts` — helpers and worked examples (`hitSpec`, `chain`, `step`, `charged`, `strikeTarget`, …) and
  the things the types do not say. `src/sim/registry.ts` — `defineProjectile`, `defineZone`,
  `defineConstruct`, `defineFighter`.
- `src/sim/chemistry.ts` — shared archetypes (`chem.steam`, `chem.fire`, `chem.ice`, `chem.mud`, `chem.dust`)
  and how verbs react; use verbs honestly so chemistry works for your fighter.
- `tests/helpers/` (`harness.ts`, `kit.ts`, `world.ts`) and `tests/sim*.test.ts` — how to drive fighters in a
  test world, press buttons over time, advance the clock and inspect results.
- Skim `src/sim/actions.ts`, `src/sim/projectiles.ts`, `src/sim/zones.ts`, `src/sim/constructs.ts` and
  `src/sim/resolve.ts` where you need exact behaviour.

## What to produce, per fighter
One module `src/sim/fighters/<id>.ts` that registers everything at import time and exports the definition:
`export const <ID> = defineFighter({ ... })` with id `<id>` (lower-case first name: `ines`, `oskar`,
`ottoline`, `idris`, `teo`, `honoria`, `miri`, `tobias`, `tamsin`, `ansel`).

- All eight slots, the guard and the passive, faithful to the roster's intent. The roster's numbers are
  untested first-pass values: keep damage, health and cooldowns close to them, but make each move obey the
  rules below and feel right in this engine. Where the roster and the rules disagree, the rules win.
- Naming: ability ids, projectile / zone / construct archetypes and cue names are `<id>.<camelCaseMove>`.
- Every ability has `name`, a one-sentence `text` a player can act on, an `icon` (IconId), a `pose` per step
  chosen from PoseId to match the roster's "Hands" line, and `ai` hints so bots can use it.
- `colors` from the roster's three hex values, `maxHp`, `move` overrides where the roster implies them
  (heavier / faster / double jump via `airJumps` / glide), `quote` from the roster, a two-sentence `bio` in
  the same voice, `difficulty`, `role`, `school`, `faction`, `element`.
- Use `sim.cue(name, f, {...})` for anything the visuals need to know that is not an entity or an action:
  telegraph rings and lines before big hits (the shared names `telegraph.circle`, `telegraph.line` and
  `telegraph.cone` take `pos`, `dir`, `scale` = radius or length in metres, `dur` = seconds until impact),
  plus your own cues for special moments (a tether snapping taut, a heal pulse, a stance).
- At the top of the file, a comment block `PRESENTATION NOTES`: for each move, two or three lines on how it
  should look and sound (shape, colour, motion, weight), and a list of every archetype and cue you emit with
  the meaning of `pos`, `dir`, `scale`, `dur` and `target` for each cue. The effects artist will work only
  from this block.

## Rules every kit obeys
- Strikes: 0.08–0.2 s windup, low damage (7–24), free to spam; chains of 2–4 beats with a stronger last beat.
- Heavies: charged (`hold`), minimum hold at least 0.3 s; they break guard (`guardBreak`) and are `weight:
  'heavy'`. Techniques and signatures: at least 0.28 s windup. Anything above 50 damage: at least 0.5 s with
  a telegraph cue. Ultimates are `weight: 'ult'`, never one-shot a full-health fighter, and always telegraph.
- Projectiles 14–55 m/s (only lightning faster, and only after a charge). Melee reaches about 2.6–3.5 m.
- Hard control (Frozen, Rooted, Shocked, Launched) at most 1.5 s per application.
- Mobility is fun and safe to use anywhere: it must behave sensibly in the air, against walls, at cliff
  edges and in water, and never strand or kill its user.
- Nothing may depend on where the fighter stands except earth constructs needing the ground.
- Knockback values are speeds in m/s before health scaling: light hits 2–4, heavies 8–14, launches use
  `knockUp` 6–11.
- Keep per-tick work tiny and allocation-free; never keep references to reused vectors or arrays.

## Tests (at least 14 per fighter)
Each slot does what its text says against a dummy or a second fighter in the test harness (damage, statuses,
knockback direction, cooldown, Breath / ultimate cost); strike DPS and full-heavy damage sit inside the
balance framework; time to defeat a 200-health dummy with sensible play is 4–9 s; mobility covers its
distance and is safe in the air and against a wall; the guard flavour and the passive work; the ultimate
needs a full meter; using every move with no target, at a cliff edge and while airborne throws nothing;
definitions are registered once; every ability has text, icon, pose and ai hints.

## Final report (under 300 words per fighter)
Each move in one line (name, what it does, key numbers); every deviation from the roster and why; the
archetype and cue list; anything the engine could not express; test count and result.
