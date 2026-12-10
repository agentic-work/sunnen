// "Sky" scene: standing at the selected place. Horizon, compass, today's sun
// path, the Sun, Moon, naked-eye planets and the bright stars, all at their
// apparent (refracted) positions for the displayed instant. Drag to look
// around, scroll to zoom.
import * as THREE from 'three';
import { detectGpu, pixelRatioCap, POWER_PREFERENCE } from '../gpu';
import type { Store } from '../state';
import { sunPosition, sunPath } from '../sun';
import { azAltScene, bodiesAltAz, moonPhase, sceneFromEqjAtObserver, type Vec3 } from './astro';
import { spacePrefs } from './prefs';
import {
  buildConstellations, loadConstellations, type ConstellationLayer,
  buildStarPoints, disposeTree, glowSprite, line, loadStars, makeLabel, mat3ToMatrix4, STAR_NAMES, type SceneView,
} from './common';
import { radecVec } from './astro';
import { safeZone } from '../ui/format';
import { dayStartUtc, localDateISO, minuteOfDay } from '../ui/tztime';

const R = 500;
const v3 = (v: Vec3, k = R) => new THREE.Vector3(v[0] * k, v[1] * k, v[2] * k);

const SKY_VS = `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const SKY_FS = `
  uniform vec3 sunDir;
  uniform float sunEl;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float day = smoothstep(-0.12, 0.12, sunDir.y);
    float tw = smoothstep(-0.32, -0.02, sunDir.y) * (1.0 - smoothstep(-0.02, 0.2, sunDir.y));
    if (d.y < 0.0) {
      vec3 g = mix(vec3(0.015, 0.02, 0.02), vec3(0.16, 0.2, 0.14), day);
      gl_FragColor = vec4(g * (1.0 - 0.4 * smoothstep(0.0, -0.3, d.y)), 1.0);
      return;
    }
    vec3 zenith = mix(vec3(0.004, 0.008, 0.025), vec3(0.17, 0.4, 0.82), day);
    vec3 horizon = mix(vec3(0.02, 0.03, 0.06), vec3(0.62, 0.78, 0.95), day);
    float h = pow(1.0 - d.y, 3.0);
    vec3 c = mix(zenith, horizon, h);
    float toward = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(sunDir.x, 0.0, sunDir.z) + 1e-5)), 0.0);
    c += vec3(0.9, 0.38, 0.1) * tw * pow(toward, 3.0) * h;
    float cs = max(dot(d, sunDir), 0.0);
    float glow = pow(cs, 2000.0) * 0.8 + pow(cs, 120.0) * 0.25;
    c += vec3(1.0, 0.9, 0.7) * glow * (0.3 + 0.7 * day) * step(-0.05, sunDir.y);
    gl_FragColor = vec4(c, 1.0);
  }`;

export function createSkyScene(store: Store): SceneView {
  const renderer = new THREE.WebGLRenderer({ antialias: !detectGpu().software, powerPreference: POWER_PREFERENCE });
  renderer.setPixelRatio(pixelRatioCap());
  const canvas = renderer.domElement;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 5000);
  // Non-attenuated sprites scale with tan(fov/2); the labels were sized for a 40° view.
  const FOV_K = Math.tan((75 / 2) * Math.PI / 180) / Math.tan(20 * Math.PI / 180);
  const fixSize = <T extends THREE.Object3D>(o: T): T => { o.traverse((c) => { if (c instanceof THREE.Sprite) c.scale.multiplyScalar(FOV_K); }); return o; };
  camera.rotation.order = 'YXZ';

  const skyUniforms = { sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunEl: { value: 0 } };
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(R * 2, 64, 32), new THREE.ShaderMaterial({
    vertexShader: SKY_VS, fragmentShader: SKY_FS, uniforms: skyUniforms, side: THREE.BackSide, depthWrite: false,
  })));

  // Stars (and named-star labels) in J2000, turned to this place and instant.
  const stars = new THREE.Group();
  stars.matrixAutoUpdate = false;
  scene.add(stars);
  let starMat: THREE.ShaderMaterial | null = null;
  const starLabels: THREE.Sprite[] = [];
  loadStars().then((rows) => {
    const pts = buildStarPoints(rows, R * 1.5);
    starMat = pts.material as THREE.ShaderMaterial;
    starMat.uniforms.uHorizonClip.value = 1;
    stars.add(pts);
    for (const [ra, dec, mag, , hr] of rows) {
      const name = STAR_NAMES[hr];
      if (!name || mag > 2.1) continue;
      const lb = fixSize(makeLabel(name, '#aab6c8', 10));
      lb.position.copy(v3(radecVec(ra, dec), R * 1.45));
      stars.add(lb);
      starLabels.push(lb);
    }
  }).catch(() => {});

  // Constellation figures, clipped at the horizon like the stars.
  let constLayer: ConstellationLayer | null = null;
  loadConstellations().then((list) => {
    constLayer = buildConstellations(list, R * 1.42, 11, FOV_K);
    constLayer.material.uniforms.uHorizonClip.value = 1;
    constLayer.group.visible = spacePrefs.get().constellations;
    stars.add(constLayer.group);
  }).catch(() => {});
  const unsubPrefs = spacePrefs.subscribe((p) => { if (constLayer) constLayer.group.visible = p.constellations; });

  // Compass + altitude grid.
  const grid = new THREE.Group();
  const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  DIRS.forEach((d, i) => {
    const lb = fixSize(makeLabel(d, i % 2 ? '#8b96a8' : '#ffffff', i % 2 ? 12 : 16));
    lb.position.copy(v3(azAltScene(i * 45, 1.2), R * 0.9));
    lb.center.set(0.5, 0);
    grid.add(lb);
  });
  for (const alt of [0, 30, 60]) {
    const pts: THREE.Vector3[] = [];
    for (let a = 0; a <= 360; a += 3) pts.push(v3(azAltScene(a, alt), R * 0.95));
    grid.add(line(pts, 0xffffff, alt === 0 ? 0.35 : 0.1));
    if (alt) { const lb = fixSize(makeLabel(`${alt}°`, '#6c7686', 10)); lb.position.copy(v3(azAltScene(180, alt), R * 0.95)); grid.add(lb); }
  }
  scene.add(grid);

  // Today's sun path with hour marks.
  const pathGroup = new THREE.Group();
  scene.add(pathGroup);
  let pathKey = '';

  const sun = new THREE.Group();
  const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(R * 0.0046 * 1.5, 32), new THREE.MeshBasicMaterial({ color: 0xfff6d8, depthTest: false }));
  const sunGlow = glowSprite(0xffd27a, 0.1);
  const sunLabel = makeLabel('Sun', '#ffd27a', 13);
  sun.add(sunDisc, fixSize(sunGlow), fixSize(sunLabel));
  scene.add(sun);

  const bodyGroups = new Map<string, { g: THREE.Group; label: THREE.Sprite }>();
  function bodyGroup(name: string): { g: THREE.Group; label: THREE.Sprite } {
    let b = bodyGroups.get(name);
    if (!b) {
      const g = new THREE.Group();
      const isMoon = name === 'Moon';
      g.add(fixSize(glowSprite(isMoon ? 0xe6ecf6 : 0xfff0d0, isMoon ? 0.05 : 0.02)));
      const label = fixSize(makeLabel(name, isMoon ? '#e6ecf6' : '#f2e3c0', 11));
      g.add(label);
      scene.add(g);
      b = { g, label };
      bodyGroups.set(name, b);
    }
    return b;
  }

  // ---------- look controls ----------
  let yaw = 0, pitch = 0.25, aimed = false;
  let drag: { x: number; y: number; yaw: number; pitch: number } | null = null;
  const onDown = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, yaw, pitch }; try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic or inactive pointer */ } canvas.style.cursor = 'grabbing'; };
  const onMove = (e: PointerEvent) => {
    if (!drag) return;
    const k = (camera.fov * Math.PI / 180) / canvas.clientHeight;
    yaw = drag.yaw + (e.clientX - drag.x) * k;
    pitch = Math.max(-0.4, Math.min(Math.PI / 2, drag.pitch + (e.clientY - drag.y) * k));
  };
  const onUp = () => { drag = null; canvas.style.cursor = ''; };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    camera.fov = Math.max(15, Math.min(110, camera.fov * Math.exp(e.deltaY * 0.001)));
    camera.updateProjectionMatrix();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  let lastBodies = 0;
  function update(t: Date) {
    const { location: loc } = store.get();
    const sp = sunPosition(t, loc.lat, loc.lon);
    const sd = azAltScene(sp.azimuth, sp.elevation);
    sun.position.copy(v3(sd));
    sun.lookAt(0, 0, 0);
    skyUniforms.sunDir.value.set(sd[0], sd[1], sd[2]);
    skyUniforms.sunEl.value = sp.elevation;
    // Face the Sun by day, south (where most of the sky turns) by night.
    if (!aimed) { aimed = true; yaw = -(sp.elevation > -6 ? sp.azimuth : 180) * Math.PI / 180; }

    mat3ToMatrix4(sceneFromEqjAtObserver(t, loc.lat, loc.lon), stars.matrix);
    stars.matrixWorldNeedsUpdate = true;
    // Stars fade in through twilight: invisible above −4°, full by −14°.
    const vis = Math.max(0, Math.min(1, (-sp.elevation - 4) / 10));
    if (starMat) starMat.uniforms.uOpacity.value = vis;
    stars.updateMatrixWorld(true);
    const wp = new THREE.Vector3();
    for (const lb of starLabels) { lb.getWorldPosition(wp); lb.visible = vis > 0.3 && wp.y > 0; }
    if (constLayer) {
      constLayer.material.uniforms.uOpacity.value = 0.38 * vis;
      for (const lb of constLayer.labels) { lb.getWorldPosition(wp); lb.visible = vis > 0.3 && wp.y > 0; }
    }

    // Moon & planets (Astronomy Engine), refreshed ~5×/s.
    const now = performance.now();
    if (now - lastBodies > 200 || store.get().playing) {
      lastBodies = now;
      for (const b of bodiesAltAz(t, loc.lat, loc.lon)) {
        const { g, label } = bodyGroup(b.body);
        g.position.copy(v3(azAltScene(b.az, b.alt), R * 0.98));
        const planetVisible = b.body === 'Moon' || vis > 0.2 || b.mag < -3.5;
        g.visible = b.alt > -0.5 && planetVisible;
        if (b.body === 'Moon') {
          const ph = moonPhase(t);
          const txt = `Moon · ${ph.name} ${Math.round(ph.illum * 100)}%`;
          if (label.userData.text !== txt) {
            g.remove(label); disposeTree(label);
            const nl = fixSize(makeLabel(txt, '#e6ecf6', 11)); nl.userData.text = txt;
            g.add(nl); bodyGroups.set('Moon', { g, label: nl });
          }
        }
      }
    }

    // Sun path for the local day (re-computed when the day or place changes).
    const tz = safeZone(loc.timeZone);
    const key = `${loc.lat},${loc.lon},${localDateISO(t.getTime(), tz)}`;
    if (key !== pathKey) {
      pathKey = key;
      disposeTree(pathGroup);
      pathGroup.clear();
      const samples = sunPath(dayStartUtc(t.getTime(), tz), loc.lat, loc.lon, 5);
      const above = samples.map((s) => v3(azAltScene(s.azimuth, s.elevation), R * 0.97));
      if (above.length > 1) pathGroup.add(line(above, 0xffc35a, 0.55));
      const fmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', timeZone: tz });
      for (const s of samples) {
        const d = new Date(s.unixMs);
        if (minuteOfDay(s.unixMs, tz) % 60 !== 0 || s.elevation < -2) continue;
        const dot = fixSize(glowSprite(0xffc35a, 0.012));
        dot.position.copy(v3(azAltScene(s.azimuth, s.elevation), R * 0.97));
        const lb = fixSize(makeLabel(fmt.format(d), '#ffc35a', 10));
        lb.position.copy(dot.position);
        pathGroup.add(dot, lb);
      }
    }

    camera.rotation.set(pitch, yaw, 0);
  }

  return {
    canvas,
    resize(w, h, shiftX = 0, shiftY = 0) {
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      if (shiftX || shiftY) camera.setViewOffset(w, h, shiftX, shiftY, w, h); else camera.clearViewOffset();
      camera.updateProjectionMatrix();
    },
    frame(t) {
      update(t);
      renderer.render(scene, camera);
    },
    destroy() {
      unsubPrefs();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      disposeTree(scene);
      renderer.dispose();
    },
  };
}
