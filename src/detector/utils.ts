export function shannonEntropy(s: string): number {
  if (!s) return 0;
  const freq = new Map<string, number>();
  for (const ch of s) freq.set(ch, (freq.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of freq.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/** Keep at most `max` chars, collapsing whitespace. */
export function clip(s: string, max = 120): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : t.slice(0, max - 1) + '…';
}

/** Mask a secret-like string: first 4 chars then asterisks. */
export function maskSecret(s: string): string {
  const t = s.trim();
  return t.slice(0, 4) + '*'.repeat(Math.max(4, Math.min(12, t.length - 4)));
}

/** Defang links so nobody clicks them by accident: http -> hxxp, dots in hosts -> [.] */
export function defang(s: string): string {
  return s
    .replace(/\bhttp(s?):\/\//gi, 'hxxp$1://')
    .replace(/\b((?:[a-z0-9-]+\.)+)(com|net|org|io|dev|app|co|info|xyz|ai|cloud|example)\b/gi, (m) =>
      m.replace(/\./g, '[.]'),
    );
}

const URL_RE = /https?:\/\/[^\s<>"'`)\]]+/gi;
export function extractUrls(text: string): string[] {
  return Array.from(text.matchAll(URL_RE), (m) => m[0].replace(/[.,;:!?]+$/, ''));
}

export function safeUrl(u: string): URL | null {
  try {
    return new URL(u);
  } catch {
    return null;
  }
}

export function hostMatches(host: string, list: string[]): boolean {
  const h = host.toLowerCase();
  return list.some((x) => {
    const d = x.toLowerCase().replace(/^\*\./, '');
    return h === d || h.endsWith('.' + d);
  });
}

export const ATLASSIAN_HOSTS = ['atlassian.net', 'atlassian.com', 'jira.com'];
