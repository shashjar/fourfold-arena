All names below are original to this design; existing games were used only for mechanics lessons (7 web searches run, sources at the end).

## Top 3 highest-leverage ideas
1. **One reaction table, six verbs.** Every hit is a `Touch(verb)`: HEAT (fire), WET and COLD (water's two stances), IMPACT (earth), GUST (air), SHOCK (storms, air's charged heavy). Every target (player, construct, boulder, ground cell) is a material plus status bits. `react[verb][material|status]` is ~40 data rows, run only on the host. Verbs change materials and each other; materials never change materials, so it is learnable in one session.
2. **One world-state grid drives gameplay and visuals.** 256×256 bytes at 4 m cells: wet, burning, scorched, frozen, mud, snow. The host steps it at 2 Hz and sends deltas; clients upload it as an R8 texture the terrain shader reads for scorch, frost and puddles.
3. **Weather is a global Touch.** Rain is WET on everything outdoors; heatwave is weak HEAT. The schedule is hashed from the match seed: zero bandwidth.

## Interaction matrix
| Touch → target | Effect | Consequence |
|---|---|---|
| HEAT ↔ WET (shots, puddles, Soaked, Burning) | **Scald** | Both cancel; steam cloud r 4 m, 5 s, blocks sight, 3 dmg/s |
| HEAT → ice, Frozen | **Thaw** | Ice takes ×3, leaves wet patch; Frozen ends |
| HEAT → grass, tree, wood | **Wildfire** | Cell burns 8 s, spreads 1 cell/2 s downwind, then scorched 90 s |
| WET → earth construct, dirt | **Slump** | Construct takes ×2 for 6 s; dirt becomes mud (−40% speed) |
| COLD → Soaked, water, wet patch | **Flash-freeze** | Frozen 1.2 s; water becomes ice sheet r 5 m, 15 s |
| IMPACT → Frozen, ice | **Shatter** | +50% damage; 6 m shard cone |
| HEAT, GUST → rock | **Bulwark** | Rock ignores heat, takes ×0.25 from gusts; slabs smother fire |
| GUST → fire patch or shot | **Flashfire** | 8 m flame tongue along the gust, ×1.5 damage |
| GUST → sand, rubble, clouds | **Gritstorm** | Dust cloud Blinds 2 s; gusts clear steam and fog |
| GUST → Soaked | **Windchill** | Chilled 4 s |
| SHOCK → Soaked, water, steam | **Arc** | Chains ≤6 m between Soaked targets, 0.6 s stun each |
| Any patch → carrier crossing it | **Carry** | Boulder, gust or shot inherits the tag (burning boulder) |

## Recommendations
2. **Materials and sources.** Reactive: grass (burns), trees (canopy burns off, trunk collider stays), wooden bridges and towers (collapse after 10 s burning, respawn at 120 s), water (freezes, conducts), snow (melts to wet). Lava deals 25 dmg/s and bounces you upward; WET crusts it over for 15 s. Sources give bonuses, never permission; clamp modifiers to 70–150%. Water within 12 m of water, snow or rain: regen ×1.5. Fire near burning cells: +20% damage; Soaked: −30%. Air while airborne: cooldowns −25%. Earth must be grounded to raise constructs: the one hard dependency worth keeping, since launching the earth fighter becomes counterplay. Cut as annoying: carried water ammo, rain disabling fire.
3. **Player terrain.** 6 live constructs per player (oldest crumbles), 48 global. Wall 20 s/120 HP; pillar 25 s/150 HP, rises 4 m in 0.3 s and launches whoever stands on it; ramp 30 s; ice path 15 s/60 HP; slab bridges 6 m, chain 3. Snap to a 1 m grid and 15° yaw so clients build identical colliders from `(castId, type, pos, yaw, hostTick)`; expiry is tick-based, HP host-owned. Refuse spawns overlapping a player, except pillars underfoot. No tunnels (heightfields can't); give earth a burrow dash. Toys: pillar-launch a friend then gust them mid-air, ramp plus ice ski jumps, staircases to lookouts, forts.
4. **Weather.** One 60 s event every 150 s, 15 s telegraph (sky tint, wind audio, HUD icon). *Downpour*: everyone outdoors Soaked, no fire spread, mud. *Gale*: 8 m/s² push on airborne bodies only, fire spreads ×2 downwind. *Heatwave*: Soaked and ice last half as long, fire patches +50%. *Tremor*: three pulses, each a 2 s rumble then 50% max-HP damage to all constructs. *Fog*: 25 m visibility; gusts clear a 10 m bubble. *Thunderhead*: lightning hits the tallest thing in a marked ring every 5 s (1.5 s warning), so pillars are lightning rods. Final minute: *the Hush*, darkness lit only by element glow.
5. **Statuses** (bitfield plus expiry tick, host-owned). Burning 5 s, 4 dmg/s. Soaked 8 s. Chilled 4 s, −25% speed; COLD again → Frozen 1.2 s. Mired 1.5 s: can't move, can cast, immune to knockback. Launched until landing: +25% knockback taken, no earth constructs. Shocked 0.6 s. Blinded 2 s. After any hard CC, 4 s immunity.
6. **Physics toys, best three per engineering hour.** (a) Knockback scaled by missing health (×1 to ×2.5) with cliffs, lava and deep water as ring-outs; host confirms the hit, the victim's client applies the impulse, so no rubber-banding. (b) Vertical launch volumes (pillars, thermals above burning cells, geysers): one cylinder trigger. (c) Ice: ground acceleration ×0.15. Fourth: ≤12 host-simulated sphere boulders.
7. **Sync rule.** Deterministic from the cast event: shape, position, lifetime. Host-arbitrated: damage, HP, statuses, reactions, grid cells, boulders. Client-local: own movement, particles. Late joiners get the RLE'd grid (<2 KB) plus the construct list.

## 3 traps to avoid
1. **Hard counters and requirements.** If rain switches fire off or a desert starves water, someone's evening is ruined.
2. **Real simulation.** No fluids, voxels or per-client rigid bodies. Cap burning cells at 300 and clouds at 6; stacked alpha-blended smoke is what kills integrated GPUs.
3. **Reaction sprawl and stun chains.** Stop at 12 reactions, each with distinct colour and sound; without CC immunity, Soak → Freeze → Shatter is a death loop.

Sources: [chemistry-engine talk recap](https://gamesbeat.com/the-legend-of-zelda-breath-of-the-wild-makes-chemistry-just-as-important-as-physics/), [surface combinations](https://www.gamepressure.com/originalsinii/environmental-effects-and-combinations/zea274), [weather in multiplayer](https://www.ea.com/games/battlefield/news/battlefield-1-weather), [immersive sims](https://en.wikipedia.org/wiki/Immersive_sim)
