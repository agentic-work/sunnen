// Graphics detection. Every renderer asks the browser engine (WKWebView on
// macOS, WebView2 on Windows) for the high-performance GPU, which selects the
// discrete GPU on machines that have two. This module reports which GPU the
// engine actually gave us, and whether it is a software rasteriser (no usable
// GPU), in which case the 3D views render at lower cost.

export interface GpuInfo {
  /** Unmasked renderer string, e.g. "Apple M3 Pro" or "ANGLE (NVIDIA, GeForce RTX 4070 Direct3D11 …)". */
  renderer: string;
  vendor: string;
  webgl2: boolean;
  /** True for SwiftShader / llvmpipe / Microsoft Basic Render Driver and similar CPU renderers. */
  software: boolean;
  available: boolean;
}

export const POWER_PREFERENCE: WebGLPowerPreference = 'high-performance';

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen/i;

let cached: GpuInfo | null = null;

export function detectGpu(): GpuInfo {
  if (cached) return cached;
  const none: GpuInfo = { renderer: 'unavailable', vendor: '', webgl2: false, software: true, available: false };
  if (typeof document === 'undefined') return (cached = none);
  try {
    const canvas = document.createElement('canvas');
    const attrs: WebGLContextAttributes = { powerPreference: POWER_PREFERENCE };
    const gl2 = canvas.getContext('webgl2', attrs) as WebGL2RenderingContext | null;
    const gl = gl2 ?? (canvas.getContext('webgl', attrs) as WebGLRenderingContext | null);
    if (!gl) return (cached = none);
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    const vendor = String(ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return (cached = { renderer, vendor, webgl2: !!gl2, software: SOFTWARE.test(renderer), available: true });
  } catch {
    return (cached = none);
  }
}

/** Short human label, e.g. "NVIDIA GeForce RTX 4070". */
export function gpuLabel(g: GpuInfo): string {
  if (!g.available) return 'No WebGL available';
  // ANGLE strings: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x2786) Direct3D11 vs_5_0 ps_5_0, D3D11)"
  // or "ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)".
  const m = /^ANGLE \((.*)\)$/.exec(g.renderer.trim());
  if (!m) return g.renderer.trim();
  const parts = m[1].split(', ');
  return (parts[1] ?? parts[0])
    .replace(/^ANGLE \w+ Renderer:\s*/i, '')
    .replace(/\s*\(0x[0-9a-f]+\)/i, '')
    .replace(/\s+(Direct3D|OpenGL|Vulkan|Metal).*$/i, '')
    .trim();
}

/** Device-pixel-ratio cap for the 3D views: full sharpness on a GPU, 1× in software. */
export function pixelRatioCap(g: GpuInfo = detectGpu()): number {
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  return g.software ? 1 : Math.min(2, dpr);
}
