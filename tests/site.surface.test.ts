// What the site can publish: one HTML page, the hash routes the specs list, and the committed root files.
// A demo/test page or a stray file in static/ must be added to the specs (and here) first.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { startApp } from '../src/app/router';

const SKIP = new Set(['node_modules', 'dist', 'assets', '.git']);

function htmlFiles(dir = '.'): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return SKIP.has(d.name) ? [] : htmlFiles(p);
    return /\.html?$/i.test(d.name) ? [p] : [];
  });
}

afterEach(() => vi.unstubAllGlobals());

test('整個專案只有一個網頁 index.html（Vite 只以它為入口）', () => {
  expect(htmlFiles()).toEqual(['index.html']);
  expect(fs.readFileSync('vite.config.ts', 'utf8')).not.toMatch(/rollupOptions|input\s*:/);
});

test('網站根目錄的固定檔只有 spec 列的三個（favicon、apple-touch-icon、og.png）', () => {
  expect(fs.readdirSync('static').sort()).toEqual(['apple-touch-icon.png', 'favicon.svg', 'og.png']);
});

test('路由表只有 spec 列的五種：route() 讀路由字串的地方只有這幾處', () => {
  const src = fs.readFileSync('src/app/router.ts', 'utf8');
  const at = src.indexOf('async function route(');
  let body = src.slice(at, src.indexOf('\n}\n', at));
  // Every read of the route string (`r`, or `name` split from it) must be one of these; a new route of any form
  // (other quotes, .test(), switch, startsWith) needs another read and fails below until the spec lists it.
  const ALLOWED = [
    'route(r: string',
    "const [name, search = ''] = r.split('?', 2);",
    "if (name === 'library')",
    "if (r === 'main')",
    "if (r === 'fav')",
    String.raw`/^event-(\d+)$/.exec(r)`,
    String.raw`/^read-(\d+)-(\d+)$/.exec(r)`,
  ];
  for (const a of ALLOWED) {
    expect(body.split(a).length - 1, a).toBe(1);
    body = body.replace(a, '');
  }
  const stray = [...body.matchAll(/(?<![.\w$])(?:r|name)(?![\w$])(?!\s*:)/g)].map(m => body.slice(m.index, m.index + 30));
  expect(stray).toEqual([]);
});

test('路由實際行為：名單上的會開頁，其他一律「找不到這個頁面」', async () => {
  vi.stubGlobal('fetch', vi.fn(async (u: string) =>
    u === '/manifest.json' ? Response.json({ bg: [], sd: [], episodes: [] }) : new Response('', { status: 404 })));
  const go = async (hash: string) => {
    history.pushState(null, '', hash); dispatchEvent(new HashChangeEvent('hashchange'));
    await new Promise(r => setTimeout(r, 0));
    return document.title;
  };
  history.replaceState(null, '', '#library');
  await startApp(document.createElement('div'));
  const NOT_FOUND = '找不到這個頁面｜SEKAI 劇情閱讀器';
  for (const h of ['#library', '#library?unit=idol', '#main', '#fav', '#event-173', '#read-173-1']) expect(await go(h), h).not.toBe(NOT_FOUND);
  for (const h of ['#demo', '#test', '#styleguide', '#admin', '#event-x', '#read-173']) expect(await go(h), h).toBe(NOT_FOUND);
});
