# Fourfold Arena — design

An original first-person elemental martial-arts game for the browser: pick a fighter, share a link, and
spar with friends on a hand-built island. Everything in it — names, people, places, look, moves — is
original to this game.

This document records the decisions. The research behind them is in `docs/ideation/`:
`combat-feel.md`, `element-systems.md`, `world.md`, `modes-social.md`, `roster.md`,
`art-direction.md`, `netcode.md`. Where a report and this document disagree, this document wins.

## 1. Pillars

1. **The elements feel physical.** Every move has weight: a wind-up you can read, a release that kicks
   the camera, an impact that throws people. Stone launches, water drags, fire snowballs, air displaces.
2. **The island is worth walking.** A painted diorama you can read at a glance and want to climb.
3. **Link → fighting in ten seconds.** No accounts, no ready-up, no menus between friends and a fight.
4. **Forgiving under latency.** Slow, readable projectiles; generous timing windows; nobody's defence
   depends on another machine.

## 2. The world: the Isle of Quire

A drowned caldera about 700 m across that a vanished people, the **Tuners**, turned into one vast
instrument of bells. Each generation the four schools of **Callers** gather here for the **Reckoning**.
Two factions supply the cast: the **Concord** and the **Ashen Court**.

| Where | What |
|---|---|
| Centre | **The Bowl**, a crater lake, and **the Rest**: a 90 m basalt needle with a cracked, silent bell |
| South-west shelf | **Tuning Green**, the hub: gong, duel ring, lesson stones, practice dummies, pier |
| North | **Reedcrown** (air): pale karst pinnacles to 142 m, Tremolo Falls, hot springs, the Treble Stair |
| North-east | **The Bellows**: a gorge with a periodic updraft and a rank of wind-sung bronze flues |
| East | **Kiln Chorus** (fire): basalt terraces, a lava rift, the Glasswalk bridges, the Crucible |
| South | **Scale Terraces** (water): eight stepped pools and waterfalls down to the sea |
| South-east / offshore | **Sighing Fen** marsh; **the Tines** sea stacks, reached by a low-tide causeway |
| West | **Drumhead** (earth): mesas, canyons, the Knuckles, Half-Cast Quarry, sinkholes |
| North-west | **Hush Grove**, where sound is muffled |
| Ring | **The Round**, a road circling the lake; four rivers, **the Strings**, run from lake to sea |

Things to find: four bell shrines (**the Voices**, one per element). Ringing all four makes the Rest
toll and drains the lake 12 m for three minutes, exposing a sunken chamber, **the Fifth Voice**. Twelve
waystones carry inscriptions; about forty chime-seeds line good traversal routes; a wind harp, echo
stones and quarry bells can be played. Finds are kept in a local **Songbook**.

Time: a 14-minute day. The tide moves ±1.2 m every four minutes. Weather: one 60-second event roughly
every 150 seconds, telegraphed 15 seconds ahead — Downpour, Gale, Heatwave, Fog, Thunderhead — and
**the Hush** (dark, still, lit by element glow) for a match's final minute.

All coordinates live in `src/world/gen/layout.ts`.

## 3. Combat

### Controls

| Input | Slot | What it does |
|---|---|---|
| WASD, Space, Ctrl | — | Move, jump, crouch; crouch at speed slides |
| Left mouse, tap | `strike` | Light chain (2–4 beats) |
| Left mouse, hold | `heavy` | Charged heavy; releases on button-up |
| Right mouse, hold | `guard` | Guard: frontal, cuts damage, drains Breath |
| Right mouse, tap | `guard` | **Turn**: a 0.25 s window that sends a projectile back or clashes a melee blow |
| Q | `signature` | Short-cooldown signature move |
| E, F | `tech1`, `tech2` | Two techniques on longer cooldowns |
| Shift | `mobility` | Movement ability |
| R | `ultimate` | Ultimate, when the meter is full |
| G / middle mouse / B / Tab / H | — | Interact / ping / emote wheel / scoreboard / change fighter |

The strafe key held at a Heavy's release bends it: left/right hooks the shot, back lobs it.

### Numbers that hold everywhere

- **Health** 175 (light), 200, 225–250 (heavy). Regenerates 12/s after 6 s unhurt.
- **Breath** 100. Strike 5, Heavy 25, Turn 12 (a successful Turn refunds 20), guard 8/s held plus
  0.6 per point blocked (double from heavies). Regenerates 30/s after 0.8 s without spending. At zero you
  are **winded**: strikes do 60% and a blocked hit breaks your guard (1.2 s stagger). You can always attack.
- **Guard** blocks 70% from the front 140°. Heavies and shoves beat it; it beats strikes.
- **Wind-ups**: strikes 0.08–0.2 s (they are weak and their projectiles are slow); heavies and techniques at
  least 0.28 s; anything above 50 damage at least 0.5 s with a visible tell.
- **Projectiles** travel 14–55 m/s; only lightning is faster, and it has to charge.
- **Knockback** grows with the victim's missing health, ×1 at full to ×2 at empty.
- **Hard control** (Frozen, Rooted, Shocked, Launched-by-control) lasts at most 1.5 s, then 4 s immunity.
- **Ultimate** fills 1% per 8 dealt, 1% per 16 taken, 0.3%/s. About one a minute in a real fight.
- **Time to defeat** about 8–12 s in a duel, 3–4 s when two focus one.
- Run speed 6.4 m/s (per-fighter variation), jump clears about 1.3 m.

### Feel

Hit-stop freezes only the attacker's arms and the victim's body (45 / 90 / 140 ms), never the
simulation. The camera kicks (pitch 0.6° light, 1.8° heavy) and springs back; FOV punches +2° / +5° /
+8° on light / heavy / dash; being hit rolls the view 2–3° toward the blow and jolts the HUD. A final
blow slows the two fighters' visuals to 0.35× for a quarter second. Hits tick upward in pitch along a
chain. Impacts have three sound layers: transient, element body, sub drop.

### Element identity

| | Rhythm | Range | Trade |
|---|---|---|---|
| Water | Legato; chains flow, drag and reposition | 5–15 m | Low commitment, no burst |
| Earth | Stomp, then impact; always telegraphed | Fists, and wherever the ground reaches within 15 m | Plants your feet; buys lasting constructs and an unmovable body |
| Fire | Fast staccato that snowballs | Short to mid, straight lines | Committed forward; weak guard |
| Air | Off-beat hit-and-leave | Mid, with the vertical to itself | Least health and damage, most displacement |

### Chemistry

Every hit carries a **verb**: HEAT, WET, COLD, IMPACT, GUST or SHOCK. Verbs react with statuses and
with things in the world. Verbs change materials; materials never change each other.

| Verb meets | Result |
|---|---|
| HEAT ↔ Soaked / water / WET shot | **Scald** — both cancel into a steam cloud that blocks sight |
| HEAT → Frozen / ice | **Thaw** — ice takes ×3; Frozen ends |
| HEAT → wood, grass | **Wildfire** — a burning patch |
| WET → earth construct | **Slump** — the construct takes ×2 for 6 s |
| COLD → Soaked / water | **Flash-freeze** — Frozen 1.2 s; water becomes an ice sheet |
| IMPACT → Frozen / ice | **Shatter** — +50% damage and a shard burst |
| GUST → fire patch or shot | **Flashfire** — a tongue of flame along the gust |
| GUST → clouds | Clears steam, dust and fog |
| GUST → Soaked | **Windchill** — Chilled |
| SHOCK → Soaked / water | **Arc** — more damage, longer Shock, chains to Soaked neighbours |

Statuses: Burning (damage over time), Soaked, Chilled (slow), Frozen, Rooted, Launched, Shocked,
Blinded, Slowed, Hushed (techniques locked), plus the helpful Hasted, Fortified and Shielded.

Constructs (walls, pillars, slabs, ice sheets): at most 6 per fighter and 48 in the world; the oldest
crumbles. A rising pillar launches whoever stands on it. Earth must be on the ground to raise one.
The environment amplifies and never gates: nothing is ever switched off by where you stand.

## 4. Roster

Ten fighters, all original. Full kits with numbers are in `docs/ideation/roster.md`; that file's slot
letters map to ours as P → `strike`, H → `heavy`, S → `signature` (Q key), Q → `tech1` (E key),
E → `tech2` (F key), Shift → `mobility`, F → `guard` (right mouse), R → `ultimate`.

| # | Fighter | School, faction | Role | Health |
|---|---|---|---|---|
| 1 | **Ines Varga**, "the Ferrywoman" | Tidecaller, Concord | All-rounder | 200 |
| 2 | **Oskar Brandvold**, "the Icecutter" | Tidecaller (ice), Ashen Court | Trap controller | 200 |
| 3 | **Ottoline "Nan" Brask**, "the Keystone" | Stonecaller, Concord | Anchor, grappler | 250 |
| 4 | **Idris Sabbagh**, "the Sifter" | Stonecaller (sand), Ashen Court | Ambusher | 175 |
| 5 | **Teo Ferreira**, "the Lamplighter" | Embercaller, Concord | Rushdown | 200 |
| 6 | **Honoria Morcant**, "the Verdict" | Embercaller (lightning), Ashen Court | Charge artillery | 175 |
| 7 | **Miri Sandoval**, "Loose Thread" | Galecaller, Ashen Court | Skirmisher | 175 |
| 8 | **Tobias Grote**, "the Carillon" | Galecaller (sound), Concord | Displacement bruiser | 225 |
| 9 | **Tamsin Okoro**, "the Bottler" | Non-Caller, Concord | Toolbox trapper | 200 |
| 10 | **Ansel Aldane**, "the Quiet" | Nullifier, Ashen Court | Anti-caster brawler | 225 |

Build order: Ines, Ottoline, Teo, Miri (one per element, four archetypes), then the other six.

## 5. Modes and social flow

**The lobby is the world.** Joining a link puts you on Tuning Green beside your friends, where sparring
is always on. The host strikes the gong (or uses the Tab menu) to start a mode after a 15-second banner.

| Mode | Rules |
|---|---|
| **Free roam** | No timer. Explore, spar, respawn at the nearest camp. |
| **Duel Ring** | Two step into the ring: best of 3, 45 s rounds, winner stays. |
| **Ledgefall** | Sumo on a floating platform whose tiles crumble. No health, only knockback. First to 5. |
| **Scramble** | Free-for-all, 6 minutes or 15 KOs. The leader glows and is worth 2. |
| **Colossus** | One giant against everyone; land the final blow to become it. First to 12 as Colossus. |
| **Last Lantern** | Co-op: defend a lantern through 10 waves of elemental creatures. |

- Bots fill a lobby to four fighters and leave as people arrive. Four temperaments — Brawler, Kiter,
  Turtle, Show-off — each with a tell and a flaw; difficulty drifts toward even matches.
- First minute: a name card over the live world, one glowing dummy and one prompt at a time; the rest of
  the kit appears as contextual prompts. Returning players skip it.
- After every match: a 20-second **award ceremony** with one funny title per player, and a result card.
- Pings, a six-emote wheel, wisp spectating while down, **Second Wind** for anyone on a losing streak.
- Quick play uses six well-known public room codes; private rooms use a five-character code in the link.

## 6. Look and sound

A **gouache diorama**: chunky faceted forms, painted gradients, tinted shadows, long atmospheric
perspective, no photographic texture. Elemental colour is reserved for the elements and glows.
All geometry, shaders, particles, sounds and music are generated in code; the game downloads no assets.
The score is generative, built from bell, metallophone and bowed-bronze voices.

## 7. Architecture

- **Client** — Vite, TypeScript, three.js. Static site, no game server.
- **Network** — WebRTC through PeerJS; the lobby's creator is the host, star topology. One reliable
  ordered channel for events, one unreliable channel for 30 Hz fighter state.
- **Authority**
  - Each client owns its own fighter: movement, health, Breath, statuses, cooldowns.
  - The attacker's client decides that a hit *landed* (against what it sees) and sends a claim.
    The victim's client decides what it *did* (guard, Turn, dodge frames, chemistry), applies it, and
    broadcasts the result. Defence is therefore always local and immediate.
  - Lasting hazards (zones) are checked by each potential victim against itself.
  - The host owns the room: mode, phase, scores, weather and time, construct health, and the bots.
  - Every ability, projectile, zone and construct is spawned from a small replicated event and then
    simulated identically everywhere; only the owner's copy has consequences.
- **Source layout** — `src/core` (math, input, loop, settings), `src/world` (data contract, generation,
  rendering), `src/sim` (physics, combat simulation, fighters), `src/net`, `src/render` (renderer, sky,
  materials, effects, avatars), `src/audio`, `src/ui`, `src/game` (the app: session, modes, bots, glue).
  `dev/` holds per-subsystem demo pages; `tests/` holds unit tests; `tools/` holds headless helpers.
