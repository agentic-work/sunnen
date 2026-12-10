// "Earth" space scene. One unit = one Earth radius. Earth turns on its real,
// tilted axis; the Sun and Moon are at their true distances and sizes.
// Drag Earth to spin it (moves the clock), drag space to orbit the camera,
// click Earth to pick a place.
import * as THREE from 'three';
import { detectGpu, pixelRatioCap, POWER_PREFERENCE } from '../gpu';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import moonUrl from './assets/moon.jpg';
import type { Store } from '../state';
import {
  ecefUp, earthSunDistanceAU, latLonFromEcef, moonPosScene, sceneFromEcef, sunDirScene, sunFixedYaw,
  ER_PER_AU, MOON_RADIUS_KM, EARTH_RADIUS_KM, SUN_RADIUS_KM, SIDEREAL_DAY_MS, SOLAR_DAY_MS, SCN_FROM_EQJ,
} from './astro';
import { buildEarth } from './earth';
import { spacePrefs } from './prefs';
import {
  buildConstellations, buildStarPoints, disposeTree, loadConstellations, glowSprite, latitudeCircle, line, loadStars, makeLabel, mat3ToMatrix4, type SceneView,
} from './common';

export interface SceneCtx {
  store: Store;
  pick(lat: number, lon: number): void;
}

export interface EarthSceneView extends SceneView { recenter(): void }

export function createEarthScene(ctx: SceneCtx): EarthSceneView {
  const { store } = ctx;
  const renderer = new THREE.WebGLRenderer({ antialias: !detectGpu().software, powerPreference: POWER_PREFERENCE });
  renderer.setPixelRatio(pixelRatioCap());
  renderer.setClearColor(0x02040a);
  const canvas = renderer.domElement;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 2e6);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 1.2;
  controls.maxDistance = 1.5e5;
  controls.zoomSpeed = 1.2;

  // `world` turns about ecliptic north in sun-fixed mode so the Sun stays put.
  const world = new THREE.Group();
  scene.add(world);

  const stars = new THREE.Group();
  stars.matrixAutoUpdate = false;
  mat3ToMatrix4(SCN_FROM_EQJ, stars.matrix);
  world.add(stars);
  loadStars().then((rows) => stars.add(buildStarPoints(rows, 1e6))).catch(() => {});
  const constellations = new THREE.Group();
  constellations.visible = spacePrefs.get().constellations;
  stars.add(constellations);
  loadConstellations().then((list) => constellations.add(buildConstellations(list, 9e5).group)).catch(() => {});
  const unsubPrefs = spacePrefs.subscribe((p) => { constellations.visible = p.constellations; });

  const earth = buildEarth();
  world.add(earth.frame);

  // Earth-fixed furniture: axis, equator, poles.
  const axis = line([new THREE.Vector3(0, 0, -1.6), new THREE.Vector3(0, 0, 1.6)], 0x9fd0ff, 0.9);
  const nLabel = makeLabel('N pole', '#9fd0ff', 12); nLabel.position.set(0, 0, 1.62);
  const sLabel = makeLabel('S pole', '#9fd0ff', 12); sLabel.position.set(0, 0, -1.62);
  const equator = line(latitudeCircle(0, 1.002), 0xffffff, 0.35);
  earth.frame.add(axis, nLabel, sLabel, equator);

  // Observer: marker, "straight up" line, and the circle of latitude it rides around.
  const observer = new THREE.Group();
  earth.frame.add(observer);
  let obsKey = '';
  let obsUpLine: THREE.Line | null = null;
  function buildObserver(lat: number, lon: number, name: string) {
    disposeTree(observer);
    observer.clear();
    const up = new THREE.Vector3(...ecefUp(lat, lon));
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.018, 16, 8), new THREE.MeshBasicMaterial({ color: 0x3ddc84 }));
    dot.position.copy(up);
    obsUpLine = line([up.clone(), up.clone().multiplyScalar(1.4)], 0x3ddc84);
    const label = makeLabel(name, '#3ddc84', 13);
    label.position.copy(up.clone().multiplyScalar(1.42));
    const ride = line(latitudeCircle(lat, 1.003), 0x3ddc84, 0.45, true);
    observer.add(dot, obsUpLine, label, ride);
  }

  // Sun at true distance and size, plus a glow so it is visible from far away.
  const sun = new THREE.Group();
  const sunBall = new THREE.Mesh(new THREE.SphereGeometry(SUN_RADIUS_KM / EARTH_RADIUS_KM, 48, 24), new THREE.MeshBasicMaterial({ color: 0xfff1c9 }));
  const sunGlow = glowSprite(0xffd27a, 0.16);
  const sunLabel = makeLabel('Sun', '#ffd27a', 13);
  sun.add(sunBall, sunGlow, sunLabel);
  world.add(sun);

  // Parallel sunlight arrows next to Earth.
  const rays = new THREE.Group();
  for (const [dy, dz] of [[0, 0], [0.55, 0.55], [-0.55, 0.55], [0.55, -0.55], [-0.55, -0.55]]) {
    const a = new THREE.ArrowHelper(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(3.2, dy, dz), 1.3, 0xffc35a, 0.1, 0.045);
    rays.add(a);
  }
  const raysLabel = makeLabel('sunlight', '#ffc35a', 11);
  raysLabel.position.set(3.25, 0.8, 0.8);
  rays.add(raysLabel);
  world.add(rays);

  // Subsolar point: where the Sun is straight overhead.
  const subsolar = glowSprite(0xffe08a, 0.035);
  world.add(subsolar);

  // Moon at its true distance and size, near side facing Earth.
  const moonTex = new THREE.TextureLoader().load(moonUrl);
  moonTex.colorSpace = THREE.SRGBColorSpace;
  const moonGeo = new THREE.SphereGeometry(MOON_RADIUS_KM / EARTH_RADIUS_KM, 48, 24);
  moonGeo.rotateY(-Math.PI / 2);
  const moon = new THREE.Mesh(moonGeo, new THREE.MeshStandardMaterial({ map: moonTex, roughness: 1, metalness: 0 }));
  const moonGlow = glowSprite(0xcfd6e6, 0.02);
  const moonLabel = makeLabel('Moon', '#cfd6e6', 12);
  const moonGroup = new THREE.Group();
  moonGroup.add(moon, moonGlow, moonLabel);
  world.add(moonGroup);
  const sunLight = new THREE.DirectionalLight(0xffffff, 3);
  world.add(sunLight, sunLight.target);
  scene.add(new THREE.AmbientLight(0xffffff, 0.04));

  // ---------- per-frame update ----------
  const sunWorld = new THREE.Vector3();
  let first = true;
  let lastFrame: 'sun' | 'stars' = store.get().spaceFrame;

  function update(t: Date) {
    const s = store.get();
    const m = sceneFromEcef(t);
    mat3ToMatrix4(m, earth.frame.matrix);
    earth.frame.matrixWorldNeedsUpdate = true;

    const sd = sunDirScene(t);
    const yaw = s.spaceFrame === 'sun' ? sunFixedYaw(sd) : 0;
    // Keep the camera's view of Earth steady when switching frames.
    if (s.spaceFrame !== lastFrame) {
      const dy = yaw - world.rotation.y;
      camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), dy);
      lastFrame = s.spaceFrame;
    }
    world.rotation.y = yaw;
    world.updateMatrixWorld(true);

    const sunV = new THREE.Vector3(...sd);
    const dER = earthSunDistanceAU(t) * ER_PER_AU;
    sun.position.copy(sunV).multiplyScalar(dER);
    sunLabel.position.set(0, 0, 0);
    sunWorld.copy(sunV).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    earth.setSunDir(sunWorld);
    sunLight.position.copy(sunV).multiplyScalar(dER);

    // Rays: rotate the bundle so it points from the Sun toward Earth.
    rays.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), sunV);
    subsolar.position.copy(sunV).multiplyScalar(1.004);

    const mp = new THREE.Vector3(...moonPosScene(t));
    moonGroup.position.copy(mp);
    moon.lookAt(world.localToWorld(new THREE.Vector3(0, 0, 0)));
    moonLabel.position.set(0.35, 0, 0);

    const loc = s.location;
    const key = `${loc.lat},${loc.lon},${loc.name}`;
    if (key !== obsKey) { obsKey = key; buildObserver(loc.lat, loc.lon, loc.name.split(',')[0]); }
    if (obsUpLine) {
      const up = new THREE.Vector3(...ecefUp(loc.lat, loc.lon)).applyMatrix4(earth.frame.matrix).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      (obsUpLine.material as THREE.LineBasicMaterial).color.set(up.dot(sunWorld) > 0 ? 0xffd27a : 0x3ddc84);
    }

    if (first) { first = false; recenter(); }
  }

  function recenter() {
    const loc = store.get().location;
    const up = new THREE.Vector3(...ecefUp(loc.lat, loc.lon)).applyMatrix4(earth.frame.matrix).applyAxisAngle(new THREE.Vector3(0, 1, 0), world.rotation.y);
    const dir = up.clone().add(sunWorld.clone().multiplyScalar(0.45)).add(new THREE.Vector3(0, 0.3, 0)).normalize();
    camera.position.copy(dir.multiplyScalar(4.2 / Math.min(1, Math.max(0.45, camera.aspect))));
    controls.target.set(0, 0, 0);
    controls.update();
  }

  // ---------- pointer: spin Earth / pick a place ----------
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let drag: { x: number; y: number; t0: number; eastSign: number; moved: boolean; hit: THREE.Vector3 } | null = null;

  function hitEarth(ev: PointerEvent): THREE.Vector3 | null {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObject(earth.mesh, false)[0];
    return h ? h.point.clone() : null;
  }

  /** +1 if dragging right moves the grabbed point eastward on screen, else −1. */
  function eastScreenSign(p: THREE.Vector3): number {
    const axisW = new THREE.Vector3(0, 0, 1).applyMatrix3(new THREE.Matrix3().setFromMatrix4(earth.frame.matrixWorld)).normalize();
    const east = new THREE.Vector3().crossVectors(axisW, p).normalize();
    const a = p.clone().project(camera), b = p.clone().add(east.multiplyScalar(0.02)).project(camera);
    return b.x >= a.x ? 1 : -1;
  }

  const onDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const p = hitEarth(ev);
    if (!p) return;
    controls.enabled = false;
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* synthetic or inactive pointer */ }
    drag = { x: ev.clientX, y: ev.clientY, t0: store.get().time.getTime(), eastSign: eastScreenSign(p), moved: false, hit: p };
    canvas.style.cursor = 'grabbing';
    ev.stopImmediatePropagation();
  };
  const onMove = (ev: PointerEvent) => {
    if (!drag) {
      if (ev.buttons === 0) canvas.style.cursor = hitEarth(ev) ? 'grab' : '';
      return;
    }
    const dx = ev.clientX - drag.x;
    if (Math.abs(dx) + Math.abs(ev.clientY - drag.y) > 4) drag.moved = true;
    if (!drag.moved) return;
    // One pixel of drag turns the globe by the angle one pixel spans on its surface, so the grabbed point follows the cursor.
    const dist = camera.position.distanceTo(controls.target);
    const degPerPx = Math.min(2, (2 * dist * Math.tan((camera.fov * Math.PI) / 360) / canvas.clientHeight) * (180 / Math.PI));
    const day = store.get().spaceFrame === 'sun' ? SOLAR_DAY_MS : SIDEREAL_DAY_MS;
    const dt = (dx * drag.eastSign * degPerPx / 360) * day;
    store.set({ time: new Date(drag.t0 + dt), live: false, playing: false });
  };
  const onUp = (ev: PointerEvent) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    controls.enabled = true;
    canvas.style.cursor = '';
    try { canvas.releasePointerCapture(ev.pointerId); } catch { /* already released */ }
    if (!d.moved) {
      const inv = earth.frame.matrixWorld.clone().invert();
      const e = d.hit.clone().applyMatrix4(inv);
      const p = latLonFromEcef([e.x, e.y, e.z]);
      ctx.pick(p.lat, p.lon);
    }
  };
  canvas.addEventListener('pointerdown', onDown, { capture: true });
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);

  return {
    canvas,
    recenter,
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
      canvas.removeEventListener('pointerdown', onDown, { capture: true });
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      unsubPrefs();
      controls.dispose();
      disposeTree(scene);
      renderer.dispose();
    },
  };
}
