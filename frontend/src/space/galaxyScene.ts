// "Galaxy" scene: the Sun's orbit around the Milky Way. One unit = 1 kpc,
// galactic coordinates (centre at the origin, rotation clockwise seen from the
// north galactic pole). The Sun's distance, speed, the tilt of Earth's orbital
// plane and the solar apex are measured values; the spiral arms are a
// schematic drawing.
import * as THREE from 'three';
import { detectGpu, pixelRatioCap, POWER_PREFERENCE } from '../gpu';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Store } from '../state';
import {
  compose as compose3, ECL_FROM_EQJ, GAL_FROM_EQJ, GALAXY, galacticYearMyr, mul, radecVec, SCN_FROM_ECL, transpose, unit, type Vec3,
} from './astro';
import {
  buildConstellations, buildStarPoints, compensateLabelScale, type ConstellationLayer, disposeTree, glowSprite, line, loadConstellations, loadStars, makeLabel, mat3ToMatrix4, type SceneView,
} from './common';
import { spacePrefs } from './prefs';

const v3 = (v: Vec3) => new THREE.Vector3(v[0], v[1], v[2]);
/** Galactic (x → centre-from-Sun, y → l=90°, z → NGP) to scene; same axis swap as the ecliptic. */
const SCN_FROM_GAL = SCN_FROM_ECL;

/** Deterministic PRNG so the drawing is identical every run. */
function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}
function gauss(r: () => number) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

function buildDisc(): THREE.Points {
  const r = rng(7);
  const N = detectGpu().software ? 15_000 : 60_000; // lighter without a GPU
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const core = new THREE.Color(0xffd9a0), arm = new THREE.Color(0x9fc4ff), dust = new THREE.Color(0xd8c8b0);
  const pitch = 12 * Math.PI / 180;
  for (let i = 0; i < N; i++) {
    let x: number, y: number, z: number, c: THREE.Color;
    const k = r();
    if (k < 0.18) { // bulge + bar
      const bx = gauss(r) * 1.6, by = gauss(r) * 0.55;
      const a = 27 * Math.PI / 180; // bar angle to the Sun–centre line
      x = bx * Math.cos(a) - by * Math.sin(a); y = bx * Math.sin(a) + by * Math.cos(a); z = gauss(r) * 0.35;
      c = core;
    } else { // four logarithmic arms, trailing for clockwise rotation
      const armI = Math.floor(r() * 4);
      const rad = 2.2 + Math.pow(r(), 0.8) * 13;
      const th = armI * Math.PI / 2 + Math.log(rad / 2.2) / Math.tan(pitch) + gauss(r) * 0.22;
      x = rad * Math.cos(th) + gauss(r) * 0.25; y = rad * Math.sin(th) + gauss(r) * 0.25; z = gauss(r) * 0.12;
      c = r() < 0.7 ? arm : dust;
    }
    // Disc frame: centre at origin, Sun on the −x axis (galactic x points from Sun to centre).
    const s = mul(SCN_FROM_GAL, [x, y, z]);
    pos.set(s, i * 3);
    const f = 0.55 + r() * 0.45;
    col.set([c.r * f, c.g * f, c.b * f], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({
    size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
}

export function createGalaxyScene(_store: Store): SceneView {
  const renderer = new THREE.WebGLRenderer({ antialias: !detectGpu().software, powerPreference: POWER_PREFERENCE });
  renderer.setPixelRatio(pixelRatioCap());
  renderer.setClearColor(0x010207);
  const canvas = renderer.domElement;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.minDistance = 0.5;
  controls.maxDistance = 120;

  // Backdrop: the sky as seen from the Sun (stars + constellations), turned into
  // galactic orientation, so e.g. Sagittarius lies toward the galactic centre.
  const skyHolder = new THREE.Group();
  const sky = new THREE.Group();
  sky.matrixAutoUpdate = false;
  mat3ToMatrix4(compose3(SCN_FROM_GAL, GAL_FROM_EQJ), sky.matrix);
  skyHolder.add(sky);
  scene.add(skyHolder);
  loadStars().then((rows) => {
    const pts = buildStarPoints(rows, 1);
    (pts.material as THREE.ShaderMaterial).uniforms.uOpacity.value = 0.55;
    sky.add(pts);
  }).catch(() => {});
  const constellations = new THREE.Group();
  constellations.visible = spacePrefs.get().constellations;
  sky.add(constellations);
  let constLayer: ConstellationLayer | null = null;
  loadConstellations().then((list) => { constLayer = buildConstellations(list, 0.9); constellations.add(constLayer.group); }).catch(() => {});
  const unsubPrefs = spacePrefs.subscribe((p) => { constellations.visible = p.constellations; });

  scene.add(buildDisc());
  const centre = new THREE.Group();
  centre.add(glowSprite(0xffe2b0, 0.06), makeLabel('Galactic centre (Sgr A*)', '#ffe2b0', 12));
  scene.add(centre);

  const R0 = GALAXY.r0Kpc;
  const sunPos = v3(mul(SCN_FROM_GAL, [-R0, 0, 0.0208]));
  const sun = new THREE.Group();
  sun.position.copy(sunPos);
  sun.add(glowSprite(0xffd27a, 0.05), makeLabel('Sun — you are here', '#ffd27a', 13));
  scene.add(sun);

  // The Sun's (near-circular) orbit.
  const orbit: THREE.Vector3[] = [];
  for (let i = 0; i <= 360; i++) {
    const a = (i / 360) * Math.PI * 2;
    orbit.push(v3(mul(SCN_FROM_GAL, [-R0 * Math.cos(a), R0 * Math.sin(a), 0])));
  }
  scene.add(line(orbit, 0xffd27a, 0.35, true));

  // Where the Sun was 66 million years ago (end of the dinosaurs), assuming a circular orbit.
  const myrS = 1e6 * 365.25 * 86_400;
  const ago = (myr: number, text: string) => {
    const a = -(GALAXY.vCircKmS * myr * myrS) / (R0 * GALAXY.kpcKm);
    const p = v3(mul(SCN_FROM_GAL, [-R0 * Math.cos(a), R0 * Math.sin(a), 0]));
    const g = new THREE.Group();
    g.position.copy(p);
    g.add(glowSprite(0xff9a6b, 0.025), makeLabel(text, '#ff9a6b', 11));
    scene.add(g);
  };
  ago(66, 'Sun 66 Myr ago (dinosaurs’ end)');
  ago(galacticYearMyr() / 2, `half a galactic year ago (${Math.round(galacticYearMyr() / 2)} Myr)`);

  // Direction of travel around the centre (toward l = 90°, Cygnus).
  const fwd = v3(mul(SCN_FROM_GAL, [0, 1, 0]));
  scene.add(new THREE.ArrowHelper(fwd, sunPos, 2.4, 0xffd27a, 0.35, 0.18));
  const fwdLabel = makeLabel(`${GALAXY.vCircKmS} km/s around the galaxy (toward Cygnus)`, '#ffd27a', 11);
  fwdLabel.position.copy(sunPos.clone().add(fwd.clone().multiplyScalar(2.5)));
  fwdLabel.center.set(-0.04, -0.4);
  scene.add(fwdLabel);

  // Solar apex: the Sun's motion relative to nearby stars.
  const apexGal = unit(mul(GAL_FROM_EQJ, radecVec(GALAXY.apexRaDec[0], GALAXY.apexRaDec[1])));
  const apex = v3(mul(SCN_FROM_GAL, apexGal));
  scene.add(new THREE.ArrowHelper(apex, sunPos, 1.1, 0x7fe0a8, 0.22, 0.12));
  const apexLabel = makeLabel(`${GALAXY.apexSpeedKmS} km/s vs nearby stars (toward Vega/Hercules)`, '#7fe0a8', 11);
  apexLabel.position.copy(sunPos.clone().add(apex.clone().multiplyScalar(1.15)));
  apexLabel.center.set(1.04, 1.2); // to the left of and below the arrow tip, clear of the orbit-speed label
  scene.add(apexLabel);

  // The solar system's orbital plane (ecliptic), tilted ~60° to the disc. Enlarged.
  const eclNorthGal = mul(GAL_FROM_EQJ, mul(transpose(ECL_FROM_EQJ), [0, 0, 1]));
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.62, 64), new THREE.MeshBasicMaterial({
    color: 0x5ab0ff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false,
  }));
  ring.position.copy(sunPos);
  ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v3(mul(SCN_FROM_GAL, eclNorthGal)));
  scene.add(ring);
  const ringLabel = makeLabel('Earth’s orbital plane (enlarged), tilted 60°', '#5ab0ff', 11);
  ringLabel.position.copy(sunPos.clone().add(new THREE.Vector3(0, -0.75, 0)));
  scene.add(ringLabel);

  camera.position.copy(sunPos.clone().add(new THREE.Vector3(-6, 9, 10)));
  controls.target.copy(sunPos.clone().multiplyScalar(0.65));
  controls.update();

  return {
    canvas,
    resize(w, h, shiftX = 0, shiftY = 0) {
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      if (shiftX || shiftY) camera.setViewOffset(w, h, shiftX, shiftY, w, h); else camera.clearViewOffset();
      camera.updateProjectionMatrix();
    },
    frame() {
      controls.update();
      skyHolder.position.copy(camera.position);
      skyHolder.scale.setScalar(camera.far * 0.5);
      if (constLayer) compensateLabelScale(constLayer, camera.far * 0.5);
      renderer.render(scene, camera);
    },
    destroy() {
      unsubPrefs();
      controls.dispose();
      disposeTree(scene);
      renderer.dispose();
    },
  };
}
