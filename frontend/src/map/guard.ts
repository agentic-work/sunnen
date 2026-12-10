// Guards for the map's own requests.
import { urlAllowed } from '../sources/registry';

/** Take every URL out of a message: tile URLs can carry the user's map key. */
export function scrubUrl(msg: string): string {
  return msg.replace(/https?:\/\/[^\s"')]+/g, (u) => {
    try { return new URL(u).host; } catch { return '(address removed)'; }
  });
}

/**
 * Second line of defence under the page's Content-Security-Policy: a map
 * resource on a host that is not on the allow-list is never requested.
 */
export function guardRequest(url: string, origin: string | null = typeof location !== 'undefined' ? location.origin : null): { url: string } {
  if (!/^https?:/i.test(url)) return { url }; // relative, blob: and data: resources
  try {
    if (origin && new URL(url).origin === origin) return { url };
  } catch { return { url: 'about:blank' }; }
  return { url: urlAllowed(url) ? url : 'about:blank' };
}
