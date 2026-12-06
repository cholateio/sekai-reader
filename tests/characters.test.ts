import { expect, test } from 'vitest';
import { CHARS } from '../src/app/catalog';
import { inkFor, plateColor, resolveCharacter, SIDE_COLOR } from '../src/data/characters';
import { moodOf } from '../src/scenario/mood';

test('名或姓＋名解析成同一角色', () => {
  expect(resolveCharacter('一歌')?.id).toBe(1);
  expect(resolveCharacter('星乃一歌')?.id).toBe(1);
  expect(resolveCharacter('星乃一歌')).toBe(resolveCharacter('一歌'));
});
test('配角與旁白回傳 null', () => {
  expect(resolveCharacter('真堂')).toBeNull();
  expect(resolveCharacter('')).toBeNull();
});
test('配角代表色', () => expect(SIDE_COLOR).toBe('#7b8496'));
test('表情標籤', () => {
  expect(moodOf('face_smile_01')).toBe('微笑');
  expect(moodOf('face_surprise_01')).toBe('驚訝');
  expect(moodOf('')).toBeNull();
  expect(moodOf('face_normal_01')).toBeNull();
});
test('淺色底用深色字、深色底用白字', () => {
  expect(inkFor('#ffdd44')).toBe('#1b2130');
  expect(inkFor('#3366cc')).toBe('#ffffff');
});
test('名牌底色：26 個角色淡化後配深色字，對比都有 4.5:1', () => {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [n >> 16, n >> 8, n].map(v => { const c = (v & 255) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  expect(CHARS.length).toBe(26);
  for (const c of CHARS) {
    const plate = plateColor(c.color);
    expect(plate).toMatch(/^#[0-9a-f]{6}$/);
    expect((lum(plate) + 0.05) / (lum('#1b2130') + 0.05), c.given).toBeGreaterThanOrEqual(4.5);
  }
});
