// Rich text (card descriptions) is stored as a ProseMirror / Tiptap JSON document, never as HTML.
// `cleanDoc` rebuilds the document from an allow-list of nodes, marks and attributes, so nothing
// a client sends can turn into markup or a script URL in someone else's browser.
import { HttpError } from './util.js';

const MAX_BYTES = 60000; // fits a TEXT column
const MAX_DEPTH = 12;
const BLOCKS = new Set(['paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'codeBlock', 'horizontalRule', 'hardBreak']);
const MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'code']);

function safeHref(href) {
  if (typeof href !== 'string' || href.length > 2000) return null;
  const value = href.trim();
  return /^(https?:\/\/|mailto:)/i.test(value) ? value : null;
}

function cleanMarks(marks) {
  if (!Array.isArray(marks)) return undefined;
  const out = [];
  for (const m of marks) {
    if (!m || typeof m !== 'object') continue;
    if (MARKS.has(m.type)) out.push({ type: m.type });
    else if (m.type === 'link') {
      const href = safeHref(m.attrs && m.attrs.href);
      if (href) out.push({ type: 'link', attrs: { href, target: '_blank', rel: 'noopener noreferrer nofollow' } });
    }
  }
  return out.length ? out : undefined;
}

function cleanNode(node, depth) {
  if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return null;
  if (node.type === 'text') {
    if (typeof node.text !== 'string' || !node.text) return null;
    const marks = cleanMarks(node.marks);
    return marks ? { type: 'text', text: node.text, marks } : { type: 'text', text: node.text };
  }
  if (!BLOCKS.has(node.type)) return null;
  const out = { type: node.type };
  if (node.type === 'heading') {
    const level = Number(node.attrs && node.attrs.level);
    out.attrs = { level: [1, 2, 3].includes(level) ? level : 2 };
  }
  if (node.type === 'orderedList') {
    const start = Number(node.attrs && node.attrs.start);
    out.attrs = { start: Number.isInteger(start) && start > 0 && start < 100000 ? start : 1 };
  }
  if (Array.isArray(node.content)) {
    const content = node.content.map((child) => cleanNode(child, depth + 1)).filter(Boolean);
    if (content.length) out.content = content;
  }
  return out;
}

function hasText(node) {
  if (node.type === 'text' || node.type === 'horizontalRule') return true;
  return (node.content || []).some(hasText);
}

/**
 * Normalises a card description: a JSON document string (from the editor) is validated and
 * re-serialised; anything else is kept as plain text. Returns null when there is nothing in it.
 */
export function cleanDescription(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new HttpError(400, 'description must be text');
  const text = value.trim();
  if (!text) return null;
  let result = text;
  if (text.startsWith('{')) {
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* plain text that happens to start with a brace */ }
    if (parsed && parsed.type === 'doc') {
      const content = (Array.isArray(parsed.content) ? parsed.content : []).map((n) => cleanNode(n, 1)).filter(Boolean);
      const doc = { type: 'doc', content };
      if (!hasText(doc)) return null;
      result = JSON.stringify(doc);
    }
  }
  if (Buffer.byteLength(result) > MAX_BYTES) throw new HttpError(400, 'description is too long');
  return result;
}
