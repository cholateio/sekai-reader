import { expect, test } from 'vitest';
import { docKind, insertCards, quotes } from '../src/render/comic/insert';
import type { Line } from '../src/scenario/types';

const line = (r: number, who: string, body: string, phone = false) => ({ r, who, body, phone, group: false, face: '', motion: '', bg: null, flash: false, shake: false }) as unknown as Line;
const card = (...L: Line[]) => {
  const root = document.createElement('div');
  root.append(...insertCards(L));
  return root;
};

test('文件種類只看說話者欄位與手機訊息標記', () => {
  expect(docKind(line(0, '留言', '「好耶」'))).toBe('comments');
  expect(docKind(line(0, '真冬', '「妳們都還在嗎？」', true))).toBe('message');
  expect(docKind(line(0, '粉絲信', '「恭喜！」'))).toBe('letter');
  expect(docKind(line(0, '主播', '「新聞快報」'))).toBe('broadcast');
  expect(docKind(line(0, '咲希', '「一定要回信哦」'))).toBe('paper');
});

test('引號切段：跨行引號算一段，引號外有文字就不切', () => {
  expect(quotes('「a」\n「b\nc」')).toEqual(['a', 'b\nc']);
  expect(quotes('「……『名』……」')).toEqual(['……『名』……']);
  expect(quotes('妳們看，「標題」。')).toBeNull();
  expect(quotes('「a」」')).toBeNull();
});

test('留言串一則一列，每句台詞仍只有一個 data-r', () => {
  const root = card(line(3, '留言', '「我從練習時就在看了喔！」\n「兩團互相扶持\n超熱血」'), line(4, '留言', '「好期待！」'));
  expect(root.querySelectorAll('.insert').length).toBe(1);
  expect(root.querySelector('.doc-h')!.textContent).toBe('留言');
  expect([...root.querySelectorAll('.cm')].map(e => e.textContent)).toEqual(['我從練習時就在看了喔！', '兩團互相扶持\n超熱血', '好期待！']);
  expect([...root.querySelectorAll('[data-r]')].map(e => e.getAttribute('data-r'))).toEqual(['3', '4']);
});

test('手機訊息標出寄件人，每段一個泡泡', () => {
  const root = card(line(1, '真冬', '「妳們都還在嗎？」\n「我想稍微放鬆一下。」', true));
  expect(root.querySelector('.doc-message .doc-h')!.textContent).toBe('真冬 的訊息');
  expect(root.querySelectorAll('.msg').length).toBe(2);
});

test('一般紙張：整句單一引號（含心聲括號）去掉外層，其餘照原文', () => {
  const root = card(line(5, '赫特', '「……『名為你的花朵』……」'), line(6, '杏', '（「閱讀以下段落」。）'), line(7, '一歌', '妳們看，「標題」。'),
    line(8, '司', '（「又或者說不定」）'), line(9, '瑞希', '（總、總之，先看看內容吧。）'));
  expect(root.querySelectorAll('.doc-paper').length).toBe(5);
  expect(root.querySelector('[data-r="5"]')!.textContent).toBe('……『名為你的花朵』……');
  expect(root.querySelector('[data-r="6"]')!.textContent).toBe('（「閱讀以下段落」。）');
  expect(root.querySelector('[data-r="7"]')!.textContent).toBe('妳們看，「標題」。');
  expect(root.querySelector('[data-r="8"]')!.textContent).toBe('又或者說不定');
  expect(root.querySelector('[data-r="9"]')!.textContent).toBe('（總、總之，先看看內容吧。）');   // the reader's own aside
  expect(root.querySelector('.doc-paper .doc-h')!.textContent).toBe('赫特 唸出的內容');
});

test('信件：較長內文下的短句末行是署名，靠右', () => {
  const root = card(line(8, '粉絲信', '「我非常期待活動的舉辦！\n齋藤彩香」'), line(9, '粉絲信', '「謝謝你們！\n下次見！」'),
    line(10, '粉絲信', '「我想要推廣給更多人知道，\n然後──」'));
  expect(root.querySelector('[data-r="8"] .sig')!.textContent).toBe('齋藤彩香');
  expect(root.querySelector('[data-r="9"] .sig')).toBeNull();   // ends with punctuation: not a signature
  expect(root.querySelector('[data-r="10"] .sig')).toBeNull();  // an unfinished sentence, not a name
});

test('換種類或換說話者就換一張卡', () => {
  const root = card(line(1, '留言', '「a」'), line(2, '留言的回覆', '「b」'), line(3, '留言的回覆', '「c」'), line(4, '主播', '「d」'));
  expect([...root.querySelectorAll('.insert')].map(c => c.className)).toEqual(['insert doc-comments', 'insert doc-comments', 'insert doc-broadcast']);
});
