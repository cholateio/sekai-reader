// Site security headers (spec 2026-12-06-security-and-capacity): the CSP must allow exactly the page's own inline
// code (by hash), never blanket inline or eval, and must forbid framing.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { expect, test } from 'vitest';
import { inlineCode, securityHeaders } from '../scripts/security_headers';

const html = fs.readFileSync('index.html', 'utf8');
const hash = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const csp = (h: string) => h.split('\n').find(l => l.includes('Content-Security-Policy:'))!;

test('index.html 的內嵌程式碼都列在 CSP 的雜湊裡', () => {
  const { scripts, handlers } = inlineCode(html);
  expect(scripts.length).toBe(1);
  expect(handlers).toEqual(["this.onload=null;this.rel='stylesheet'"]);
  const c = csp(securityHeaders(html));
  for (const s of [...scripts, ...handlers]) expect(c).toContain(hash(s));
});

test('CSP 不開放任意內嵌與 eval，禁止被嵌入，只允許本站、Google Fonts 與 Cloudflare 流量統計', () => {
  const h = securityHeaders(html);
  const c = csp(h);
  expect(c).not.toMatch(/'unsafe-inline'|'unsafe-eval'|\*/);
  expect(c).toContain("frame-ancestors 'none'");
  expect(c).toContain("object-src 'none'");
  expect(c).toContain("connect-src 'self' https://cloudflareinsights.com;");
  expect([...c.matchAll(/https:\/\/[^\s;]+/g)].map(m => m[0]).sort()).toEqual(['https://cloudflareinsights.com', 'https://fonts.googleapis.com', 'https://fonts.gstatic.com', 'https://static.cloudflareinsights.com']);
  expect(c).toMatch(/script-src 'self' https:\/\/static\.cloudflareinsights\.com '/);
  expect(h.startsWith('/*\n')).toBe(true);
  for (const k of ['X-Frame-Options: DENY', 'X-Content-Type-Options: nosniff', 'Permissions-Policy:', 'Cross-Origin-Opener-Policy: same-origin'])
    expect(h).toContain(k);
});

test('用 HTML 解析器找內嵌程式碼：單引號、無引號、等號旁空白、多個腳本、src 有空白都正確', () => {
  const doc = `<head><script>a()</script><script src = "/x.js"></script><script type="module">b()</script></head>
<body><img onerror='c("&gt;")' src=x><div onclick = d()></div><p title="onload=x">t</p></body>`;
  const { scripts, handlers } = inlineCode(doc);
  expect(scripts).toEqual(['a()', 'b()']);
  expect(handlers).toEqual(['c(">")', 'd()']);
});

test('改了內嵌腳本，雜湊跟著變（建置時由最終 index.html 算出）', () => {
  const changed = html.replace("dataset.theme = dark ? 'dark' : 'light';", "dataset.theme = dark ? 'dark' : 'light'; ");
  expect(changed).not.toBe(html);
  expect(csp(securityHeaders(changed))).not.toBe(csp(securityHeaders(html)));
});
