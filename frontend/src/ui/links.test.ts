// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { guardExternalLinks, isExternalUrl } from './links';

/** Append `html`, click the element matching `sel`, report what happened. */
function click(html: string, sel = 'a', type = 'click') {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true });
  // Record what the guard decided, then stop the test DOM from really navigating.
  const seen = { defaultPrevented: false };
  host.addEventListener(type, (e) => { seen.defaultPrevented = e.defaultPrevented; e.preventDefault(); });
  host.querySelector(sel)!.dispatchEvent(ev);
  return seen;
}

afterEach(() => { document.body.innerHTML = ''; });

describe('external links', () => {
  it('opens an https link in the system browser and never navigates the window', () => {
    const open = vi.fn();
    const off = guardExternalLinks(document, open);
    // The map attribution: a plain anchor with no target, written by MapLibre.
    const ev = click('<div class="maplibregl-ctrl-attrib">Imagery: <a href="https://earthdata.nasa.gov/gibs"><b>NASA</b> EOSDIS GIBS</a></div>', 'b');
    expect(ev.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith('https://earthdata.nasa.gov/gibs');

    // target=_blank would open a bare popup window in the WebView: also taken over.
    const ev2 = click('<a href="https://maplibre.org/" target="_blank" rel="noopener">MapLibre</a>');
    expect(ev2.defaultPrevented).toBe(true);
    expect(open).toHaveBeenLastCalledWith('https://maplibre.org/');
    off();
  });

  it('a middle click is handled the same way', () => {
    const open = vi.fn();
    const off = guardExternalLinks(document, open);
    expect(click('<a href="https://www.openstreetmap.org/copyright">OSM</a>', 'a', 'auxclick').defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
    off();
  });

  it('blocks every other scheme without opening anything', () => {
    const open = vi.fn();
    const off = guardExternalLinks(document, open);
    for (const href of ['file:///C:/Windows/win.ini', 'javascript:alert(1)', 'data:text/html,<p>x</p>', 'ms-settings:privacy', 'ftp://example.com/x', 'http://[bad']) {
      expect(click(`<a href="${href}">x</a>`).defaultPrevented, href).toBe(true);
    }
    expect(open).not.toHaveBeenCalled();
    off();
  });

  it('leaves links inside the app alone', () => {
    const open = vi.fn();
    const off = guardExternalLinks(document, open);
    expect(click('<a href="#section">in page</a>').defaultPrevented).toBe(false);
    expect(click('<button type="button">not a link</button>', 'button').defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
    off();
  });

  it('stops guarding once removed', () => {
    const open = vi.fn();
    guardExternalLinks(document, open)();
    click('<a href="https://example.com/">x</a>');
    expect(open).not.toHaveBeenCalled();
  });

  it('uses the Wails runtime when there is one', () => {
    const BrowserOpenURL = vi.fn();
    const winOpen = vi.spyOn(window, 'open').mockReturnValue(null);
    (window as unknown as { runtime?: unknown }).runtime = { BrowserOpenURL };
    const off = guardExternalLinks(document);
    click('<a href="https://example.com/a?b=1">x</a>');
    expect(BrowserOpenURL).toHaveBeenCalledExactlyOnceWith('https://example.com/a?b=1');
    expect(winOpen).not.toHaveBeenCalled();

    // Plain browser (the dev build): a new tab, never this one.
    delete (window as unknown as { runtime?: unknown }).runtime;
    click('<a href="https://example.com/c">x</a>');
    expect(winOpen).toHaveBeenCalledExactlyOnceWith('https://example.com/c', '_blank', 'noopener,noreferrer');
    off();
    winOpen.mockRestore();
  });

  it('compares scheme and host, so an opaque origin is not mistaken for the app', () => {
    const app = new URL('wails://wails/index.html');
    expect(isExternalUrl(new URL('wails://wails/other.html'), app)).toBe(false);
    expect(isExternalUrl(new URL('https://wails/'), app)).toBe(true);
    expect(isExternalUrl(new URL('wails://elsewhere/'), app)).toBe(true);
    expect(isExternalUrl(new URL('mailto:someone@example.com'), app)).toBe(true);
    expect(isExternalUrl(new URL('http://wails.localhost/x'), new URL('http://wails.localhost/'))).toBe(false);
    expect(isExternalUrl(new URL('http://wails.localhost:8080/x'), new URL('http://wails.localhost/'))).toBe(true);
  });
});
