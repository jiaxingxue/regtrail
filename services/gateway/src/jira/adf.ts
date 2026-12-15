/** Minimal Atlassian Document Format helpers (build + flatten to plain text). */

export interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

export interface AdfDoc extends AdfNode {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

export const doc = (...content: AdfNode[]): AdfDoc => ({ type: 'doc', version: 1, content });
export const p = (...content: AdfNode[]): AdfNode => ({ type: 'paragraph', content });
export const text = (t: string, marks?: AdfNode['marks']): AdfNode =>
  marks ? { type: 'text', text: t, marks } : { type: 'text', text: t };
export const strong = (t: string): AdfNode => text(t, [{ type: 'strong' }]);
export const em = (t: string): AdfNode => text(t, [{ type: 'em' }]);
export const code = (t: string): AdfNode => text(t, [{ type: 'code' }]);
export const link = (t: string, href: string): AdfNode => text(t, [{ type: 'link', attrs: { href } }]);
export const mention = (accountId: string): AdfNode => ({ type: 'mention', attrs: { id: accountId } });
export const heading = (level: number, t: string): AdfNode => ({
  type: 'heading',
  attrs: { level },
  content: [text(t)],
});
export const bulletList = (items: AdfNode[][]): AdfNode => ({
  type: 'bulletList',
  content: items.map((c) => ({ type: 'listItem', content: [p(...c)] })),
});

const BLOCK = new Set(['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote', 'tableRow', 'rule', 'panel']);

/** Flattens ADF (or a plain string) to text. Mentions become their text/@id. */
export function adfToText(node: unknown): string {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  if (typeof node !== 'object') return '';
  const n = node as AdfNode;
  if (n.type === 'text') return n.text ?? '';
  if (n.type === 'hardBreak') return '\n';
  if (n.type === 'mention') return String(n.attrs?.text ?? '');
  const inner = (n.content ?? []).map(adfToText).join('');
  return BLOCK.has(n.type) ? inner + '\n' : inner;
}

export function isAdf(v: unknown): v is AdfNode {
  return (
    !!v && typeof v === 'object' && typeof (v as AdfNode).type === 'string' && Array.isArray((v as AdfNode).content)
  );
}
