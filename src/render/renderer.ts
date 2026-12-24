// GameRenderer: the WebGL renderer, the two scenes (world and first-person arms),
// quality presets, resizing, dynamic resolution and the frame sequence:
//
//   world scene  ─►  HDR target  ─(depth clear)─►  first-person scene  ─►  post pipeline  ─►  canvas
//
// The first-person scene is drawn into the same HDR buffer before bloom, so glowing
// hands bloom, and after a depth clear, so arms never clip into walls.

import * as THREE from 'three';
import type { Quality } from '../core/settings';
import { LAYERS, sharedUniforms } from './shared';
import { getNoiseTexture } from './noise';
import { PostPipeline, type PostConfig } from './post';

export interface QualityPreset {
  /** Internal resolution as a fraction of the drawing buffer. */
  renderScale: number;
  /** Upper limit for devicePixelRatio. */
  maxPixelRatio: number;
  /** Upper limit for drawing-buffer pixels (keeps 4K / high-DPI displays affordable). */
  maxPixels: number;
  /** MSAA samples of the HDR target (0 = off). */
  msaaSamples: number;
  /** FXAA in the final pass (used when MSAA is off). */
  fxaa: boolean;
  shadows: boolean;
  shadowMapSize: number;
  /** Render the shadow map every N frames (2 = alternate frames). */
  shadowInterval: number;
  /** Half-width in metres of the area around the player covered by the sun shadow. */
  shadowDistance: number;
  bloom: boolean;
  bloomLevels: number;
  /** Radial god rays from the sun. */
  godRays: boolean;
  /** Screen-space distortion from VFX (heat, shockwaves). */
  distortion: boolean;
  grassBlades: number;
  /** Triangles per grass blade. */
  grassBladeTriangles: number;
  /** Tree and rock instances kept in view. */
  treeInstances: number;
  /** Live GPU particles. */
  particleBudget: number;
  ribbons: number;
  decals: number;
  /** Size of the pooled PointLight set (always in the scene, intensity 0 when idle). */
  pointLights: number;
  /** Distance in metres beyond which world detail is culled. */
  viewDistance: number;
  /** Vertex waves on water surfaces. */
  waterWaves: boolean;
  /** Rain streak instances at full downpour. */
  rainStreaks: number;
  /** Ash / snow / pollen motes per layer at full strength. */
  motes: number;
  /** Advisory budgets for the main view and the shadow pass. */
  drawCalls: number;
  triangles: number;
  shadowTriangles: number;
}

export const QUALITY: Record<Quality, QualityPreset> = {
  low: {
    renderScale: 0.75,
    maxPixelRatio: 1,
    maxPixels: 1_500_000,
    msaaSamples: 0,
    fxaa: true,
    shadows: true,
    shadowMapSize: 1024,
    shadowInterval: 2,
    shadowDistance: 44,
    bloom: true,
    bloomLevels: 3,
    godRays: false,
    distortion: false,
    grassBlades: 15_000,
    grassBladeTriangles: 1,
    treeInstances: 1500,
    particleBudget: 2000,
    ribbons: 16,
    decals: 16,
    pointLights: 0,
    viewDistance: 650,
    waterWaves: false,
    rainStreaks: 2500,
    motes: 500,
    drawCalls: 120,
    triangles: 250_000,
    shadowTriangles: 60_000,
  },
  medium: {
    renderScale: 1,
    maxPixelRatio: 1.5,
    maxPixels: 2_600_000,
    msaaSamples: 2,
    fxaa: false,
    shadows: true,
    shadowMapSize: 2048,
    shadowInterval: 1,
    shadowDistance: 58,
    bloom: true,
    bloomLevels: 5,
    godRays: false,
    distortion: false,
    grassBlades: 50_000,
    grassBladeTriangles: 3,
    treeInstances: 3000,
    particleBudget: 6000,
    ribbons: 32,
    decals: 32,
    pointLights: 2,
    viewDistance: 1000,
    waterWaves: true,
    rainStreaks: 6000,
    motes: 1200,
    drawCalls: 200,
    triangles: 500_000,
    shadowTriangles: 150_000,
  },
  high: {
    renderScale: 1,
    maxPixelRatio: 2,
    maxPixels: 4_200_000,
    msaaSamples: 4,
    fxaa: false,
    shadows: true,
    shadowMapSize: 2048,
    shadowInterval: 1,
    shadowDistance: 68,
    bloom: true,
    bloomLevels: 6,
    godRays: true,
    distortion: true,
    grassBlades: 110_000,
    grassBladeTriangles: 3,
    treeInstances: 5000,
    particleBudget: 12_000,
    ribbons: 48,
    decals: 64,
    pointLights: 4,
    viewDistance: 1400,
    waterWaves: true,
    rainStreaks: 10_000,
    motes: 2000,
    drawCalls: 300,
    triangles: 900_000,
    shadowTriangles: 300_000,
  },
};

/** Dynamic resolution steps down to this fraction of the preset's render scale. */
const DRS_MIN = 0.6;
const DRS_STEP = 0.1;

const postConfig = (p: QualityPreset): PostConfig => ({
  msaaSamples: p.msaaSamples,
  fxaa: p.fxaa,
  bloom: p.bloom,
  bloomLevels: p.bloomLevels,
  godRays: p.godRays,
});

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  /** The world. */
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  /**
   * First-person arms and held effects. `fpCamera` lives in this scene and copies the
   * world camera's position and orientation every frame, so parent first-person rigs
   * to `fpCamera`: they are then in true world space and take the same sun, shadows,
   * fog and weather as everything else, with their own field of view.
   */
  readonly fpScene = new THREE.Scene();
  readonly fpCamera: THREE.PerspectiveCamera;
  readonly post: PostPipeline;
  /** True when the GPU looks integrated (devicePixelRatio is then capped at 1). */
  readonly integratedGpu: boolean;

  /** Lower the internal resolution automatically when frames run long. */
  dynamicResolution = true;
  /** Called after the WebGL context is lost / restored. */
  onContextLost: (() => void) | null = null;
  onContextRestored: (() => void) | null = null;

  private readonly canvas: HTMLCanvasElement;
  private qualityName: Quality;
  private userScale = 1;
  private drsScale = 1;
  private drsAvg = 1 / 60;
  private drsRefresh = 1 / 60;
  private drsCooldown = 3;
  private drsUpDelay = 4;
  private drsBefore = 0;
  private drsLockDown = 0;
  private cssWidth = 1;
  private cssHeight = 1;
  private frame = 0;
  private contextLost = false;
  private disposed = false;

  private readonly resolveGate: THREE.Mesh;
  private readonly fpSun: THREE.DirectionalLight;
  private readonly fpSunOwnShadow: THREE.DirectionalLightShadow;
  private readonly fpAmbient: THREE.HemisphereLight;
  private sunSource: THREE.DirectionalLight | null = null;
  private ambientSource: THREE.HemisphereLight | null = null;
  private lightSearchCooldown = 0;
  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement, quality: Quality) {
    this.canvas = canvas;
    this.qualityName = quality;
    const preset = QUALITY[quality];

    // A game canvas fills the window unless the page has sized it itself.
    if (canvas.style.width === '' && canvas.style.height === '') {
      canvas.style.display = 'block';
      canvas.style.width = '100vw';
      canvas.style.height = '100vh';
    }

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // anti-aliasing happens in the HDR target (MSAA) or the final pass (FXAA)
      alpha: false,
      depth: false, // the canvas only ever receives the final full-screen pass
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer = renderer;
    renderer.autoClear = false;
    renderer.toneMapping = THREE.NoToneMapping; // tone mapping happens once, in the final pass
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = preset.shadows;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false; // updated explicitly in render(), per the preset's interval
    renderer.info.autoReset = false;
    renderer.setClearColor(0x000000, 1);
    this.integratedGpu = detectIntegratedGpu(renderer.getContext());

    getNoiseTexture();

    this.camera = new THREE.PerspectiveCamera(95, 1, 0.1, 2600);
    this.camera.layers.set(LAYERS.world);
    this.scene.add(this.camera);

    this.fpCamera = new THREE.PerspectiveCamera(70, 1, 0.01, 20);
    this.fpCamera.layers.enable(LAYERS.firstPerson);
    this.fpScene.add(this.fpCamera);

    // Mirrors of the world's sun and ambient light so first-person geometry is lit
    // (and shadowed) exactly like the world. They share the sun's shadow map.
    this.fpSun = new THREE.DirectionalLight(0xffffff, 0);
    this.fpSunOwnShadow = this.fpSun.shadow;
    this.fpSun.visible = false;
    this.fpAmbient = new THREE.HemisphereLight(0xffffff, 0x444444, 0);
    this.fpAmbient.visible = false;
    this.fpScene.add(this.fpSun, this.fpSun.target, this.fpAmbient);

    // Drawn last in the world pass. three.js resolves an MSAA target at the end of
    // every render() call; this gate suppresses the resolve after the world pass so
    // the buffer is resolved once per frame, after the first-person pass.
    const gateGeometry = new THREE.BufferGeometry();
    gateGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    const gateMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false, transparent: true, fog: false });
    this.resolveGate = new THREE.Mesh(gateGeometry, gateMaterial);
    this.resolveGate.name = 'ResolveGate';
    this.resolveGate.frustumCulled = false;
    this.resolveGate.renderOrder = Number.MAX_SAFE_INTEGER;
    this.resolveGate.matrixAutoUpdate = false;
    this.resolveGate.onBeforeRender = (r: THREE.WebGLRenderer): void => {
      const target = this.post.sceneTarget;
      if (r.getRenderTarget() === target) target.samples = 0;
    };
    this.scene.add(this.resolveGate);

    this.post = new PostPipeline(renderer, postConfig(preset));

    canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    window.addEventListener('resize', this.handleResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.handleResize);
      this.resizeObserver.observe(canvas);
    }
    this.resize();
  }

  get quality(): Quality {
    return this.qualityName;
  }

  get preset(): QualityPreset {
    return QUALITY[this.qualityName];
  }

  /** Current internal resolution as a fraction of the drawing buffer (after dynamic resolution). */
  get renderScale(): number {
    return this.preset.renderScale * this.userScale * this.drsScale;
  }

  setQuality(q: Quality): void {
    if (q === this.qualityName) return;
    const old = this.preset;
    this.qualityName = q;
    const preset = QUALITY[q];
    if (old.shadows !== preset.shadows) {
      this.renderer.shadowMap.enabled = preset.shadows;
      const refresh = (o: THREE.Object3D): void => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(m)) for (const mm of m) mm.needsUpdate = true;
        else if (m) m.needsUpdate = true;
      };
      this.scene.traverse(refresh);
      this.fpScene.traverse(refresh);
    }
    this.post.setConfig(postConfig(preset));
    this.drsScale = 1;
    this.drsCooldown = 3;
    this.resize();
  }

  /** The player's resolution setting (0.5–1), applied on top of the preset. */
  setResolutionScale(scale: number): void {
    const s = Math.min(1, Math.max(0.5, scale));
    if (s === this.userScale) return;
    this.userScale = s;
    this.applySize();
  }

  /** Vertical field of view of the world camera, degrees. */
  setFov(fov: number): void {
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /** Re-measure the canvas and resize everything. Pass a size to override the measurement. */
  resize(width?: number, height?: number): void {
    if (this.disposed) return;
    const canvas = this.canvas;
    const w = Math.max(1, Math.floor(width ?? (canvas.clientWidth || window.innerWidth)));
    const h = Math.max(1, Math.floor(height ?? (canvas.clientHeight || window.innerHeight)));
    this.cssWidth = w;
    this.cssHeight = h;
    const preset = this.preset;
    let ratio = Math.min(window.devicePixelRatio || 1, this.integratedGpu ? 1 : preset.maxPixelRatio);
    ratio = Math.min(ratio, Math.sqrt(preset.maxPixels / (w * h)));
    ratio = Math.max(0.5, ratio);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.fpCamera.aspect = aspect;
    this.fpCamera.updateProjectionMatrix();
    this.applySize();
  }

  /** Render one frame. `dt` is the time since the previous frame in seconds. */
  render(dt: number): void {
    if (this.contextLost || this.disposed) return;
    const renderer = this.renderer;
    const preset = this.preset;
    this.updateDynamicResolution(dt);
    this.frame++;
    renderer.info.reset();

    const camera = this.camera;
    const fpCamera = this.fpCamera;
    camera.updateWorldMatrix(true, false);
    fpCamera.position.setFromMatrixPosition(camera.matrixWorld);
    fpCamera.quaternion.setFromRotationMatrix(camera.matrixWorld);
    this.syncFirstPersonLights();

    const target = this.post.sceneTarget;
    const samples = target.samples;
    renderer.shadowMap.needsUpdate = preset.shadows && (preset.shadowInterval <= 1 || this.frame % preset.shadowInterval === 0);
    renderer.setRenderTarget(target);
    renderer.clear(true, true, false);
    renderer.render(this.scene, camera);
    target.samples = samples; // see resolveGate

    renderer.shadowMap.needsUpdate = false;
    renderer.clearDepth();
    renderer.render(this.fpScene, fpCamera);

    const su = sharedUniforms;
    const sunDir = su.uSkySunDir.value;
    const overcast = Math.min(1, Math.max(0, (su.uCloudCover.value - 0.55) / 0.4));
    const sunUp = Math.min(1, Math.max(0, sunDir.y * 6 + 0.5));
    this.post.setSun(sunDir, camera, sunUp * (1 - overcast) * (1 - 0.6 * Math.min(1, su.uFogDensity.value * 60)));
    this.post.render();
  }

  /** Compile every material in both scenes and the post pipeline ahead of time, so nothing hitches mid-fight. */
  async warmUp(): Promise<void> {
    if (this.contextLost || this.disposed) return;
    const renderer = this.renderer;
    this.syncFirstPersonLights();
    // Programs depend on the render target's state, so compile against the HDR target.
    renderer.setRenderTarget(this.post.sceneTarget);
    try {
      await renderer.compileAsync(this.scene, this.camera);
      await renderer.compileAsync(this.fpScene, this.fpCamera);
    } finally {
      renderer.setRenderTarget(null);
    }
    // One real frame compiles the shadow-pass and post-processing programs.
    this.render(0);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false);
    window.removeEventListener('resize', this.handleResize);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.fpSun.shadow = this.fpSunOwnShadow; // never dispose the shadow shared with the world's sun
    this.fpSun.dispose();
    this.fpAmbient.dispose();
    this.resolveGate.removeFromParent();
    this.resolveGate.geometry.dispose();
    (this.resolveGate.material as THREE.Material).dispose();
    this.post.dispose();
    this.renderer.dispose();
  }

  private readonly handleResize = (): void => {
    this.resize();
  };

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    this.onContextLost?.();
  };

  private readonly handleContextRestored = (): void => {
    this.contextLost = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.resize();
    this.onContextRestored?.();
  };

  private applySize(): void {
    const ratio = this.renderer.getPixelRatio();
    const outW = Math.floor(this.cssWidth * ratio);
    const outH = Math.floor(this.cssHeight * ratio);
    const s = this.renderScale;
    this.post.setSize(outW * s, outH * s, outW, outH);
  }

  // Step the internal resolution down when frames miss a 60 Hz budget, and back up
  // when there has been steady headroom. Changes are rare and stepped, because each
  // one reallocates the HDR targets.
  private updateDynamicResolution(dt: number): void {
    if (!this.dynamicResolution) {
      if (this.drsScale !== 1) {
        this.drsScale = 1;
        this.applySize();
      }
      return;
    }
    if (!(dt > 0.001) || dt > 0.25) return; // paused tab, first frame, warm-up
    this.drsAvg += (dt - this.drsAvg) * 0.06;
    this.drsRefresh = Math.min(Math.max(Math.min(this.drsRefresh * 1.0004, dt), 1 / 240), 1 / 50);
    this.drsLockDown -= dt;
    this.drsCooldown -= dt;
    if (this.drsCooldown > 0) return;
    const budget = Math.max(this.drsRefresh, 1 / 60);
    if (this.drsBefore > 0) {
      // Just stepped down: if it did not help, the GPU is not the bottleneck. Step back and wait.
      if (this.drsAvg > this.drsBefore * 0.93) {
        this.drsScale = Math.min(1, this.drsScale + DRS_STEP);
        this.drsLockDown = 30;
        this.applySize();
      }
      this.drsBefore = 0;
      this.drsCooldown = 2;
      return;
    }
    if (this.drsAvg > budget * 1.3 && this.drsScale > DRS_MIN + 1e-3 && this.drsLockDown <= 0) {
      this.drsBefore = this.drsAvg;
      this.drsScale = Math.max(DRS_MIN, this.drsScale - DRS_STEP);
      this.drsCooldown = 1.5;
      this.drsUpDelay = Math.min(30, this.drsUpDelay * 1.5);
      this.applySize();
    } else if (this.drsAvg < budget * 1.12 && this.drsScale < 1 - 1e-3) {
      this.drsScale = Math.min(1, this.drsScale + DRS_STEP);
      this.drsCooldown = this.drsUpDelay;
      this.applySize();
    } else {
      this.drsCooldown = 0.5;
    }
  }

  // Keep the first-person scene's lights in step with the world's sun and ambient.
  private syncFirstPersonLights(): void {
    if (this.sunSource && this.sunSource.parent === null) this.sunSource = null;
    if (this.ambientSource && this.ambientSource.parent === null) this.ambientSource = null;
    if ((!this.sunSource || !this.ambientSource) && --this.lightSearchCooldown <= 0) {
      this.lightSearchCooldown = 45;
      this.scene.traverse((o) => {
        if (!this.sunSource && (o as THREE.DirectionalLight).isDirectionalLight) this.sunSource = o as THREE.DirectionalLight;
        if (!this.ambientSource && (o as THREE.HemisphereLight).isHemisphereLight) this.ambientSource = o as THREE.HemisphereLight;
      });
    }
    const sun = this.sunSource;
    const proxy = this.fpSun;
    if (sun) {
      proxy.visible = sun.visible;
      proxy.color.copy(sun.color);
      proxy.intensity = sun.intensity;
      proxy.position.setFromMatrixPosition(sun.matrixWorld);
      proxy.target.position.setFromMatrixPosition(sun.target.matrixWorld);
      const cast = sun.castShadow && this.renderer.shadowMap.enabled && sun.shadow.map !== null;
      proxy.castShadow = cast;
      proxy.shadow = cast ? sun.shadow : this.fpSunOwnShadow;
    } else {
      proxy.visible = false;
    }
    const amb = this.ambientSource;
    const fa = this.fpAmbient;
    if (amb) {
      fa.visible = amb.visible;
      fa.color.copy(amb.color);
      fa.groundColor.copy(amb.groundColor);
      fa.intensity = amb.intensity;
    } else {
      fa.visible = false;
    }
  }
}

/** True for GPUs that should not be asked to fill high-DPI buffers. */
const detectIntegratedGpu = (gl: WebGLRenderingContext | WebGL2RenderingContext): boolean => {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    if (/NVIDIA|GeForce|RTX|GTX|Radeon (RX|Pro)|Arc\(TM\) A|Apple M\d|Apple GPU/i.test(name)) return false;
    return /Intel|UHD|Iris|HD Graphics|Mali|Adreno|PowerVR|SwiftShader|llvmpipe|Radeon\(TM\) Graphics|Vega/i.test(name);
  } catch {
    return false;
  }
};
