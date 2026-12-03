import { expect, test } from 'vitest';
import { castOf, splitSpeaker } from '../src/render/comic/cast';
import type { Episode, Line } from '../src/scenario/types';

const line = (r: number, who: string, chibi?: string): Line =>
  ({ r, who, body: '……', face: '', motion: '', bg: '', phone: false, group: false, flash: false, shake: false, ...(chibi ? { chibi } : {}) }) as unknown as Line;
const ep = (lines: Line[]) => ({ lines }) as unknown as Episode;

const LINES = [
  line(1, '一歌', 'v2_sd_01ichika_school'),
  line(2, '真堂'),
  line(3, '咲希', 'v2_sd_02saki_school'),
  line(4, '一歌、咲希、真堂'),
  line(9, '一歌', 'v2_sd_01ichika_casual'),
  line(10, '一歌、一歌'),
  line(11, '？？？'),
  line(12, '穗波'),
];
const cast = castOf(ep(LINES));
const at = (r: number) => cast.speakers(LINES.find(l => l.r === r)!);

test('合併的說話者拆成個別名字', () => {
  expect(splitSpeaker('杏、心羽、冬彌、洸太郎')).toEqual(['杏', '心羽', '冬彌', '洸太郎']);
  expect(splitSpeaker('一歌')).toEqual(['一歌']);
});

test('主要角色有人物，用自己這句的服裝', () => {
  expect(at(1)).toEqual({ figures: [{ name: '一歌', chibi: 'v2_sd_01ichika_school' }], named: [] });
});

test('合併台詞：主要角色各自用這一話最近穿的服裝，配角改掛名牌', () => {
  expect(at(4)).toEqual({
    figures: [{ name: '一歌', chibi: 'v2_sd_01ichika_school' }, { name: '咲希', chibi: 'v2_sd_02saki_school' }],
    named: ['真堂'],
  });
});

test('同一角色出現兩次（兩個世界的同一人）：各用一套不同的服裝', () => {
  expect(at(10).figures).toEqual([{ name: '一歌', chibi: 'v2_sd_01ichika_casual' }, { name: '一歌', chibi: 'v2_sd_01ichika_school' }]);
});

test('配角、？？？沒有人物，照劇本寫法掛名牌；這一話沒穿過服裝的主要角色仍有人物', () => {
  expect(at(2)).toEqual({ figures: [], named: ['真堂'] });
  expect(at(11)).toEqual({ figures: [], named: ['？？？'] });
  expect(at(12)).toEqual({ figures: [{ name: '穗波' }], named: [] });
  expect(cast.speakers(line(13, ''))).toEqual({ figures: [], named: [] });
});

test('分鏡指定的群像名單：主要角色取最近的服裝，配角不畫', () => {
  expect(cast.member('咲希', 8)).toEqual({ name: '咲希', chibi: 'v2_sd_02saki_school' });
  expect(cast.member('一歌', 8)).toEqual({ name: '一歌', chibi: 'v2_sd_01ichika_casual' });
  expect(cast.member('真堂', 8)).toBeNull();
});
