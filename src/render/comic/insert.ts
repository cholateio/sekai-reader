import { t } from '../../app/lang';
import type { Line } from '../../scenario/types';
import { isThought, stripParen } from '../../scenario/text';
import { h } from '../dom';

/** What a read-out text is, from the script's speaker field alone (owner 2026-12-05: no guessing from the text). */
export type DocKind = 'comments' | 'message' | 'letter' | 'broadcast' | 'paper';

const BY_SPEAKER: Record<string, DocKind> = {
  留言: 'comments', 留言的回覆: 'comments', 社群網站: 'comments', 社群網站的留言: 'comments', 問卷調查留言: 'comments',
  聊天室: 'comments', 粉絲的聲音: 'comments', 粉絲們: 'comments',
  訊息: 'message', 郵件: 'message', 來自咲希: 'message',
  粉絲信: 'letter', 審查結果通知書: 'letter', 小卡片: 'letter',
  廣播: 'broadcast', 主播: 'broadcast', 主持人: 'broadcast', 節目主持人: 'broadcast', 校園新聞: 'broadcast',
  DVD的字幕: 'broadcast', 電視中的愛莉: 'broadcast',
  // Japanese scripts (spec 2026-12-26): plain counterparts of the labels above.
  コメント: 'comments', SNS: 'comments', チャット: 'comments', メッセージ: 'message', メール: 'message',
  ファンレター: 'letter', アナウンス: 'broadcast', アナウンサー: 'broadcast', 司会: 'broadcast', 司会者: 'broadcast', ラジオ: 'broadcast',
};

export const docKind = (x: Line): DocKind => (x.phone ? 'message' : BY_SPEAKER[x.who] ?? 'paper');

/** The 「…」 quotes a body is made of (nested quotes stay inside), or null when any text sits outside them. */
export function quotes(body: string): string[] | null {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '「') {
      if (depth++ === 0) start = i;
    } else if (c === '」') {
      if (depth === 0) return null;
      if (--depth === 0) out.push(body.slice(start + 1, i));
    } else if (depth === 0 && !/\s/.test(c)) {
      return null;
    }
  }
  return depth === 0 && out.length ? out : null;
}

/** A body that is exactly one quote (thought parens around it allowed) loses the marks; anything else, such as the
 *  reader's own aside, is kept as written. */
const unquoted = (s: string) => {
  const q = quotes(isThought(s) ? stripParen(s) : s);
  return q?.length === 1 ? q[0] : s;
};

function header(x: Line, kind: DocKind): string {
  if (kind === 'message') return x.phone ? t().messageOf(x.who) : x.who;
  if (kind === 'paper') return t().readBy(x.who);
  return x.who;
}

/** The line's text in its kind's layout; the element carries data-r, the parts inside do not. */
function body(x: Line, kind: DocKind): HTMLElement {
  const el = h('div', { class: 'itext', 'data-r': x.r });
  if (kind === 'comments' || kind === 'message') {
    for (const s of quotes(x.body) ?? [x.body]) el.append(h('p', { class: kind === 'comments' ? 'cm' : 'msg' }, s));
    return el;
  }
  const text = unquoted(x.body);
  if (kind === 'letter') {
    // A short last line under a longer letter is its signature.
    const lines = text.split('\n');
    const last = lines.at(-1)!.trim();
    if (lines.length > 1 && last.length <= 12 && !/[。！？…，、」』─—～~♪]$/.test(last)) {
      el.append(lines.slice(0, -1).join('\n'), h('span', { class: 'sig' }, last));
      return el;
    }
  }
  el.append(text);
  return el;
}

/** Consecutive lines of one kind and one header share a card; the header is said once per card. */
export function insertCards(L: Line[]): HTMLElement[] {
  const cards: HTMLElement[] = [];
  let key = '';
  for (const x of L) {
    const kind = docKind(x);
    const head = header(x, kind);
    if (`${kind}|${head}` !== key) {
      key = `${kind}|${head}`;
      cards.push(h('div', { class: `insert doc-${kind}` }, h('small', { class: 'doc-h' }, head)));
    }
    cards.at(-1)!.append(body(x, kind));
  }
  return cards;
}
