// The page's Content-Security-Policy, generated from the host allow-list.
// vite.config.mts writes it into index.html at build time, so the packaged app
// (and nothing else) decides where the WebView may connect.

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const PATH = /^\/([A-Za-z0-9][A-Za-z0-9._-]*\/)+$/;

/**
 * The app's own origin. On Windows the desktop shell serves the page from
 * http://wails.localhost, which 'self' covers. On macOS and Linux it is served
 * from the wails:// scheme; WebKit does not reliably treat a custom scheme as
 * a tuple origin, so the scheme is named as well. Only the app's own asset
 * handler can answer on it.
 */
const APP = "'self' wails:";

/**
 * Build the policy for a list of plain host names. `paths` narrows a host to
 * one folder (for a shared host such as s3.amazonaws.com, where the host alone
 * would allow every bucket on it).
 */
export function buildCsp(hosts: readonly string[], paths: Readonly<Record<string, string>> = {}): string {
  for (const h of hosts) {
    if (!HOST.test(h)) throw new Error(`not a plain host name: ${JSON.stringify(h)}`);
  }
  for (const [h, p] of Object.entries(paths)) {
    if (!hosts.includes(h)) throw new Error(`path given for a host that is not listed: ${JSON.stringify(h)}`);
    if (!PATH.test(p)) throw new Error(`not a plain folder path: ${JSON.stringify(p)}`);
  }
  const remote = [...new Set(hosts)].sort().map((h) => `https://${h}${paths[h] ?? ''}`).join(' ');
  return [
    `default-src ${APP}`,
    // No inline or remote script, no eval. Wails serves its own runtime from the app origin.
    `script-src ${APP}`,
    // MapLibre and the UI set inline styles.
    `style-src ${APP} 'unsafe-inline'`,
    // Map tiles are fetched (connect-src) and decoded from blobs; some are plain images.
    `img-src ${APP} data: blob: ${remote}`,
    `connect-src ${APP} ${remote}`,
    `worker-src ${APP} blob:`,
    `child-src ${APP} blob:`,
    `font-src ${APP} data:`,
    "media-src 'none'",
    "manifest-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}
