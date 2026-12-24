# Fourfold Arena — modes, social flow, onboarding, solo

All names below are original to this game. No files were written.

## Top 3 highest-leverage ideas
1. **The lobby is the world.** Link → name → standing beside friends in under 10 s. Modes start from a gong in the hub; sparring is always on.
2. **One KO rule everywhere: knockback grows with damage; falls and hazards eliminate.** Big launches read in first person, forgive 150 ms latency, and every mode reuses the rule.
3. **A 20-second award ceremony after every match.** Stat counters become funny titles, one per player, plus a copyable result card. Cheapest feature, biggest voice-call payoff.

## 1. Modes, ranked by fun per effort
1 Free-roam hub with duel ring · 2 Ring-out sumo · 3 Free-for-all · 4 Juggernaut · 5 Co-op waves · 6 Shrinking arena · 7 Team battle · 8 Shrine hold · 9 Tag/infection · 10 Races. Build 1–5; 6 is a variant of 2. Skip a standalone duel ladder: six people waiting.

- **Hub + Duel Ring** — no timer. Two players step into the ring: best of 3, 45 s rounds, winner stays. Laughs: ambushing a friend mid-sentence.
- **Ledgefall (sumo)** — floating 30 m platform whose tiles crumble from 20 s. No health, only knockback. 60–90 s rounds, first to 5 (~9 min). Yells: double ring-outs, self-KOs, last-tile standoffs.
- **Scramble (FFA)** — 6 min or first to 15 KOs, 3 s respawn. Leader glows and is worth 2. Yells: KO steals, everyone dog-piling the leader.
- **Colossus (juggernaut)** — one player grows 1.5×, halved cooldowns, 150 HP per hunter, −15% speed, visible through walls. Final blow makes you the Colossus. Only KOs as Colossus score; first to 12, 8 min cap. Yells: last-hit theft, instant betrayal.
- **Last Lantern (co-op waves)** — defend a lantern from elemental creatures: 10 waves, ~12 min, bosses at 5 and 10. Revive by a 3 s hold or at wave end. Friendly knockback on, friendly damage off; accidental launches into the swarm are the joke.

## 2. Lobby as a place
- No ready-up. Host strikes the gong (or Tab menu) → 15 s banner "Ledgefall starting — hold F to sit out".
- After a match, three mode stones appear for 12 s; stand on one to vote. Host breaks ties.
- Swap fighter anytime in the hub via a radial (C); in matches only on respawn.
- Late joiners land in the hub, or mid-match as a spectating wisp that spawns at the next respawn or round (FFA: immediately, at the lowest current score). Teams: auto-join the smaller side.
- Bots fill to 4 fighters; one leaves when a human arrives.

## 3. First 60 seconds
- 0–5 s: name card (pre-filled random two-word name) over a live view of friends moving.
- 5–25 s: spawn facing one glowing dummy 8 m away with a single prompt: strike. It flies. Next: dash. Next: guard a slow incoming boulder.
- 25–60 s: released into the hub. The other five actions appear as contextual prompts when first relevant, fading after two successful uses. A bottom icon bar always shows keys; hold Tab for the full kit.
- Sprout shield: until 3 hits landed, newcomers take 50% knockback and show a sprout icon. Returning players (localStorage flag) skip all of it.

## 4. Expression, ranked by value per effort
1. **Awards**: "Slow Roast — 41 s on fire", "Frequent Flyer — 212 m airborne", "Gravity's Favourite — 6 self ring-outs".
2. **Pings** (middle mouse: world marker + chime).
3. **Emote wheel**, 6 emotes; the taunt locks you for 1.5 s.
4. **Result card** (canvas → PNG, copy button).
5. **Element marks**: scorch, frost and carved-stone decals lasting 60 s, mostly free from combat VFX.
6. **Photo mode**.
7. Skip: highlight replays (use a text line, "Longest launch: 84 m") and quick chat (they are on voice).

## 5. Fairness
- Leader bounty (+1) does most anti-snowball work; no persistent power-ups inside a match.
- **Second Wind**: 3 deaths without a KO → +15% knockback dealt and +25% energy regen until your next KO. Show it openly; hidden rubber-banding breeds distrust.
- Self-set "go easy on me" toggle (take 75% knockback); host per-player sliders (50–150%).
- Respawn 3 s in FFA, 10 s waves in team modes; no wait above 90 s anywhere.

## 6. Spectating and downtime
Dead players become free-flying wisps: click to follow anyone, plus one action on a 10 s cooldown — a cheer flare, or in Ledgefall choosing the next tile to crumble. Passive spectating is where people alt-tab.

## 7. Retention (prototype scope)
Worth it: personal records per mode and fighter; a secrets journal (12 hidden places, each unlocking a trail or sash colour); 5 mastery tiers per element from simple counters; one date-seeded Daily Trial with a local best. Skip: currencies, XP bars, challenge-card decks.

## 8. Solo
- Four bot temperaments, each with a tell and an exploitable flaw: Brawler (rushes, never guards after a heavy), Kiter (retreats, panics up close), Turtle (over-guards), Show-off (emotes after every KO, open for 1.5 s). Reaction 250–450 ms, aim error 4–10°, deliberate whiffs 15–30%. Difficulty shifts one tier after two straight round wins or losses.
- Dojo in the hub: eight 20 s lesson stones.
- Solo trials: "10 ring-outs in 40 s"; a parkour run against your own stored ghost.
- Last Lantern scales to one player.

## 9. Quick play with strangers
Defer: it needs a lobby directory, which the no-backend constraint rules out. If built later: generated names only, no text chat (emotes and pings), host kick plus local mute/hide, fixed mode rotation, 8-player cap.

## 3 traps to avoid
1. **Mode sprawl before the core 30 seconds feels great.** Ship three modes on one rule set first.
2. **Any state where a player waits over 90 s without agency**: ready-up screens, long eliminations, menu lobbies.
3. **Precision that latency breaks.** No parry windows under 300 ms; host arbitrates knockback; favour big, readable moves.

## Sources
Eight searches, summaries only (pages could not be fetched); mostly designer commentary, not studies.
- [Jackbox design principles](https://www.builtinchicago.org/articles/jackbox-games-design-party-pack)
- [Frictionless link-join write-up](https://dev.to/7xgames/building-a-frictionless-real-time-multiplayer-game-with-nextjs-firebase-4bnk)
- [Asymmetrical design](https://www.gamedeveloper.com/design/the-never-ending-challenge-of-asymmetrical-design)
- [Onboarding techniques](https://create.roblox.com/docs/production/game-design/onboarding-techniques)
- [Post-match mini-achievements](https://code.tutsplus.com/a-mini-post-on-post-match-mini-achievements--cms-23874t)
- [Comeback mechanics](https://www.leagueoflegends.com/en-us/news/dev/quick-gameplay-thoughts-2-25-comeback-mechanics/)
- [Keeping dead players busy (GDC)](https://gdcvault.com/play/1027308/Keep-Players-Busy-When-They)
- [Bot AI smoke and mirrors](https://techradar.com/news/gaming/shouldn-t-our-enemies-be-smarter-by-now-gaming-ai-s-tricky-problem-of-smoke-and-mirrors-1245180/2)
