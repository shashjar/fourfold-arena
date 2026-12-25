// Small lights for the world's own shaders.
//
// The stylized Lambert materials (props, structures, fighters) pick up three.js point
// lights by themselves. The terrain, the grass and the water are custom shaders and
// would stay dark beside them, so they share this chunk:
//
//   worldPointLight(worldPos, N)   the pooled THREE.PointLights (fire, lightning, the lantern),
//                                  with the same wrap and fall-off the stylized materials use,
//                                  so a pool of light runs unbroken from a rock onto the ground.
//   worldLampLight(uv)             light baked from everything in the world that glows by itself
//                                  (lantern flames, shrine hearts, vent throats, glowing fungus):
//                                  see `lamp` in heightmap.ts. It only shows as the daylight goes.
//
// Both return light to be multiplied by the surface albedo. Requires GLSL_SHARED_UNIFORMS
// and three's <common> (the sun-shadow chunks include it). The material must be made with
// `litShaderMaterial()` so three.js feeds it `pointLights`, and must carry `uLampMap`.
//
// Works in either shader stage: three.js replaces NUM_POINT_LIGHTS in both.
//
// GLSL_WORLD_SHADOW (fragment stage, after GLSL_SUN_SHADOW_PARS_FRAGMENT) adds
//   worldSunShadow(worldPos, spread)   the sun's shadow for broad surfaces.
// three.js softens shadow edges by turning its filter taps with per-pixel noise. On a prop
// that is invisible; across a hillside or a lawn, where one shadow texel covers many pixels,
// it shows as a stippled, saw-toothed edge. The ground, the grass and the water use this
// instead: the same number of taps on a fixed ring, which gives a clean soft edge.

export const GLSL_WORLD_LIGHTS = /* glsl */ `
#if NUM_POINT_LIGHTS > 0
struct WorldPointLight {
  vec3 position;
  vec3 color;
  float distance;
  float decay;
};
uniform WorldPointLight pointLights[ NUM_POINT_LIGHTS ];
#endif
uniform sampler2D uLampMap;

vec3 worldPointLight(vec3 worldPos, vec3 N) {
  vec3 sum = vec3(0.0);
  #if NUM_POINT_LIGHTS > 0
    // three.js hands the lights over in view space.
    vec3 vp = (viewMatrix * vec4(worldPos, 1.0)).xyz;
    vec3 vn = mat3(viewMatrix) * N;
    for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
      vec3 L = pointLights[i].position - vp;
      float d = max(length(L), 1e-4);
      float att = 1.0 / max(pow(d, pointLights[i].decay), 0.01);
      if (pointLights[i].distance > 0.0) {
        float q = d / pointLights[i].distance;
        q *= q;
        float w = clamp(1.0 - q * q, 0.0, 1.0);
        att *= w * w;
      }
      sum += pointLights[i].color * (att * smoothstep(-0.25, 0.75, dot(vn, L) / d));
    }
    sum *= 0.3183099;
  #endif
  return sum;
}

/** How strongly baked lamp light shows: nothing at noon, full in the dark. */
float worldLampGain() {
  float night = 1.0 - uDayFactor;
  return 2.6 * night * (0.35 + 0.65 * night);
}
vec3 worldLampLight(vec2 uv) {
  return texture2D(uLampMap, uv).rgb * worldLampGain();
}
`;

export const GLSL_WORLD_SHADOW = /* glsl */ `
float worldSunShadow(vec3 worldPos, float spread) {
  float s = 1.0;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    if (receiveShadow) {
      #if defined( SHADOWMAP_TYPE_PCF )
        vec4 sc = vDirectionalShadowCoord[ 0 ];
        sc.xyz /= sc.w;
        #ifdef USE_REVERSED_DEPTH_BUFFER
          sc.z -= directionalLightShadows[ 0 ].shadowBias;
        #else
          sc.z += directionalLightShadows[ 0 ].shadowBias;
        #endif
        if (sc.x >= 0.0 && sc.x <= 1.0 && sc.y >= 0.0 && sc.y <= 1.0 && sc.z <= 1.0) {
          vec2 r = directionalLightShadows[ 0 ].shadowRadius * spread / directionalLightShadows[ 0 ].shadowMapSize;
          // Each tap is itself filtered over four texels by the hardware.
          s = (texture(directionalShadowMap[ 0 ], vec3(sc.xy, sc.z)) * 2.0
            + texture(directionalShadowMap[ 0 ], vec3(sc.xy + vec2(0.92, 0.38) * r, sc.z))
            + texture(directionalShadowMap[ 0 ], vec3(sc.xy + vec2(-0.38, 0.92) * r, sc.z))
            + texture(directionalShadowMap[ 0 ], vec3(sc.xy + vec2(-0.92, -0.38) * r, sc.z))
            + texture(directionalShadowMap[ 0 ], vec3(sc.xy + vec2(0.38, -0.92) * r, sc.z))) / 6.0;
          s = mix(1.0, s, directionalLightShadows[ 0 ].shadowIntensity);
        }
      #else
        s = getShadow(directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ]);
      #endif
      s = mix(1.0, s, sunShadowFade(worldPos));
    }
  #endif
  return s;
}
`;
