# Technical art direction ("gouache diorama")

Reference notes from the design phase. Budget numbers are starting estimates, not measurements.
Region names here predate the final world design; see `docs/DESIGN.md` for the final regions and palettes.

## Top 5 highest-leverage techniques
1. **One `skyColor(dir)` GLSL function** shared by sky dome, fog, water reflection and ambient. Everything dissolves into one gradient; that cohesion is what reads as polish.
2. **Heightmap texture as universal input.** Water depth and foam, grass placement, decal conforming and soft-particle fade all sample it. No depth pre-pass, MSAA-safe.
3. **Mesh-based VFX on one noise-erosion uber-shader.** Particles are garnish.
4. **Stateless GPU particles in one premultiplied-alpha draw call**, additive and smoke mixed.
5. **The world reacts.** Grass flattens under air, fire and lava throw fake bounce light, dust takes the biome colour underfoot.

## 1. Art direction
An original look: chunky faceted forms, painted gradients, tinted shadows, no photographic texture.

- **Shading**: one chunk injected into `MeshLambertMaterial` via `onBeforeCompile` (instancing, shadows, skinning stay free). Half-Lambert through one soft terminator, `smoothstep(.42,.58,ndl*shadow)`; shadow side tinted by `uShadowTint`, never black; ambient from `skyColor`; sky-coloured rim `pow(1.-NdotV,3.)*.35` on up-facing normals. Flat normals via `cross(dFdx(p),dFdy(p))` for rocks, structures and earth constructs; smooth for terrain and canopies.
- **Making primitives look expensive**: every object gets a vertical gradient (darker, more saturated base) plus baked vertex AO; props sample terrain colour at their base; emissive is reserved for elements and lava, so bloom is a gameplay signal.

| Time | Zenith | Horizon | Sun | Shadow tint |
|---|---|---|---|---|
| Dawn | #2A3F6E | #F4A27A | #FFC9A0 | #4A4470 |
| Noon | #2E7FD0 | #BFE3F2 | #FFF4E0 | #5A6FA8 |
| Golden | #3B5FA8 | #FFB067 | #FF9A4A | #5B3F78 |
| Dusk | #1C2452 | #C0507A | #FF6A5A | #2E2A5C |
| Night | #070B1E | #1B2A4A | #9DB8FF (moon) | #141C3C |

Key on sun elevation, interpolate in linear space. Night is blue, never black (ambient floor ≈0.25), so fights stay readable. Element hues are exclusive: fire `#FFF3C4→#FF8A1E→#E0320A`, water `#D9F6FF/#2FA7C9/#0E4C6E`, air `#F4FBFF/#BFEFE0`, lightning `#FFFFFF→#B8A6FF→#5B3FD9`, earth = local terrain colour plus `#C9A77A` dust.

## 2. Sky and atmosphere
Back-side sphere following the camera, `depthWrite:false`, `renderOrder:-1000`.
```glsl
vec3 skyColor(vec3 d){
  vec3 c = mix(uHorizon, uZenith, pow(clamp(d.y,0.,1.), .45));
  float s = max(dot(d,uSunDir),0.);
  return c + uSunCol*(.35*pow(s,8.) + 3.*pow(s,600.));   // glow + HDR disc
}
vec3 applyFog(vec3 col, vec3 ro, vec3 rd, float t){     // exponential height fog
  float ry = abs(rd.y)<1e-3 ? 1e-3 : rd.y;
  float f = uDens/uFall*exp(-uFall*(ro.y-uBase))*(1.-exp(-t*ry*uFall))/ry;
  return mix(col, skyColor(normalize(vec3(rd.x,max(rd.y,0.)*.3,rd.z))), 1.-exp(-f));
}
```
- **Clouds**: `uv = d.xz/(d.y+.12)*.6 + uT*uWind`; 3-tap fbm from a 256² tileable noise texture; `smoothstep(uCover,uCover+.25,fbm)`; one extra tap offset toward the sun lights the rims.
- **Stars**: `step(.998, hash(floor(d*220.)))` × night factor × twinkle. Moon is a second disc.
- **God rays**: the `pow(s,8.)` fog glow plus bloom on the HDR disc gives most of the effect free. High adds a 16-tap radial blur of (sky mask × sun) at quarter resolution.
- **Cloud shadows**: the same noise projected top-down, multiplied into sunlight everywhere.

## 3. Terrain
- CPU `Float32Array` is the physics source of truth. Upload as R32F (check `OES_texture_float_linear`, else 4-tap manual bilinear; half-float quantises to ~10 cm steps). Add `uSurf` RGBA8 (normal xz, grass density, AO) and a biome-weights texture (weights, blurred lava proximity).
- 16×16 chunks of 50 m, three LODs (64², 32², 16² quads) with skirts; ~120k triangles after culling. Skip clipmaps/CDLOD at this size.
- Per-pixel normals from the texture, so LOD switches never change shading.
- Colour: biome weights pick four colours (ground, cliff, scree, cap), blended by slope with noise-perturbed thresholds for ragged brush edges: `smoothstep(.35,.6, 1.-N.y+(n-.5)*.25)`. Add ±8% value drift from 90 m noise.
- Cliffs: triplanar only where slope > 0.5, drawing strata `sin(wPos.y*1.7+n*3.)`; instanced faceted slabs on slopes > 0.7 break the heightfield silhouette.

## 4. Water, lava, waterfalls
```glsl
float depth = uWaterY - texture2D(uHeight, wPos.xz*uInvWorld+.5).r;   // metres
vec2 n2 = texture2D(uNoise, wPos.xz*.05+uT*vec2(.02,.013)).gb
        + texture2D(uNoise, wPos.xz*.11-uT*vec2(.017,.03)).gb - 1.;
vec3 N = normalize(vec3(n2.x*.35,1.,n2.y*.35));
float fr = .02+.98*pow(1.-max(dot(N,V),0.),5.);
vec3 col = mix(mix(uShallow,uDeep,1.-exp(-depth*.35)), skyColor(reflect(-V,N)), fr);
float foam = step(depth/uFoamW+.2*sin(depth*9.-uT*2.), texture2D(uNoise,wPos.xz*.4).r);
gl_FragColor = vec4(mix(col,uFoamCol,foam), smoothstep(0.,.15,depth));
```
- Add thresholded sun glints, 2–3 small Gerstner waves mirrored on CPU, and a uniform array of 16 ripple rings for players and impacts.
- Caustics live in the terrain shader: `pow(min(nA,nB),3.)` below the water level.
- **Lava**: flow along the downhill gradient with two-phase blending (two samples half a period apart, triangle crossfade). Emissive = ramp(1−crust) × 4 HDR. A lava-proximity channel adds orange bounce to nearby terrain and props for free.
- **Waterfalls**: curved strip, UV scrolled with `uv.y*uv.y`, hard noise streaks, foam masks at lip and base, mist puffs.

## 5. Vegetation
Opaque geometry blades (no alpha, no sorting) in one camera-following toroidal ring; no CPU updates:
```glsl
vec2 xz = uCam.xz + mod(aRnd.xy*uR-uCam.xz, uR) - uR*.5;
vec2 tuv = xz*uInvWorld+.5;
float h = aRnd.z*step(aRnd.w, texture2D(uSurf,tuv).b)*(1.-smoothstep(uR*.35,uR*.5,distance(xz,uCam.xz)));
vec2 gust = texture2D(uNoise, xz*.02+uT*uWind*.05).rg-.5;
vec3 p = vec3(xz.x, texture2D(uHeight,tuv).r, xz.y) + rotY(aRnd.w*6.283)*position*vec3(1.,h,1.);
p.xz += (gust*uGust + push) * position.y*position.y*h;   // push: players, air attacks
```
- Blade: 3 triangles (1 on Low). Root colour = terrain colour; light with the terrain normal. No shadow casting.
- Trees: trunk + canopy instanced per species. Canopy = merged displaced icospheres with normals pointing out from the canopy centre, wind sway by height and instance hash, `instanceColor` jitter. Group instances in 100 m cells so culling works.
- Rocks: four displaced icosahedra, flat-shaded; up-facing faces take the biome cap colour (moss, snow, ash).

## 6. Lighting and post
- One sun. Ortho shadow frustum follows the player, snapped to texel increments; 2048², `PCFShadowMap`, `bias -0.0004`, `normalBias 0.04`, faded at the edge. No CSM: cascades multiply shadow-pass draw calls.
- A fixed pool of `PointLight`s always in the scene (intensity 0 when idle) so nothing recompiles; other effects use additive ground light blobs.
- HalfFloat render target. Bloom: mipmap blur, threshold 1.0, intensity 0.6. ACES Filmic at exposure 0.9 so fire rolls to white-hot, then a grade (saturation 1.1, cool shadows, warm highlights). Vignette 0.25. Merge grade + vignette + tone mapping into one final pass.
- AA: MSAA 4× High, 2× Medium, FXAA Low. Cap `devicePixelRatio` at 1 on integrated GPUs; dynamic resolution 0.6–1.0.
- Low drops MSAA, distortion, god rays, water waves, point lights and half the particles.

## 7. Elemental VFX
**Architecture**
- Particles: instanced quads, not `Points` (size caps, no stretch, culled by centre). Ring buffer; CPU writes only on spawn (`addUpdateRange`):
```glsl
float t = uT-aSpawn, k = t/aLife;                               // k>1 → collapse
vec3 c = aPos + aVel*(1.-exp(-aDrag*t))/aDrag + .5*uG*aGrav*t*t;
```
- Blend `ONE, ONE_MINUS_SRC_ALPHA`, output `vec4(rgb*a, a*aOpaque)`: 0 is additive, 1 is smoke.
- Soft particles without a depth texture: `a *= clamp((wPos.y-terrainH)/uSoft,0.,1.) * smoothstep(.3,1.5,viewDist)`.
- Ribbons: pooled strips (32 × 32 segments) expanded perpendicular to the tangent in view space, tapering with age.
- Decals: pooled 8×8 quads conforming to the terrain, `polygonOffset`.
- Distortion (High): swirl meshes into a low-res RG offset buffer, applied in the final pass.

**Uber erosion shader** (`vMask`: vertex gradient, 1 at source, 0 at tips; `uRamp`: 64×8 DataTexture, one row per element):
```glsl
float n1 = texture2D(uNoise, vUv*uTile+vec2(0.,-uT*uSpeed)).r;
float n2 = texture2D(uNoise, vUv*uTile*2.3+vec2(n1*.25,-uT*uSpeed*1.7)).g;
float e = (n1*.6+n2*.4)*vMask - mix(uErode0,uErode1,vLife);
float a = smoothstep(0.,uSoft,e)*pow(abs(dot(N,V)),uFresnel);
vec3 c = texture2D(uRamp, vec2(clamp(e*uHeat,0.,1.),uRow)).rgb*uHDR
       + uEdgeCol*(1.-smoothstep(0.,uSoft*3.,e));
gl_FragColor = vec4(c*a, a*uOpaque);
```

**Recipes**
- **Fireball**: noise-displaced icosphere, eroding teardrop shell, embers, dark smoke, ribbon, pooled light, scorch decal.
- **Flame stream**: cone with UV scrolled along its length; erosion and wobble grow with distance.
- **Explosion**: two-frame white flash sphere, eroding fireball, thin shockwave ring, 30 velocity-stretched embers, 8 smoke puffs, light spike, shake.
- **Burn patch**: crack-glow decal plus instanced crossed flame cards.
- **Water whip**: fixed cylinder bent in the vertex shader along 16 rope-simulated control points. It reads as water through a bright fresnel rim, dark teal core, lengthwise streaks, travelling bulges `sin(u*k-t*w)` and droplets flung at high curvature.
- **Water sphere / wave / splash**: same shader with sine wobble; extruded crest conforming to terrain with a noise foam lip; rising eroding crown ring with ballistic droplets.
- **Ice**: instanced hex prisms growing with overshoot, staggered outward from impact; flat facets, strong fresnel, noise sampled along the refracted view vector; spreading frost decal; tetrahedron shards. Steam: few, large, low-alpha puffs.
- **Earth pillar/wall**: pooled displaced prisms using the terrain strata shader and local ground colour; ease-out-back rise; a ring of tilted chunks hides the ground intersection; dust ring, pebbles, crack decal. Destroyed → pre-split chunks.
- **Air** is shown by what it moves: 3–5 thin white spiralling ribbons with hard erosion, a rim-only fresnel shell, biome-tinted pickup particles, grass flattening, ring pulses. Tornado: nested cones with `uv.x += uv.y*twist - t*speed`, orbiting debris, dust skirt. Slash: crescent strip, 0.25 s.
- **Lightning**: midpoint displacement (6 levels, 35% fork chance) from a networked seed into a ribbon; white 4 cm core with exponential violet glow; re-jitter three times in 0.15 s; global `uFlash` lifts ambient and fog for two frames; 0.3 s cooling afterglow.

## 8. Budget (1080p, 12 ms GPU target)
| | Low | Medium | High |
|---|---|---|---|
| Render scale | 0.75 | 1.0 | 1.0 |
| Draw calls | 120 | 200 | 300 |
| Triangles, main view | 250k | 500k | 900k |
| Shadow map | 1024², alternate frames | 2048² | 2048² |
| Shadow-pass triangles | 60k | 150k | 300k |
| Grass blades | 15k | 50k | 110k |
| Tree/rock instances in view | 1.5k | 3k | 5k |
| Live particles | 2k | 6k | 12k |
| Ribbons / decals | 16 / 16 | 32 / 32 | 48 / 64 |
| Point lights | 0 | 2 | 4 |
| Post | merged pass, 3-mip bloom, FXAA | 5-mip bloom, MSAA 2× | MSAA 4×, distortion, god rays |

## 9. three.js pitfalls
- **Sorting** is per object centre. Set `renderOrder`: sky → opaque → water → decals → VFX meshes → particles → first-person hands.
- **`depthWrite:false`** on water, decals and particles; keep `depthTest`.
- **Compile hitches**: warm-up scene with every material variant, `await renderer.compileAsync(scene,camera)`, then one real frame through the composer with every effect spawned.
- **InstancedMesh culling**: call `computeBoundingSphere()` after edits; `frustumCulled=false` on anything displaced in the vertex shader.
- **Colour**: `Color` hex converts to linear; raw vec3 uniforms and DataTextures do not. Tone-map and encode once, in the final pass.
- **Log depth** writes `gl_FragDepth` and kills early-Z. Use near 0.1 / far 2500 and draw hands after `clearDepth()`.
- **Pointer lock**: handle `pointerlockchange`/`pointerlockerror`, expect a cooldown after Esc, clamp `movementX` spikes. On resize update camera, renderer, composer and resolution uniforms.

## 5 traps to avoid
1. Sampling the depth texture of the target you are rendering into: WebGL rejects the feedback loop. Use the heightmap.
2. Big soft alpha particles near a first-person camera: overdraw destroys integrated GPUs.
3. A real dynamic light per effect, or changing light count at runtime: recompiles and per-pixel cost.
4. Choosing palette colours before tone mapping: ACES shifts hues, so judge the graded frame.
5. Even polish everywhere: spend on sky/fog cohesion, the water edge and impact frames.
