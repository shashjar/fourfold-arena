# Fourfold Arena: combat feel

All names, moves and mechanics below are original to this game; existing games are cited only for mechanics lessons.

## Top 3 highest-leverage ideas

**1. Latency-absorbing wind-ups + defender arbitration.** Every attack has a ≥280 ms wind-up; remote clients shorten the displayed wind-up by their one-way latency (cap 150 ms), so releases sync on every screen. Projectiles are slow (18–38 m/s), so each victim's own client decides hit, Guard or Turn. Defence feels local for everyone, not only the host.

**2. Movement state is the move selector.** No extra keys or gestures: grounded / airborne / sprint-sliding change only the Heavy and the Shove. Eight inputs yield ~12 techniques per element, and the body picks the technique.

**3. One Breath bar that creates rhythm.** Basics and defence spend Breath; regen starts only after 0.8 s without spending. Fights pulse burst → reposition → burst, and "they're out of Breath" is a punish cue anyone can read.

## Recommendations

**1. Loop.** Range bands: near 0–4 m, mid 4–15, far 15–35. Triangle: Strike beats Shove (300 ms startup), Guard/Turn beats Strike, Shove breaks Guard. Ten seconds: A throws a 3-beat light chain from 12 m; B strafes beat one, Turns beat two back, dashes close; A charges a Heavy; B dashes through the release and chains into A's 420 ms recovery; A, at 15 Breath, can't guard and must flee. Every second: which band, spend or bank 30 Breath, Guard (safe) vs Turn (risky, steals tempo) vs dash.

**2. Controls.**
- WASD, Space jump, Ctrl crouch/slide.
- LMB tap: 3-hit light chain. LMB hold: Heavy (charge 0.35–0.9 s).
- RMB hold: Guard. RMB tap: Turn (redirect).
- F: Shove, the secondary: short-range guard-breaker.
- Q, E: abilities (7 s / 12 s cooldowns). Shift tap: movement ability (2 charges); keep holding to sprint. R: ultimate.
- Context-sensitive: yes, three states, Heavy and Shove only. Lights and crouch change nothing.
- Directional forms: one cheap layer. The strafe key held at Heavy release bends the shot (A/D hook ±25°, S lob). Skip mouse-flick gestures: the mouse is aim, and lenient gesture recognition rewards flailing (a VR spellcasting lesson).

**3. Defence under latency.**
- Guard: 100 ms raise, blocks 70%, costs 12 Breath per light, 30 per Heavy; at 0 Breath, a 900 ms stagger.
- Turn: active 220 ms from press, then 450 ms whiff recovery. Success returns the projectile at 1.3× speed (+15% per return, so rallies end by volley four) and refunds 20 Breath.
- Dash: 350 ms, 250 ms projectile immunity, 2 charges, 4 s recharge.
- Arbitration: the defender decides hits on themselves; the host only sanity-checks (position within 1.5 m of the path, timestamps within ±200 ms). The attacker gets an instant white "soft" tick, upgraded to coloured marker + sound on confirm. For Honor exempted parries from input delay for the same reason.

**4. Resources.** Breath 100; light 8, Heavy 20–35, Shove 15, dash 20; regen 30/s. Ultimate charges from damage dealt, and from damage taken at 1.5×. Environment amplifies, never gates: within 10 m of a matching source (river, bare rock, open flame, cliff-edge wind) Heavies grow 30% and cost 25% less.

**5. Feel numbers.**
- Light: 80 ms anticipation / 60 active / 180 recovery. Heavy: 90 ms release, 420 ms recovery. Movement allowed during recovery, attacks not.
- Hit-stop: never pause the sim. Freeze only the attacker's arms and the victim's rig: 45 ms light, 90 ms Heavy, 140 ms kill.
- Camera: directional kick, not shake. Pitch 0.6° light, 1.8° Heavy, spring back in 150 ms. FOV +2° light, +5° Heavy, +8° dash. Shake rotational only, cap 0.5°. When hit: 2–3° roll toward the impact plus a 6–12 px HUD/arms jolt (Avowed's team shook the HUD, not the camera).
- Audio, three synth layers: 15 ms noise transient, 120 ms element-filtered body, 60 Hz pitch-dropping sine on Heavies. Confirm tick rises 2 semitones per chain hit.
- Knockback: light 3 m/s; Heavy 9–14 m/s, up to ×1.5 on low-HP victims. Final blow: 0.35× for 250 ms on killer's and victim's visuals only.

**6. Four hand-feels.**
- Water: legato, 0–10 m. Tethered whips that trail mouse motion, lights cancel into each other, Turn window 260 ms, surf-slide at 11 m/s.
- Earth: staccato 500 ms beats, must be grounded. Walks 4.8 m/s (others 5.5); armoured Heavy wind-up; lobbed 20 m/s arcs; walls lasting 8 s.
- Fire: 220 ms beats, 38 m/s bolts fading past 14 m; weak Guard (50%); hits refund 6 Breath, so it must keep attacking.
- Air: lowest damage, knockback ×1.6, double jump, glide. Kills by slamming people into terrain (impact above 12 m/s = 10–25 HP).

**7. Pacing.** 100 HP; lights 7–9, Heavy 18–32, abilities 15–30, ultimate 45–60 (never a one-shot). Duel TTK 6–10 s; 3–4 s when focused by two. Regen 12 HP/s after 6 s unhurt. Respawn 4 s at any discovered camp. Comebacks: ult charge from damage taken, a compass bounty on any 3-streak, silent +20% Breath regen for the bottom half. Hold-Guard is the low-skill defence, Turn the high-skill one.

## 3 traps to avoid
1. **Host-authoritative tight parries.** The host parries at 0 ms while guests eat phantom hits.
2. **Gesture inputs and a long move list.** Hard to read, harder to network.
3. **Global hit-stop, big camera shake, source-gated ammo.** The first desyncs, the second nauseates, the third deletes a kit by biome.

Sources: [Avowed hit-stop](https://www.pcgamer.com/games/rpg/if-youve-been-worried-about-avowed-not-looking-punchy-enough-obsidians-combat-designer-has-a-hitstop-animation-superpower-that-might-reassure-you), [impact-feel study](https://faculty.washington.edu/zkwen/articles/lin22features.pdf), [For Honor input delay](https://www.ubisoft.com/en-us/game/for-honor/news-updates/4qgcoZf3m61lpWD8GlN4JO/input-delay-in-for-honor), [VR gesture casting](https://gamedeveloper.com/design/conjuring-a-gestural-spellcasting-system-for-vr)

Notes for the coordinator: no files were written. Seven standard-mode searches were run; page fetching was not attempted, so the numbers are my own design recommendations informed by search summaries, not figures taken from the sources. They are starting values to tune in playtests.
