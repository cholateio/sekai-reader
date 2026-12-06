// Cloudflare Pages `_headers` for the whole site (spec 2026-12-06-security-and-capacity). Written by the Vite
// build from the final index.html, so the CSP hashes always match its inline script and inline event handlers.
import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';

const sha256 = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

/**
 * Inline <script> bodies (no src) and inline on* handler values, as a browser parses them: an HTML parser, not
 * regexes, so quoting style, spacing and entities cannot hide one from the CSP hashes.
 */
export function inlineCode(html: string): { scripts: string[]; handlers: string[] } {
  const doc = new JSDOM(html).window.document;
  const scripts = [...doc.querySelectorAll('script:not([src])')].map(s => s.textContent ?? '');
  const handlers = [...doc.querySelectorAll('*')].flatMap(el => [...el.attributes].filter(a => /^on/i.test(a.name)).map(a => a.value));
  return { scripts, handlers };
}

export function securityHeaders(html: string): string {
  const { scripts, handlers } = inlineCode(html);
  // Cloudflare Web Analytics, enabled on the Pages project, injects this beacon at deploy. On pages.dev it reports
  // to https://cloudflareinsights.com/cdn-cgi/rum (measured 2026-12-06), not the site's own /cdn-cgi/rum.
  const script = ["'self'", 'https://static.cloudflareinsights.com', ...scripts.map(sha256), ...(handlers.length ? ["'unsafe-hashes'", ...handlers.map(sha256)] : [])];
  const csp = [
    "default-src 'self'",
    `script-src ${script.join(' ')}`,
    "style-src 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self' https://cloudflareinsights.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  return [
    '/*',
    `  Content-Security-Policy: ${csp}`,
    '  X-Frame-Options: DENY',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
    '  Cross-Origin-Opener-Policy: same-origin',
    '',
  ].join('\n');
}
