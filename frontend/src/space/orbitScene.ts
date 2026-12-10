// "Orbit" scene: the solar system around its barycentre (centre of mass).
// One unit = 1 AU, true positions from VSOP87. Bodies are drawn at true size
// plus a fixed-size marker so they stay visible; zoom in to see real sizes.
// Earth's axis is drawn long so you can see it keep pointing the same way
// all year — which is what makes the seasons.
import * as THREE from 'three';
import { detectGpu, pixelRatioCap, POWER_PREFERENCE } from '../gpu';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import * as A from 'astronomy-engine';
import type { Store } from '../state';
import {
  helioScene, northPoleScene, orbitalPeriodDays, sceneFromEcef, seasons, sunFromBarycentreScene,
  AU_KM, EARTH_RADIUS_KM, PLANETS, SUN_RADIUS_KM, SCN_FROM_EQJ, type Vec3,
} from './astro';
import { buildEarth } from './earth';
import {
  buildConstellations, buildStarPoints, compensateLabelScale, type ConstellationLayer, disposeTree, glowSprite, line, loadConstellations, loadStars, makeLabel, mat3ToMatrix4, type SceneView,
} from './common';
import { spacePrefs } from './prefs';

export type OrbitFocus = 'inner' | 'outer' | 'earth' | 'sun';

export interface OrbitSceneView extends SceneView { focus(f: OrbitFocus): void }

const DAY_MS = 86_400_000;
const v3 = (v: Vec3) => new THREE.Vector3(v[0], v[1], v[2]);

export function createOrbitScene(_store: Store): OrbitSceneView {
  const renderer = new THREE.WebGLRenderer({ antialias: !detectGpu().software, powerPreference: POWER_PREFERENCE });
  renderer.setPixelRatio(pixelRatioCap());
  renderer.setClearColor(0x02040a);
  const canvas = renderer.domElement;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 1e-6, 1e6);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.minDistance = 2e-5;
  controls.maxDistance = 400;

  // The star sphere follows the camera (stars are at infinity) and is sized
  // inside the far plane, which moves with the zoom level.
  const starHolder = new THREE.Group();
  const stars = new THREE.Group();
  stars.matrixAutoUpdate = false;
  mat3ToMatrix4(SCN_FROM_EQJ, stars.matrix);
  starHolder.add(stars);
  scene.add(starHolder);
  loadStars().then((rows) => stars.add(buildStarPoints(rows, 1))).catch(() => {});
  const constellations = new THREE.Group();
  constellations.visible = spacePrefs.get().constellations;
  stars.add(constellations);
  let constLayer: ConstellationLayer | null = null;
  loadConstellations().then((list) => { constLayer = buildConstellations(list, 0.9); constellations.add(constLayer.group); }).catch(() => {});
  const unsubPrefs = spacePrefs.subscribe((p) => { constellations.visible = p.constellations; });

  // Barycentre marker at the origin.
  const bary = new THREE.Group();
  const baryDot = new THREE.Mesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: 0xff6bd6, wireframe: true }));
  const baryLabel = makeLabel('centre of mass (barycentre)', '#ff9be4', 11);
  bary.add(baryDot, baryLabel);
  scene.add(bary);

  // Sun at true size, plus glow and its wobble trail.
  const sunR = SUN_RADIUS_KM / AU_KM;
  const sun = new THREE.Group();
  const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff1c9, transparent: true });
  sun.add(new THREE.Mesh(new THREE.SphereGeometry(sunR, 48, 24), sunMat));
  sun.add(glowSprite(0xffcf6a, 0.07));
  const sunLabel = makeLabel('Sun', '#ffd27a', 13);
  sun.add(sunLabel);
  scene.add(sun);
  scene.add(new THREE.PointLight(0xffffff, 2.2, 0, 0));
  scene.add(new THREE.AmbientLight(0xffffff, 0.05));
  let wobble: THREE.Line | null = null;
  const wobbleLabel = makeLabel('path of the Sun’s centre, 20 years each way', '#ffb020', 11);
  scene.add(wobbleLabel);
  let wobbleT0 = NaN;

  // Planets.
  interface P { def: typeof PLANETS[number]; group: THREE.Group; orbit: THREE.Line | null; orbitT0: number; label: THREE.Sprite }
  const planets: P[] = PLANETS.map((def) => {
    const group = new THREE.Group();
    const r = def.radiusKm / AU_KM;
    if (def.name !== 'Earth') {
      group.add(new THREE.Mesh(new THREE.SphereGeometry(r, 32, 16), new THREE.MeshLambertMaterial({ color: def.color })));
    }
    group.add(glowSprite(def.color, def.name === 'Earth' ? 0.03 : 0.022));
    const label = makeLabel(def.name, '#' + def.color.toString(16).padStart(6, '0'), 12);
    group.add(label);
    scene.add(group);
    return { def, group, orbit: null, orbitT0: NaN, label };
  });
  const earthP = planets.find((p) => p.def.name === 'Earth')!;

  // Earth: textured globe at true size + its long axis (always toward Polaris).
  const earth = buildEarth(64);
  const earthScale = new THREE.Group();
  earthScale.scale.setScalar(EARTH_RADIUS_KM / AU_KM);
  earthScale.add(earth.frame);
  earthP.group.add(earthScale);
  const axisLen = 0.16;
  const axis = line([new THREE.Vector3(0, -axisLen, 0), new THREE.Vector3(0, axisLen, 0)], 0x9fd0ff, 0.95);
  const axisLabel = makeLabel('Earth\'s axis → Polaris', '#9fd0ff', 11);
  axisLabel.position.set(0, axisLen, 0);
  const axisGroup = new THREE.Group();
  axisGroup.add(axis, axisLabel);
  earthP.group.add(axisGroup);
  const sunEarth = line([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)], 0xffc35a, 0.35, true);
  scene.add(sunEarth);

  // Moon (true distance; glow marker).
  const moon = new THREE.Group();
  moon.add(new THREE.Mesh(new THREE.SphereGeometry(1737.4 / AU_KM, 24, 12), new THREE.MeshLambertMaterial({ color: 0xbfc4cc })));
  moon.add(glowSprite(0xcfd6e6, 0.012));
  const moonLabel = makeLabel('Moon', '#cfd6e6', 11);
  moon.add(moonLabel);
  scene.add(moon);

  // Equinox & solstice marks on Earth's orbit for the displayed year.
  const seasonGroup = new THREE.Group();
  scene.add(seasonGroup);
  let seasonYear = NaN;

  function orbitPoints(body: A.Body, t: Date, sunOff: THREE.Vector3): THREE.Vector3[] {
    const P = orbitalPeriodDays(body) * DAY_MS;
    const n = 360;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= n; i++) {
      const ti = new Date(t.getTime() + (i / n - 0.5) * P);
      pts.push(v3(helioScene(body, ti)).add(sunOff));
    }
    return pts;
  }

  let focusMode: OrbitFocus = 'inner';
  let first = true;

  function update(t: Date) {
    const ms = t.getTime();
    // Everything is placed relative to the barycentre.
    const sunOff = v3(sunFromBarycentreScene(t));
    sun.position.copy(sunOff);

    if (!wobble || Math.abs(ms - wobbleT0) > 365 * DAY_MS) {
      if (wobble) { scene.remove(wobble); disposeTree(wobble); }
      const pts: THREE.Vector3[] = [];
      for (let d = -20 * 365.25; d <= 20 * 365.25; d += 15) pts.push(v3(sunFromBarycentreScene(new Date(ms + d * DAY_MS))));
      wobble = line(pts, 0xffb020, 0.85);
      (wobble.material as THREE.LineBasicMaterial).depthTest = false;
      wobble.renderOrder = 5;
      wobbleT0 = ms;
      scene.add(wobble);
      wobbleLabel.position.copy(pts[0]);
    }

    for (const p of planets) {
      p.group.position.copy(v3(helioScene(p.def.body, t))).add(sunOff);
      const P = orbitalPeriodDays(p.def.body) * DAY_MS;
      if (!p.orbit || Math.abs(ms - p.orbitT0) > P * 0.05) {
        if (p.orbit) { scene.remove(p.orbit); disposeTree(p.orbit); }
        p.orbit = line(orbitPoints(p.def.body, t, sunOff), p.def.color, p.def.name === 'Earth' ? 0.7 : 0.35);
        p.orbitT0 = ms;
        scene.add(p.orbit);
      }
    }

    // Earth's spin, lighting and axis.
    mat3ToMatrix4(sceneFromEcef(t), earth.frame.matrix);
    earth.frame.matrixWorldNeedsUpdate = true;
    const ep = earthP.group.position;
    earth.setSunDir(sun.position.clone().sub(ep).normalize());
    axisGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v3(northPoleScene(t)));
    const pos = sunEarth.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, sun.position.x, sun.position.y, sun.position.z);
    pos.setXYZ(1, ep.x, ep.y, ep.z);
    pos.needsUpdate = true;
    sunEarth.computeLineDistances();

    const mg = A.GeoMoon(t);
    moon.position.copy(ep).add(v3([
      SCN_FROM_EQJ[0] * mg.x + SCN_FROM_EQJ[1] * mg.y + SCN_FROM_EQJ[2] * mg.z,
      SCN_FROM_EQJ[3] * mg.x + SCN_FROM_EQJ[4] * mg.y + SCN_FROM_EQJ[5] * mg.z,
      SCN_FROM_EQJ[6] * mg.x + SCN_FROM_EQJ[7] * mg.y + SCN_FROM_EQJ[8] * mg.z,
    ]));

    const year = t.getUTCFullYear();
    if (year !== seasonYear) {
      seasonYear = year;
      disposeTree(seasonGroup);
      seasonGroup.clear();
      for (const s of seasons(year)) {
        const p = v3(helioScene(A.Body.Earth, s.date)).add(sunOff);
        const dot = glowSprite(0x9fd0ff, 0.014);
        dot.position.copy(p);
        const lb = makeLabel(`${s.name} (${s.date.toISOString().slice(5, 10)})`, '#9fd0ff', 10);
        lb.position.copy(p);
        seasonGroup.add(dot, lb);
      }
    }

    // Depth range follows the zoom: from Earth close-ups (1e-5 AU) to Neptune.
    const camD = camera.position.distanceTo(controls.target);
    camera.near = Math.max(1e-8, camD * 0.002);
    camera.far = Math.max(60, camD * 1e4);
    camera.updateProjectionMatrix();
    starHolder.position.copy(camera.position);
    starHolder.scale.setScalar(camera.far * 0.5);
    if (constLayer) compensateLabelScale(constLayer, camera.far * 0.5);

    // Scale the barycentre marker with the camera distance so it stays visible.
    baryDot.scale.setScalar(camD * 0.006);
    baryLabel.visible = camD < 0.2;
    // Close in, see through the Sun to the barycentre and the wobble trail.
    sunMat.opacity = camD < 0.1 ? 0.3 : 1;
    sunMat.depthWrite = camD >= 0.1;
    wobbleLabel.visible = camD < 0.1;
    moonLabel.visible = camD < 0.05;
    moon.visible = camD < 0.5;

    if (focusMode === 'earth') {
      const delta = ep.clone().sub(controls.target);
      controls.target.add(delta);
      camera.position.add(delta);
    }
    if (first) { first = false; focus('inner'); }
  }

  function focus(f: OrbitFocus) {
    focusMode = f;
    const ep = earthP.group.position;
    if (f === 'inner') { controls.target.set(0, 0, 0); camera.position.set(0.3, 2.6, 1.5); }
    if (f === 'outer') { controls.target.set(0, 0, 0); camera.position.set(0, 26, 38); }
    if (f === 'sun') { controls.target.set(0, 0, 0); camera.position.set(0, 0.03, 0.025); }
    if (f === 'earth') {
      controls.target.copy(ep);
      const out = ep.clone().normalize();
      camera.position.copy(ep).add(out.multiplyScalar(0.0006)).add(new THREE.Vector3(0, 0.00025, 0)).add(
        new THREE.Vector3(-ep.z, 0, ep.x).normalize().multiplyScalar(0.0004));
    }
    controls.update();
  }

  return {
    canvas,
    focus,
    resize(w, h, shiftX = 0, shiftY = 0) {
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      if (shiftX || shiftY) camera.setViewOffset(w, h, shiftX, shiftY, w, h); else camera.clearViewOffset();
      camera.updateProjectionMatrix();
    },
    frame(t) {
      update(t);
      controls.update();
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
