import { describe, expect, it } from 'vitest';
import { gpuLabel, pixelRatioCap, type GpuInfo } from './gpu';

const g = (renderer: string, software = false): GpuInfo => ({ renderer, vendor: '', webgl2: true, software, available: true });

describe('gpuLabel', () => {
  it('extracts the GPU name from ANGLE strings', () => {
    expect(gpuLabel(g('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786) Direct3D11 vs_5_0 ps_5_0, D3D11)'))).toBe('NVIDIA GeForce RTX 4070');
    expect(gpuLabel(g('ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)'))).toContain('Apple M3 Pro');
  });
  it('passes plain renderer strings through', () => {
    expect(gpuLabel(g('Apple M2'))).toBe('Apple M2');
  });
  it('reports no WebGL', () => {
    expect(gpuLabel({ renderer: '', vendor: '', webgl2: false, software: true, available: false })).toBe('No WebGL available');
  });
  it('renders at 1x in software', () => {
    expect(pixelRatioCap(g('SwiftShader', true))).toBe(1);
  });
});
