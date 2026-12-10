import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { buildCsp } from './src/sources/csp.mts';

// The one outbound host list (shared with the Go backend).
const registryPath = fileURLToPath(new URL('../internal/sources/sources.json', import.meta.url));

/** Write the Content-Security-Policy and a no-referrer policy into the built index.html. */
function contentSecurityPolicy(): Plugin {
  return {
    name: 'sunnen-csp',
    apply: 'build',
    transformIndexHtml() {
      const reg = JSON.parse(readFileSync(registryPath, 'utf8')) as { coreHosts: string[]; corePaths?: Record<string, string>; sources: { hosts: string[]; planned?: boolean }[] };
      const hosts = [...reg.coreHosts, ...reg.sources.filter((s) => !s.planned).flatMap((s) => s.hosts)];
      return [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: buildCsp(hosts, reg.corePaths ?? {}) }, injectTo: 'head-prepend' },
        // No request the page makes carries a referrer.
        { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' },
      ];
    },
  };
}

export default defineConfig({
  plugins: [contentSecurityPolicy()],
  // MapLibre 6's worker is an ES module that imports a shared chunk.
  worker: { format: 'es' },
  // MapLibre (~1.2 MB) and three.js (~0.6 MB, loaded only for the 3D views) are
  // single libraries; a desktop app reads them from local disk, not the network.
  build: { chunkSizeWarningLimit: 1500 },
  // The source registry lives beside the Go code that embeds it.
  server: { fs: { allow: ['..'] } },
});
