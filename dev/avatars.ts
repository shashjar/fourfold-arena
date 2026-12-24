// Avatar viewer.
//
//   ?view=lineup                                   all ten fighters and the dummy
//   ?view=one&fighter=ID&pose=POSE&phase=windup|release&t=0..1&charge=0..1
//   ?view=poses&fighter=ID[&phase=windup]          every action pose of one fighter
//   ?view=move&state=run|walk|strafe|back|jump|fall|land|crouch|slide|swim|tread|glide|surf|dash|fly|guard|ko|kofront|rise|frozen|shocked|rooted|flinch|emote0..5
//   ?view=states&fighter=ID                        every movement state at once
//   ?view=fp&fighter=ID&pose=POSE&phase=…&t=…      first-person arms
//   ?view=fpgrid&fighter=ID[&phase=windup]         first-person arms, every pose
//
// Common: &cam=DEG (orbit angle, 0 = front), &live=1 (animate), &outline=1,
// &tint=RRGGBB, &plates=1. Everything is simulated synchronously to the
// requested moment, so a screenshot shows exactly that frame.

import * as THREE from 'three';
import { Avatar, EMOTE_NAMES, FirstPersonRig, Nameplate, POSE_IDS, createAvatarState, createFpState, type AvatarDef, type AvatarState, type FpState } from '../src/render/avatar';
import { MoveMode } from '../src/sim/physics/api';
import { Status, type PoseId } from '../src/sim/types';

interface Def extends AvatarDef {
  name: string;
}

const FIGHTERS: Def[] = [
  { id: 'ines', name: 'Ines', colors: [0x1f8a8a, 0xe0b43a, 0x1b2a49] },
  { id: 'oskar', name: 'Oskar', colors: [0xbfe9f5, 0x3a4e63, 0xf2f2f2] },
  { id: 'ottoline', name: 'Ottoline', colors: [0xb5651d, 0x7a7f85, 0xf0e2c0] },
  { id: 'idris', name: 'Idris', colors: [0xd9b26f, 0x7b3f2a, 0x2f6f6b] },
  { id: 'teo', name: 'Teo', colors: [0xff7a1a, 0x2b2b33, 0xffd866] },
  { id: 'honoria', name: 'Honoria', colors: [0x6a1b2e, 0xf4e04d, 0xc0c5ce] },
  { id: 'miri', name: 'Miri', colors: [0x7fe3c4, 0xf25f8b, 0xf7f3e8] },
  { id: 'tobias', name: 'Tobias', colors: [0xc98b2b, 0x3d5a80, 0xede6d6] },
  { id: 'tamsin', name: 'Tamsin', colors: [0x8e5bd9, 0x3ec1a1, 0xe8d8b0] },
  { id: 'ansel', name: 'Ansel', colors: [0x6b6f76, 0xd8d2c4, 0x9b2d5e] },
  { id: 'dummy', name: 'Dummy', colors: [0xd9b95b, 0x7b5a3a, 0xc98b2b] },
  { id: 'wanderer', name: 'Fallback', colors: [0x4f7cac, 0x2e3440, 0xe8a23a] },
];

const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'lineup';
const num = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d);
const fighterOf = (id: string | null): Def => FIGHTERS.find((f) => f.id === id) ?? FIGHTERS[0];
const live = q.get('live') === '1';
const STEP = 1 / 60;

// ---- scene ------------------------------------------------------------------

const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
const BG = 0xd9cfbd;
renderer.setClearColor(BG);

const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xfff3dc, 0x6f6a86, 1.55));
const sun = new THREE.DirectionalLight(0xfff0d8, 2.5);
scene.add(sun);
scene.add(sun.target);

let camera: THREE.Camera = new THREE.PerspectiveCamera(32, window.innerWidth / window.innerHeight, 0.1, 400);
const labels = document.getElementById('labels') as HTMLDivElement;
const hud = document.getElementById('hud') as HTMLDivElement;

function aimSun(front: THREE.Vector3): void {
  // Key light from the upper left of whatever faces the camera.
  const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), front).normalize();
  sun.position.copy(front).multiplyScalar(4).addScaledVector(side, 3.5).add(new THREE.Vector3(0, 7, 0));
  sun.target.position.set(0, 1, 0);
}

function floor(radius: number, y = 0, x = 0, z = 0, color = 0xc9bea9): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CircleGeometry(radius, 40), new THREE.MeshLambertMaterial({ color }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, y - 0.002, z);
  scene.add(m);
  return m;
}

// ---- actors -------------------------------------------------------------------

interface Actor {
  def: Def;
  avatar: Avatar;
  state: AvatarState;
  label: string;
  plate: Nameplate | null;
  /** Re-run in live mode to loop the animation. */
  script: ((a: Actor) => void) | null;
  loop: number;
  clock: number;
}

const actors: Actor[] = [];
const tint = q.get('tint');

function spawn(def: Def, x: number, y: number, z: number, yaw: number, label = def.name): Actor {
  const avatar = new Avatar(def);
  scene.add(avatar.group);
  const state = createAvatarState();
  (state.position as THREE.Vector3) = new THREE.Vector3(x, y, z);
  (state.velocity as THREE.Vector3) = new THREE.Vector3();
  state.yaw = yaw;
  if (q.get('outline') === '1') avatar.setOutline(def.colors[0]);
  if (tint) avatar.setTint(parseInt(tint, 16), num('amount', 0.5));
  const a: Actor = { def, avatar, state, label, plate: null, script: null, loop: 0, clock: 0 };
  if (q.get('plates') === '1') {
    a.plate = new Nameplate();
    scene.add(a.plate.sprite);
  }
  actors.push(a);
  return a;
}

function run(a: Actor, seconds: number): void {
  const n = Math.max(0, Math.round(seconds / STEP));
  for (let i = 0; i < n; i++) a.avatar.update(STEP, a.state);
  if (n === 0) a.avatar.update(0, a.state);
}

const vel = (a: Actor): THREE.Vector3 => a.state.velocity as THREE.Vector3;

/** Local (forward, right, up) velocity for an actor's yaw. */
function setVel(a: Actor, fwd: number, right: number, up = 0): void {
  const y = a.state.yaw;
  vel(a).set(-Math.sin(y) * fwd + Math.cos(y) * right, up, -Math.cos(y) * fwd - Math.sin(y) * right);
}

const WINDUP = 0.32, RECOVER = 0.36;

function playPose(a: Actor, pose: PoseId, phase: string, t: number, charge: number): void {
  run(a, 0.4);
  a.avatar.playAction(pose, 'windup', WINDUP, charge);
  if (phase === 'windup') {
    run(a, WINDUP * t);
    // Charged windups hold: keep simulating so the tremble shows.
    if (charge > 0) run(a, 0.2);
  } else {
    run(a, WINDUP);
    a.avatar.playAction(pose, 'release', pose === 'channel' || pose === 'drink' || pose === 'dash' ? 1.2 : RECOVER, charge);
    run(a, t * 0.6);
  }
}

const STATES = ['idle', 'walk', 'run', 'strafe', 'back', 'jump', 'fall', 'land', 'crouch', 'slide', 'swim', 'tread', 'glide', 'surf', 'dash', 'fly', 'guard', 'look', 'flinch', 'ko', 'kofront', 'rise', 'frozen', 'shocked', 'rooted', 'emote0', 'emote1', 'emote2', 'emote3', 'emote4', 'emote5'];

function applyState(a: Actor, name: string, t: number): void {
  const s = a.state;
  const hit = new THREE.Vector3(-Math.sin(s.yaw), 0, -Math.cos(s.yaw));
  run(a, 0.3);
  switch (name) {
    case 'walk': setVel(a, 1.7, 0); run(a, 1 + t * 0.9); break;
    case 'run': setVel(a, 6.4, 0); run(a, 1 + t * 0.5); break;
    case 'strafe': setVel(a, 0, 4.5); run(a, 1 + t * 0.5); break;
    case 'back': setVel(a, -3.2, 0); run(a, 1 + t * 0.6); break;
    case 'jump': s.grounded = false; setVel(a, 3, 0, 4.5); run(a, 0.25); break;
    case 'fall': s.grounded = false; setVel(a, 2, 0, -9); run(a, 0.4); break;
    case 'land': s.grounded = false; setVel(a, 0, 0, -11); run(a, 0.4); s.grounded = true; setVel(a, 0, 0, 0); run(a, 0.05 + t * 0.3); break;
    case 'crouch': s.crouching = true; run(a, 0.6); break;
    case 'slide': s.sliding = true; setVel(a, 8, 0); run(a, 0.5); break;
    case 'swim': s.swimming = true; s.grounded = false; setVel(a, 3.2, 0); run(a, 1 + t); break;
    case 'tread': s.swimming = true; s.grounded = false; run(a, 1 + t); break;
    case 'glide': s.mode = MoveMode.Glide; s.grounded = false; setVel(a, 9, 0, -1.5); run(a, 1); break;
    case 'surf': s.mode = MoveMode.Surf; setVel(a, 8, 0); run(a, 1); break;
    case 'dash': s.mode = MoveMode.Dash; setVel(a, 22, 0); run(a, 0.15); break;
    case 'fly': s.mode = MoveMode.Fly; s.grounded = false; setVel(a, 8, 0); run(a, 1); break;
    case 'guard': s.guarding = true; run(a, 0.5); break;
    case 'look': s.pitch = num('pitch', 0.7); s.yaw += 0.7; run(a, 0.12); break;
    case 'flinch': a.avatar.hitReact(-hit.x, -hit.z, 'heavy'); run(a, 0.08 + t * 0.3); break;
    case 'ko': a.avatar.ko(-hit.x + 0.3, -hit.z); s.alive = false; run(a, q.has('t') ? t * 0.8 : 1.5); break;
    case 'kofront': a.avatar.ko(hit.x, hit.z); s.alive = false; run(a, q.has('t') ? t * 0.8 : 1.5); break;
    case 'rise': a.avatar.ko(-hit.x, -hit.z); s.alive = false; run(a, 1.2); s.alive = true; run(a, 0.1 + t * 0.6); break;
    case 'frozen': setVel(a, 6.4, 0); run(a, 0.8); s.status |= 1 << Status.Frozen; run(a, 0.3); break;
    case 'shocked': s.status |= 1 << Status.Shocked; run(a, 0.5); break;
    case 'rooted': s.status |= 1 << Status.Rooted; setVel(a, 3, 0); run(a, 0.8); break;
    default:
      if (name.startsWith('emote')) {
        a.avatar.emote(Number(name.slice(5)) || 0);
        run(a, 0.9 + t * 0.6);
      } else {
        run(a, 0.5 + t * 4);
      }
  }
}

// ---- cameras -----------------------------------------------------------------

/** Perspective orbit around a target. Angle 0 looks at the fighters' fronts (they face -Z). */
function orbit(target: THREE.Vector3, dist: number, deg: number, pitchDeg: number, fov = 32): void {
  const cam = new THREE.PerspectiveCamera(fov, window.innerWidth / window.innerHeight, 0.1, 400);
  const a = (deg * Math.PI) / 180, p = (pitchDeg * Math.PI) / 180;
  const front = new THREE.Vector3(Math.sin(a), 0, -Math.cos(a));
  cam.position.copy(target).addScaledVector(front, dist * Math.cos(p));
  cam.position.y += dist * Math.sin(p);
  cam.lookAt(target);
  camera = cam;
  aimSun(front);
}

/** Orthographic sheet: cells laid out on the XY plane, seen from -Z (fronts). */
function sheet(cols: number, rows: number, cw: number, ch: number): (i: number) => THREE.Vector3 {
  const w = cols * cw, h = rows * ch;
  const aspect = window.innerWidth / window.innerHeight;
  const halfH = Math.max(h / 2, w / 2 / aspect) * 1.03;
  const cam = new THREE.OrthographicCamera(-halfH * aspect, halfH * aspect, halfH, -halfH, 0.1, 200);
  // Looking toward +Z with +X on screen-left, so fighters are seen from the front.
  cam.position.set(0, h / 2 - 0.15 + 6, -40);
  cam.up.set(0, 1, 0);
  cam.lookAt(0, h / 2 - 0.15, 0);
  camera = cam;
  aimSun(new THREE.Vector3(0, 0, -1));
  return (i: number): THREE.Vector3 => {
    const c = i % cols, r = Math.floor(i / cols);
    return new THREE.Vector3((cols - 1) / 2 * cw - c * cw, (rows - 1 - r) * ch, 0);
  };
}

const labelList: { el: HTMLSpanElement; world: THREE.Vector3 }[] = [];
const _lp = new THREE.Vector3();
function label(text: string, world: THREE.Vector3): void {
  const el = document.createElement('span');
  el.textContent = text;
  labels.appendChild(el);
  labelList.push({ el, world });
}
function placeLabels(): void {
  for (const l of labelList) {
    _lp.copy(l.world).project(camera);
    l.el.style.left = `${((_lp.x + 1) / 2) * window.innerWidth}px`;
    l.el.style.top = `${((1 - _lp.y) / 2) * window.innerHeight}px`;
  }
}

// ---- first person ------------------------------------------------------------

interface FpActor {
  rig: FirstPersonRig;
  state: FpState;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  rect: [number, number, number, number];
  script: (() => void) | null;
  clock: number;
}
const fps: FpActor[] = [];

function spawnFp(def: Def, rect: [number, number, number, number]): FpActor {
  const sc = new THREE.Scene();
  sc.background = null;
  sc.add(new THREE.HemisphereLight(0xfff3dc, 0x6f6a86, 1.55));
  const key = new THREE.DirectionalLight(0xfff0d8, 2.5);
  key.position.set(-2, 4, 3);
  sc.add(key);
  const rig = new FirstPersonRig(def);
  sc.add(rig.group);
  const cam = new THREE.PerspectiveCamera(70, 1, 0.01, 20);
  cam.layers.enableAll();
  const state = createFpState();
  (state.velocity as THREE.Vector3) = new THREE.Vector3();
  const a: FpActor = { rig, state, scene: sc, camera: cam, rect, script: null, clock: 0 };
  fps.push(a);
  return a;
}

function runFp(a: FpActor, seconds: number): void {
  const n = Math.max(0, Math.round(seconds / STEP));
  for (let i = 0; i < n; i++) a.rig.update(STEP, a.state);
  if (n === 0) a.rig.update(0, a.state);
}

function playFp(a: FpActor, pose: PoseId | null, phase: string, t: number, charge: number): void {
  runFp(a, 0.5);
  if (!pose) return;
  a.rig.playAction(pose, 'windup', WINDUP, charge);
  a.state.charge = charge;
  if (phase === 'windup') {
    runFp(a, WINDUP * t);
    if (charge > 0) runFp(a, 0.2);
  } else {
    runFp(a, WINDUP);
    a.rig.playAction(pose, 'release', pose === 'channel' || pose === 'drink' || pose === 'dash' ? 1.2 : RECOVER, charge);
    runFp(a, t * 0.6);
  }
}

// ---- views -------------------------------------------------------------------

const phase = q.get('phase') ?? 'release';
const tParam = num('t', phase === 'windup' ? 1 : 0.22);
const charge = num('charge', 0);
const camDeg = num('cam', view === 'poses' || view === 'states' ? 58 : 24);
let info = '';

if (view === 'lineup') {
  const only = q.get('only')?.split(',');
  const list = FIGHTERS.filter((f) => (only ? only.includes(f.id) : f.id !== 'wanderer' || q.get('all') === '1'));
  const gap = num('gap', 1.42);
  floor(list.length * gap * 0.62);
  list.forEach((def, i) => {
    const x = ((list.length - 1) / 2 - i) * gap;
    const a = spawn(def, x, 0, 0, (num('turn', 0) * Math.PI) / 180);
    run(a, 0.6);
    label(def.name, new THREE.Vector3(x, -0.12, -0.3));
  });
  orbit(new THREE.Vector3(0, 0.95, 0), num('dist', only ? 2.2 + list.length * 1.25 : 12.6), num('cam', 0), num('pitch', 7), num('fov', 30));
  info = 'line-up';
} else if (view === 'one') {
  const def = fighterOf(q.get('fighter'));
  floor(2.2);
  const a = spawn(def, 0, 0, 0, 0);
  const pose = q.get('pose') as PoseId | null;
  a.script = (act): void => {
    if (pose && POSE_IDS.includes(pose)) playPose(act, pose, phase, tParam, charge);
    else run(act, 0.6 + num('t', 0) * 4);
  };
  a.script(a);
  a.loop = 2.2;
  orbit(new THREE.Vector3(0, a.avatar.height * 0.52, 0), num('dist', 6), camDeg, num('pitch', 8));
  info = `${def.name}${pose ? ` · ${pose} · ${phase} t=${tParam}${charge ? ` charge=${charge}` : ''}` : ' · idle'}`;
} else if (view === 'poses') {
  const def = fighterOf(q.get('fighter'));
  const at = sheet(7, 4, 2.5, 2.55);
  const turn = (camDeg * Math.PI) / 180;
  POSE_IDS.forEach((pose, i) => {
    const p = at(i);
    floor(0.8, p.y, p.x, p.z);
    const a = spawn(def, p.x, p.y, p.z, turn, pose);
    a.script = (act): void => playPose(act, pose, phase, tParam, charge);
    a.script(a);
    a.loop = 2.2;
    label(pose, new THREE.Vector3(p.x, p.y - 0.1, 0));
  });
  info = `${def.name} · every pose · ${phase} t=${tParam}`;
} else if (view === 'states') {
  const def = fighterOf(q.get('fighter'));
  const at = sheet(8, 4, 2.6, 2.6);
  const turn = (camDeg * Math.PI) / 180;
  STATES.forEach((st, i) => {
    const p = at(i);
    floor(0.8, p.y, p.x, p.z);
    const a = spawn(def, p.x, p.y, p.z, turn, st);
    applyState(a, st, num('t', 0));
    const n = st.startsWith('emote') ? EMOTE_NAMES[Number(st.slice(5))] : st;
    label(n, new THREE.Vector3(p.x, p.y - 0.1, 0));
  });
  info = `${def.name} · every movement state`;
} else if (view === 'move') {
  const def = fighterOf(q.get('fighter'));
  const st = q.get('state') ?? 'run';
  floor(2.6);
  const a = spawn(def, 0, 0, 0, 0);
  applyState(a, st, num('t', 0));
  orbit(new THREE.Vector3(0, a.avatar.height * 0.45, 0), num('dist', 6), num('cam', 55), num('pitch', 10));
  info = `${def.name} · ${st}`;
} else if (view === 'fp') {
  const def = fighterOf(q.get('fighter'));
  const pose = q.get('pose') as PoseId | null;
  const a = spawnFp(def, [0, 0, 1, 1]);
  a.state.stacks = num('stacks', 0);
  a.state.guarding = q.get('guard') === '1';
  a.state.speed = num('speed', 0);
  a.script = (): void => playFp(a, pose && POSE_IDS.includes(pose) ? pose : null, phase, tParam, charge);
  a.script();
  renderer.setClearColor(0x9fb8c4);
  (document.getElementById('cross') as HTMLDivElement).style.display = 'block';
  info = `${def.name} · first person${pose ? ` · ${pose} · ${phase} t=${tParam}` : ' · idle'}`;
} else if (view === 'fpgrid') {
  const def = fighterOf(q.get('fighter'));
  const cols = 6, rows = 5;
  const list: (PoseId | null)[] = [null, ...POSE_IDS];
  list.forEach((pose, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const a = spawnFp(def, [c / cols, 1 - (r + 1) / rows, 1 / cols, 1 / rows]);
    a.state.stacks = num('stacks', 3);
    a.script = (): void => playFp(a, pose, phase, tParam, charge);
    a.script();
    const el = document.createElement('span');
    el.textContent = pose ?? 'idle';
    el.style.left = `${((c + 0.5) / cols) * 100}%`;
    el.style.top = `${(r / rows) * 100 + 0.6}%`;
    labels.appendChild(el);
  });
  // Spare cells: guard, sprint, low breath.
  const extra: [string, (s: FpState) => void][] = [
    ['guard', (s) => { s.guarding = true; }],
    ['run', (s) => { s.speed = 6.4; }],
    ['swim', (s) => { s.swimming = true; s.speed = 3; }],
    ['slide', (s) => { s.sliding = true; s.speed = 8; }],
  ];
  extra.forEach(([name, fn], k) => {
    const i = list.length + k;
    if (i >= cols * rows) return;
    const c = i % cols, r = Math.floor(i / cols);
    const a = spawnFp(def, [c / cols, 1 - (r + 1) / rows, 1 / cols, 1 / rows]);
    fn(a.state);
    runFp(a, 0.8);
    const el = document.createElement('span');
    el.textContent = name;
    el.style.left = `${((c + 0.5) / cols) * 100}%`;
    el.style.top = `${(r / rows) * 100 + 0.6}%`;
    labels.appendChild(el);
  });
  renderer.setClearColor(0x9fb8c4);
  info = `${def.name} · first person · every pose · ${phase} t=${tParam}`;
}

// ---- loop --------------------------------------------------------------------

const head = new THREE.Vector3();
function placePlates(): void {
  for (const a of actors) {
    if (!a.plate) continue;
    a.avatar.headPosition(head);
    a.plate.set(a.def.name, 0.72, a.def.colors[0], 0.1);
    a.plate.setPosition(head.x, head.y + 0.42, head.z);
  }
}

function stats(): { drawCalls: number; triangles: number; perAvatar: { id: string; drawCalls: number; triangles: number; height: number }[] } {
  return {
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    perAvatar: actors.map((a) => ({ id: a.def.id, drawCalls: a.avatar.drawCalls, triangles: a.avatar.triangles, height: a.avatar.height })),
  };
}

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (live) {
    for (const a of actors) {
      a.clock += dt;
      if (a.script && a.loop > 0 && a.clock > a.loop) {
        a.clock = 0;
        a.script(a);
      } else {
        a.avatar.update(dt, a.state);
      }
    }
    for (const a of fps) {
      a.clock += dt;
      if (a.script && a.clock > 2.2) {
        a.clock = 0;
        a.script();
      } else {
        a.rig.update(dt, a.state);
      }
    }
  }
  placePlates();
  placeLabels();
  const w = window.innerWidth, h = window.innerHeight;
  if (fps.length > 0) {
    renderer.setScissorTest(true);
    for (const a of fps) {
      const [rx, ry, rw, rh] = a.rect;
      renderer.setViewport(rx * w, ry * h, rw * w, rh * h);
      renderer.setScissor(rx * w + 1, ry * h + 1, rw * w - 2, rh * h - 2);
      a.camera.aspect = (rw * w) / (rh * h);
      a.camera.updateProjectionMatrix();
      renderer.render(a.scene, a.camera);
    }
    renderer.setScissorTest(false);
  } else {
    renderer.render(scene, camera);
  }
  const st = stats();
  const one = st.perAvatar[0];
  hud.textContent = `${info}\n${st.drawCalls} draw calls · ${st.triangles} triangles in view${one ? `\nper avatar: ${Math.min(...st.perAvatar.map((p) => p.drawCalls))}–${Math.max(...st.perAvatar.map((p) => p.drawCalls))} draw calls, ${Math.min(...st.perAvatar.map((p) => p.triangles))}–${Math.max(...st.perAvatar.map((p) => p.triangles))} triangles` : ''}`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
    (camera as THREE.PerspectiveCamera).aspect = window.innerWidth / window.innerHeight;
    (camera as THREE.PerspectiveCamera).updateProjectionMatrix();
  }
});

declare global {
  interface Window {
    __avatars: unknown;
  }
}
window.__avatars = { view, actors, fps, fighters: FIGHTERS, poses: POSE_IDS, states: STATES, renderer, scene, stats, get camera() { return camera; } };
