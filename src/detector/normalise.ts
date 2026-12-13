import type { AdfNode, ContentInput, NormDoc } from './types';
import { extractUrls } from './utils';

export const MAX_CHARS = 50_000;

// Zero-width, bidi controls, soft hyphen, BOM. U+200D (ZWJ) is excluded: emoji need it.
const INVISIBLE_RE = /[\u200B\u200C\u200E\u200F\u2060-\u2064\u202A-\u202E\u2066-\u2069\u00AD\u180E\uFEFF]/g;
const TAG_RUN_RE = /[\u{E0000}-\u{E007F}]+/gu;

const NAMED_COLORS: Record<string, string> = { white: '#ffffff', transparent: '#ffffff' };

/** True when a CSS colour is so light it is invisible on a white page. */
export function isHiddenColor(input: string | undefined): boolean {
  if (!input) return false;
  let c = input.trim().toLowerCase();
  c = NAMED_COLORS[c] ?? c;
  let r: number, g: number, b: number;
  let m = c.match(/^#([0-9a-f]{3})$/);
  if (m) {
    [r, g, b] = m[1].split('').map((x) => parseInt(x + x, 16));
  } else if ((m = c.match(/^#([0-9a-f]{6})/))) {
    r = parseInt(m[1].slice(0, 2), 16);
    g = parseInt(m[1].slice(2, 4), 16);
    b = parseInt(m[1].slice(4, 6), 16);
  } else if ((m = c.match(/^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/))) {
    r = +m[1];
    g = +m[2];
    b = +m[3];
  } else return false;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum >= 0.96;
}

export function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return named[e.toLowerCase()] ?? m;
  });
}

interface Acc {
  text: string;
  hidden: string[];
  urls: string[];
}

const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote', 'tableCell', 'tableHeader', 'panel', 'rule']);

function walk(node: AdfNode | undefined, acc: Acc): void {
  if (!node) return;
  switch (node.type) {
    case 'text': {
      const t = node.text ?? '';
      let hidden = false;
      for (const m of node.marks ?? []) {
        if (m.type === 'textColor' && isHiddenColor(m.attrs?.color)) hidden = true;
        if (m.type === 'link' && m.attrs?.href) acc.urls.push(String(m.attrs.href));
      }
      if (hidden) acc.hidden.push(t);
      acc.text += t;
      return;
    }
    case 'hardBreak':
      acc.text += '\n';
      return;
    case 'media':
    case 'mediaInline': {
      const a = node.attrs ?? {};
      if (a.url) acc.urls.push(String(a.url));
      if (a.alt) acc.text += ' ' + String(a.alt) + ' ';
      return;
    }
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard': {
      const u = node.attrs?.url;
      if (u) {
        acc.urls.push(String(u));
        acc.text += ' ' + String(u) + ' ';
      }
      return;
    }
    case 'mention':
    case 'emoji':
      acc.text += node.attrs?.text ?? node.attrs?.shortName ?? '';
      return;
  }
  for (const c of node.content ?? []) walk(c, acc);
  if (node.type && BLOCKS.has(node.type)) acc.text += '\n';
}

/** Plain-string content may carry wiki-markup or HTML colour hints. */
function scanPlainHidden(s: string, hidden: string[]): void {
  for (const m of s.matchAll(/\{color:([^}]+)\}([\s\S]{0,5000}?)\{color\}/gi)) {
    if (isHiddenColor(m[1])) hidden.push(m[2]);
  }
  for (const m of s.matchAll(/<span[^>]*style=["']([^"']*)["'][^>]*>([\s\S]{0,5000}?)<\/span>/gi)) {
    const style = m[1];
    const col = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i)?.[1];
    const fs = style.match(/font-size\s*:\s*(\d+(?:\.\d+)?)(px|pt)?/i);
    if (isHiddenColor(col) || (fs && parseFloat(fs[1]) <= 1) || /display\s*:\s*none/i.test(style)) hidden.push(m[2]);
  }
}

function printableRatio(s: string): number {
  if (!s.length) return 0;
  let ok = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127) || c > 160) ok++;
  }
  return ok / s.length;
}

export function decodeBlobs(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[A-Za-z0-9+/_-]{60,}={0,2}/g)) {
    try {
      const d = Buffer.from(m[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      if (d.length >= 8 && printableRatio(d) >= 0.9) out.push(d);
    } catch {
      /* ignore */
    }
  }
  for (const m of text.matchAll(/\b(?:[0-9a-fA-F]{2}){30,}\b/g)) {
    try {
      const d = Buffer.from(m[0], 'hex').toString('utf8');
      if (d.length >= 8 && printableRatio(d) >= 0.9) out.push(d);
    } catch {
      /* ignore */
    }
  }
  return out.slice(0, 20);
}

export function normalise(parts: ContentInput | ContentInput[]): NormDoc {
  const list = Array.isArray(parts) ? parts : [parts];
  const acc: Acc = { text: '', hidden: [], urls: [] };
  for (const p of list) {
    if (p == null) continue;
    if (typeof p === 'string') {
      scanPlainHidden(p, acc.hidden);
      acc.text += p + '\n';
    } else {
      walk(p, acc);
      acc.text += '\n';
    }
  }
  let raw = acc.text;
  let truncated = false;
  if (raw.length > MAX_CHARS) {
    raw = raw.slice(0, MAX_CHARS);
    truncated = true;
  }

  // Unicode tag characters smuggle ASCII invisibly; decode them as hidden text.
  raw = raw.replace(TAG_RUN_RE, (run) => {
    const ascii = Array.from(run)
      .map((ch) => {
        const c = ch.codePointAt(0)! - 0xe0000;
        return c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '';
      })
      .join('');
    if (ascii) acc.hidden.push(ascii);
    return '';
  });

  let invisibleCount = 0;
  let text = raw.normalize('NFKC');
  text = text.replace(INVISIBLE_RE, (m, off: number) => {
    if (m === '\uFEFF' && off === 0) return '';
    invisibleCount++;
    return '';
  });
  text = decodeEntities(text);

  const hiddenTexts = acc.hidden.map((h) => decodeEntities(h.normalize('NFKC').replace(INVISIBLE_RE, '')).trim()).filter(Boolean);
  const urls = Array.from(new Set([...acc.urls, ...extractUrls(text)]));
  return { text, hiddenTexts, invisibleCount, urls, decodedBlobs: decodeBlobs(text), truncated };
}
