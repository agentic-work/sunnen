// Links that lead out of the app. The app window is a WebView with no address
// bar and no back button, and the desktop shell does not intercept
// navigation, so a plain <a href="https://..."> (the map attribution, for
// one) would replace the whole app with a website. Every such click is
// stopped here and handed to the system browser instead.

/** Opens a web address outside the app window. */
export type OpenExternal = (url: string) => void;

interface WailsRuntime { BrowserOpenURL?(url: string): void }

/** The Wails runtime's browser call in the desktop app, a new tab in a plain browser. */
export const openInSystemBrowser: OpenExternal = (url) => {
  const rt = (window as unknown as { runtime?: WailsRuntime }).runtime;
  if (typeof rt?.BrowserOpenURL === 'function') rt.BrowserOpenURL(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
};

/**
 * True when `u` is not a page of the app itself. Scheme and host are compared
 * rather than `origin`, which is the string "null" for custom schemes in some
 * engines and would make unrelated addresses look alike.
 */
export function isExternalUrl(u: URL, here: URL | Location): boolean {
  return u.protocol !== here.protocol || u.host !== here.host;
}

/**
 * Install the guard on `doc`. A click (or middle click) on any link that
 * leaves the app never navigates the window; http(s) links are passed to
 * `open`, every other scheme is dropped. Returns a function that removes it.
 */
export function guardExternalLinks(doc: Document, open: OpenExternal = openInSystemBrowser): () => void {
  const onClick = (e: Event) => {
    const a = (e.target as Element | null)?.closest?.('a[href], area[href]');
    if (!a) return;
    const here = doc.defaultView?.location ?? location;
    let u: URL;
    try {
      u = new URL(a.getAttribute('href') ?? '', doc.baseURI || here.href);
    } catch {
      e.preventDefault(); // not an address the app can vouch for
      return;
    }
    if (!isExternalUrl(u, here)) return;
    e.preventDefault();
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      try { open(u.href); } catch (err) { console.error('[links] could not open', u.origin, err); }
    }
  };
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('auxclick', onClick, true);
  return () => {
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('auxclick', onClick, true);
  };
}
