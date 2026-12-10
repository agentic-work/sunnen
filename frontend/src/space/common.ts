// Shared three.js helpers for the space and sky scenes.
import * as THREE from 'three';
import starsUrl from './assets/stars.json?url';
import constellationsUrl from './assets/constellations.json?url';
import { radecVec } from './astro';

/** [raDeg, decDeg, Vmag, temperatureK, HR] — Yale Bright Star Catalogue (J2000), V ≤ 5.5. */
export type StarRow = [number, number, number, number, number];

/** Proper names for the brightest stars, keyed by HR number. */
export const STAR_NAMES: Record<number, string> = {
  2491: 'Sirius', 2326: 'Canopus', 5340: 'Arcturus', 7001: 'Vega', 1708: 'Capella', 1713: 'Rigel',
  2943: 'Procyon', 472: 'Achernar', 2061: 'Betelgeuse', 5267: 'Hadar', 7557: 'Altair', 1457: 'Aldebaran',
  4730: 'Acrux', 6134: 'Antares', 5056: 'Spica', 2990: 'Pollux', 8728: 'Fomalhaut', 7924: 'Deneb',
  4853: 'Mimosa', 3982: 'Regulus', 424: 'Polaris', 2421: 'Alhena', 8425: 'Alnair', 4905: 'Alioth',
  1790: 'Bellatrix', 1903: 'Alnilam', 1948: 'Alnitak', 1852: 'Mintaka', 4301: 'Dubhe', 5191: 'Alkaid',
};

let starsPromise: Promise<StarRow[]> | null = null;
export function loadStars(): Promise<StarRow[]> {
  starsPromise ??= fetch(starsUrl).then((r) => r.json() as Promise<StarRow[]>);
  return starsPromise;
}

/** IAU constellation figures (d3-celestial, after Stellarium), J2000 RA/Dec in degrees. */
export interface Constellation { id: string; name: string; ra: number; dec: number; lines: [number, number][][] }

let constPromise: Promise<Constellation[]> | null = null;
export function loadConstellations(): Promise<Constellation[]> {
  constPromise ??= fetch(constellationsUrl).then((r) => r.json() as Promise<Constellation[]>);
  return constPromise;
}

const CLINE_VS = `
  varying float vWorldY;
  void main() {
    vWorldY = (modelMatrix * vec4(position, 1.0)).y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const CLINE_FS = `
  varying float vWorldY;
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uHorizonClip;
  void main() {
    if (uHorizonClip > 0.5 && vWorldY < 0.0) discard;
    gl_FragColor = vec4(uColor, uOpacity);
  }`;

export interface ConstellationLayer {
  group: THREE.Group;
  labels: THREE.Sprite[];
  material: THREE.ShaderMaterial;
}

/**
 * Constellation figures and names on a sphere of the given radius, in the
 * J2000 equatorial frame (the parent supplies the rotation into the scene).
 */
export function buildConstellations(list: Constellation[], radius: number, labelPx = 11, labelScale = 1): ConstellationLayer {
  const pos: number[] = [];
  for (const c of list) for (const seg of c.lines) for (let i = 0; i + 1 < seg.length; i++) {
    const a = radecVec(seg[i][0], seg[i][1]), b = radecVec(seg[i + 1][0], seg[i + 1][1]);
    pos.push(a[0] * radius, a[1] * radius, a[2] * radius, b[0] * radius, b[1] * radius, b[2] * radius);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const material = new THREE.ShaderMaterial({
    vertexShader: CLINE_VS, fragmentShader: CLINE_FS, transparent: true, depthWrite: false,
    uniforms: { uColor: { value: new THREE.Color(0x7fa6e0) }, uOpacity: { value: 0.38 }, uHorizonClip: { value: 0 } },
  });
  const lines = new THREE.LineSegments(g, material);
  lines.frustumCulled = false;
  const group = new THREE.Group();
  group.add(lines);
  const labels: THREE.Sprite[] = [];
  for (const c of list) {
    const lb = makeLabel(c.name, '#7f93b4', labelPx);
    lb.center.set(0.5, 0.5);
    lb.material.depthTest = true; // hidden behind Earth, like the stars
    lb.renderOrder = 0;
    lb.scale.multiplyScalar(labelScale);
    lb.userData.baseScale = lb.scale.clone();
    const v = radecVec(c.ra, c.dec);
    lb.position.set(v[0] * radius * 0.99, v[1] * radius * 0.99, v[2] * radius * 0.99);
    group.add(lb);
    labels.push(lb);
  }
  return { group, labels, material };
}

/**
 * Undo a parent's uniform scale on the labels. Non-attenuated sprites still
 * inherit object scale, so labels on a star sphere that is scaled to fit the
 * camera's depth range would otherwise grow with it.
 */
export function compensateLabelScale(layer: ConstellationLayer, parentScale: number) {
  for (const lb of layer.labels) lb.scale.copy(lb.userData.baseScale).divideScalar(parentScale);
}

/** Approximate star colour from effective temperature (Ballesteros 2012 → blackbody RGB). */
export function starColor(k: number): THREE.Color {
  const t = Math.max(1000, Math.min(40000, k)) / 100;
  const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332);
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * Math.pow(t - 60, -0.0755);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  const c = (v: number) => Math.max(0, Math.min(255, v)) / 255;
  return new THREE.Color(c(r), c(g), c(b));
}

const STAR_VS = `
  attribute float size;
  attribute vec3 color;
  varying vec3 vColor;
  varying float vWorldY;
  uniform float uPixelRatio;
  void main() {
    vColor = color;
    vWorldY = (modelMatrix * vec4(position, 1.0)).y;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = size * uPixelRatio;
  }`;
const STAR_FS = `
  varying vec3 vColor;
  varying float vWorldY;
  uniform float uOpacity;
  uniform float uHorizonClip;
  void main() {
    if (uHorizonClip > 0.5 && vWorldY < 0.0) discard;
    vec2 p = gl_PointCoord - 0.5;
    float a = smoothstep(0.5, 0.0, length(p));
    gl_FragColor = vec4(vColor, a * uOpacity);
  }`;

/** Star sphere of the given radius in the catalogue's (J2000 equatorial) frame. */
export function buildStarPoints(stars: StarRow[], radius: number): THREE.Points {
  const pos = new Float32Array(stars.length * 3);
  const col = new Float32Array(stars.length * 3);
  const size = new Float32Array(stars.length);
  stars.forEach(([ra, dec, mag, k], i) => {
    const v = radecVec(ra, dec);
    pos.set([v[0] * radius, v[1] * radius, v[2] * radius], i * 3);
    const c = starColor(k);
    col.set([c.r, c.g, c.b], i * 3);
    size[i] = Math.max(1.2, 6.5 - mag * 0.95);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const m = new THREE.ShaderMaterial({
    vertexShader: STAR_VS, fragmentShader: STAR_FS, transparent: true, depthWrite: false,
    uniforms: { uOpacity: { value: 1 }, uHorizonClip: { value: 0 }, uPixelRatio: { value: Math.min(2, window.devicePixelRatio || 1) } },
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  return pts;
}

/** Text label that stays the same size on screen. */
export function makeLabel(text: string, color = '#e8edf5', px = 13): THREE.Sprite {
  const dpr = 2;
  const font = `600 ${px * dpr}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d')!;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 12 * dpr;
  const h = Math.ceil(px * dpr * 1.6);
  cv.width = w; cv.height = h;
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,.9)';
  ctx.shadowBlur = 6;
  ctx.fillStyle = color;
  ctx.fillText(text, 6 * dpr, h / 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true });
  const s = new THREE.Sprite(mat);
  s.center.set(-0.04, 0.5);
  s.renderOrder = 10;
  s.userData.aspect = w / h;
  setLabelHeight(s, 0.026 * px / 13);
  return s;
}

/** Height of a non-attenuated sprite as a fraction of the viewport height. */
export function setLabelHeight(s: THREE.Sprite, h: number) {
  s.scale.set(h * (s.userData.aspect ?? 1), h, 1);
}

let glowTex: THREE.Texture | null = null;
/** Soft radial glow used for the Sun and for point-like bodies. */
export function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,240,200,.95)');
  g.addColorStop(0.45, 'rgba(255,190,90,.35)');
  g.addColorStop(1, 'rgba(255,160,40,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(cv);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

/** A glow sprite of fixed on-screen size (fraction of viewport height). */
export function glowSprite(color: THREE.ColorRepresentation, h: number): THREE.Sprite {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color, sizeAttenuation: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
  }));
  s.scale.set(h, h, 1);
  return s;
}

/** Polyline through points (scene coordinates). */
export function line(points: THREE.Vector3[], color: THREE.ColorRepresentation, opacity = 1, dashed = false): THREE.Line {
  const g = new THREE.BufferGeometry().setFromPoints(points);
  const m = dashed
    ? new THREE.LineDashedMaterial({ color, transparent: opacity < 1, opacity, dashSize: 0.06, gapSize: 0.05 })
    : new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
  const l = new THREE.Line(g, m);
  if (dashed) l.computeLineDistances();
  return l;
}

/** Circle of latitude (degrees) on a unit sphere, in Earth-fixed coordinates. */
export function latitudeCircle(latDeg: number, r = 1.001, n = 180): THREE.Vector3[] {
  const p = (latDeg * Math.PI) / 180;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const l = (i / n) * Math.PI * 2;
    pts.push(new THREE.Vector3(r * Math.cos(p) * Math.cos(l), r * Math.cos(p) * Math.sin(l), r * Math.sin(p)));
  }
  return pts;
}

/** Recursively free GPU resources. */
export function disposeTree(o: THREE.Object3D) {
  o.traverse((c) => {
    const any = c as THREE.Mesh;
    any.geometry?.dispose?.();
    const mats = Array.isArray(any.material) ? any.material : any.material ? [any.material] : [];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture && v !== glowTex) v.dispose();
      m.dispose();
    }
  });
}

export function mat3ToMatrix4(m: number[], out = new THREE.Matrix4()): THREE.Matrix4 {
  return out.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
}

/** A scene that the view host can mount, update from the store, render and tear down. */
export interface SceneView {
  readonly canvas: HTMLCanvasElement;
  /** `shiftX`/`shiftY` move the picture's centre left/up by that many CSS px (to clear the sidebar and seasons bar). */
  resize(w: number, h: number, shiftX?: number, shiftY?: number): void;
  /** Called every animation frame; `t` is the displayed instant. */
  frame(t: Date): void;
  destroy(): void;
}
