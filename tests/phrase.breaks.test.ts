// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { phraseStarts } from '../scripts/episode_json';
import { bubble } from '../src/render/comic/bubbles';
import type { Line } from '../src/scenario/types';

const line = (body: string, br?: number[]): Line =>
  ({ r: 7, who: '一歌', phone: false, group: false, body, face: '', motion: '', bg: null, flash: false, shake: false, br });
const parts = (el: HTMLElement) => [...el.querySelector('.bt')!.childNodes].map(n => (n.nodeType === 3 ? n.textContent : '|'));

test('文節切點落在字串內、遞增，不含開頭與自帶換行的行首', () => {
  const body = 'きょうはいいてんきですね。\nあしたもはれるといいな。';
  const br = phraseStarts(body);
  const rowStart = body.indexOf('\n') + 1;
  expect(br.length).toBeGreaterThan(1);
  expect(br).toEqual([...new Set(br)].sort((a, b) => a - b));
  expect(br.every(o => o > 0 && o < body.length && o !== rowStart && body[o] !== '\n' && body[o - 1] !== '\n')).toBe(true);
  expect(br.some(o => o > rowStart)).toBe(true);
  expect(phraseStarts('')).toEqual([]);
});

test('有切點的對白框只在切點放 wbr，文字不變', () => {
  const bb = bubble(line('あいうえおかきく', [3, 5]), 'l', 'round');
  expect(bb.querySelector('.bt')!.className).toBe('bt ph');
  expect(parts(bb)).toEqual(['あいう', '|', 'えお', '|', 'かきく']);
  expect(bb.textContent).toBe('あいうえおかきく');
});

test('去掉引號的文字，切點跟著位移', () => {
  expect(parts(bubble(line('「あいうえお」', [3]), 'c', 'shout', '', 'あいうえお'))).toEqual(['あい', '|', 'うえお']);
});

test('沒有切點或文字不是台詞的一部分時照原樣', () => {
  expect(bubble(line('今天也一起練習吧。'), 'l', 'round').querySelector('.bt')!.className).toBe('bt');
  const other = bubble(line('あいうえお', [2]), 'l', 'round', '', 'べつのもじ');
  expect(other.querySelector('.bt')!.className).toBe('bt');
  expect(other.querySelector('wbr')).toBeNull();
});
