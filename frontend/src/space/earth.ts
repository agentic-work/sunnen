// Textured Earth with a physically placed day/night terminator, shared by the
// Earth and Orbit scenes. Geometry is in Earth-fixed (ECEF) coordinates on a
// unit sphere; the caller sets `frame.matrix` to sceneFromEcef(t).
import * as THREE from 'three';
import dayUrl from './assets/earth-day.jpg';
import nightUrl from './assets/earth-night.jpg';

const VS = `
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vN = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

// sin(6°) ≈ 0.105: the civil-twilight edge.
const FS = `
  uniform sampler2D dayMap;
  uniform sampler2D nightMap;
  uniform vec3 sunDir;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vWorld;
  void main() {
    vec3 n = normalize(vN);
    float d = dot(n, sunDir);
    vec3 dayC = texture2D(dayMap, vUv).rgb;
    vec3 nightC = texture2D(nightMap, vUv).rgb;
    float day = smoothstep(-0.105, 0.03, d);
    vec3 lit = dayC * (0.16 + 0.95 * pow(clamp(d, 0.0, 1.0), 0.6));
    vec3 dark = nightC * 1.25 + dayC * 0.025;
    vec3 col = mix(dark, lit, day);
    float tw = smoothstep(-0.105, -0.01, d) * (1.0 - smoothstep(-0.01, 0.07, d));
    col += vec3(0.42, 0.17, 0.05) * tw * 0.18;
    vec3 v = normalize(cameraPosition - vWorld);
    float spec = pow(max(dot(reflect(-sunDir, n), v), 0.0), 40.0) * step(0.0, d);
    float water = smoothstep(0.12, 0.05, dayC.r + dayC.g * 0.2) * step(dayC.r, dayC.b);
    col += vec3(1.0, 0.92, 0.75) * spec * water * 0.45;
    gl_FragColor = vec4(col, 1.0);
  }`;

const ATMO_VS = `
  varying vec3 vN;
  varying vec3 vWorld;
  void main() {
    vN = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const ATMO_FS = `
  uniform vec3 sunDir;
  varying vec3 vN;
  varying vec3 vWorld;
  void main() {
    vec3 v = normalize(cameraPosition - vWorld);
    float rim = pow(1.0 - abs(dot(normalize(vN), v)), 3.0);
    float lit = smoothstep(-0.3, 0.4, dot(normalize(vN), sunDir));
    vec3 c = mix(vec3(0.05, 0.08, 0.2), vec3(0.35, 0.62, 1.0), lit);
    gl_FragColor = vec4(c, rim * (0.25 + 0.75 * lit));
  }`;

let texCache: { day: THREE.Texture; night: THREE.Texture } | null = null;
function textures() {
  if (texCache) return texCache;
  const loader = new THREE.TextureLoader();
  // The shader writes sampled sRGB values straight to an sRGB canvas, so no colour conversion.
  const load = (u: string) => { const t = loader.load(u); t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4; return t; };
  texCache = { day: load(dayUrl), night: load(nightUrl) };
  return texCache;
}

/** Maps three.js SphereGeometry's local axes onto ECEF (lon 0 at +X, north at +Z). */
const LOCAL_TO_ECEF = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);

export interface EarthModel {
  /** Earth-fixed frame: set `.matrix` each frame (matrixAutoUpdate is off). */
  frame: THREE.Group;
  /** The globe mesh, for ray-casting. */
  mesh: THREE.Mesh;
  /** Unit vector toward the Sun in world space. */
  setSunDir(v: THREE.Vector3): void;
}

export function buildEarth(segments = 128): EarthModel {
  const tex = textures();
  const uniforms = { dayMap: { value: tex.day }, nightMap: { value: tex.night }, sunDir: { value: new THREE.Vector3(1, 0, 0) } };
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, segments, segments / 2),
    new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, uniforms }),
  );
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(LOCAL_TO_ECEF);

  const atmoUniforms = { sunDir: uniforms.sunDir };
  const atmo = new THREE.Mesh(
    new THREE.SphereGeometry(1.022, 64, 32),
    new THREE.ShaderMaterial({
      vertexShader: ATMO_VS, fragmentShader: ATMO_FS, uniforms: atmoUniforms,
      transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
    }),
  );

  const frame = new THREE.Group();
  frame.matrixAutoUpdate = false;
  frame.add(mesh, atmo);
  return { frame, mesh, setSunDir: (v) => uniforms.sunDir.value.copy(v).normalize() };
}
