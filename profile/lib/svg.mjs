// @ts-check
import crypto from 'node:crypto';

/**
 * Escape text safely for XML/SVG text nodes and attributes.
 * @param {string} value
 * @returns {string}
 */
export function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Format floating-point numbers cleanly for compact SVG output.
 * @param {number} n
 * @returns {string}
 */
export function fmt(n) {
  return Number(n.toFixed(2)).toString();
}

/**
 * Deterministic short Git-like hash from arbitrary text.
 * @param {string} text
 * @returns {string}
 */
export function shortHash(text) {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 7);
}

/**
 * Seeded deterministic PRNG (Mulberry32) for repeatable random contribution graphs.
 * @param {number} seed
 * @returns {() => number}
 */
export function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Wrap text into lines without exceeding maxChars per line.
 * @param {string} text
 * @param {number} maxChars
 * @param {number} maxLines
 * @returns {string[]}
 */
export function wrapText(text, maxChars, maxLines) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  /** @type {string[]} */
  const lines = [];
  let current = '';
  let idx = 0;

  while (idx < words.length) {
    const word = words[idx];
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars || !current) {
      current = candidate;
      idx += 1;
    } else {
      lines.push(current);
      current = '';
      if (lines.length === maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  // Append ellipsis only if words genuinely remain after filling all maxLines.
  if (idx < words.length && lines.length > 0) {
    const lastIdx = lines.length - 1;
    let last = lines[lastIdx];
    if (last.length > maxChars - 3) {
      last = last.slice(0, maxChars - 3).trimEnd();
    }
    lines[lastIdx] = `${last}...`;
  }

  return lines;
}

/**
 * Format YYYY-MM-DD into a compact readable date like "Mar 12, 2026".
 * @param {string | null} isoDate
 * @returns {string}
 */
export function formatShortDate(isoDate) {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (!y || !m || !d || m < 1 || m > 12) return isoDate;
  return `${months[m - 1]} ${d}, ${y}`;
}

/**
 * Format compact integer numbers (e.g. 1240 -> 1,240).
 * @param {number} n
 * @returns {string}
 */
export function formatCount(n) {
  return Number(n || 0).toLocaleString('en-US');
}

/**
 * Allocate 100 integer squares cleanly across items using Hamilton's largest-remainder method.
 * @param {Array<{ name: string, color: string, percent: number }>} languages
 * @param {number} maxNamed
 */
export function allocateHundredSquares(languages, maxNamed = 6) {
  if (!languages.length) {
    return [{ name: 'No data', color: '#267BFF', squares: 100, percent: 100 }];
  }

  const sorted = [...languages].sort((a, b) => b.percent - a.percent);
  const top = sorted.slice(0, maxNamed).map((l) => ({ ...l }));
  const rest = sorted.slice(maxNamed);
  if (rest.length > 0) {
    const restPercent = rest.reduce((sum, l) => sum + l.percent, 0);
    if (restPercent > 0.2) {
      top.push({ name: 'Other', color: '#64748B', percent: restPercent });
    }
  }

  const totalPct = top.reduce((sum, l) => sum + l.percent, 0) || 100;
  const exact = top.map((l) => {
    const exactSq = (l.percent / totalPct) * 100;
    const base = Math.floor(exactSq);
    return {
      ...l,
      squares: base,
      remainder: exactSq - base,
    };
  });

  let remaining = 100 - exact.reduce((sum, item) => sum + item.squares, 0);
  const byRemainder = [...exact].sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < remaining; i += 1) {
    byRemainder[i % byRemainder.length].squares += 1;
  }

  return exact
    .filter((item) => item.squares > 0)
    .map((item) => ({
      name: item.name,
      color: item.color,
      squares: item.squares,
      percent: item.squares,
    }));
}

/**
 * 5x7 pixel bitmap font for A-Z, 0-9, space, hyphen, dot, underscore.
 * @type {Record<string, string[]>}
 */
export const PIXEL_FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

/**
 * Render a reusable "Sample data" pill badge positioned in the top-right corner of data cards.
 * @param {number} cardWidth
 * @param {any} theme
 * @returns {string}
 */
export function renderSampleBadge(cardWidth, theme) {
  const w = 104;
  const h = 24;
  const x = cardWidth - w - 28;
  const y = 26;
  return (
    `<g aria-label="Sample data indicator">` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>` +
    `<circle cx="${x + 12}" cy="${y + 12}" r="3.5" fill="${theme.accent}"/>` +
    `<text x="${x + 22}" y="${y + 16}" font-size="11" font-weight="700" fill="${theme.secondary}">Sample data</text>` +
    `</g>`
  );
}

/**
 * Wrap SVG content with standard outer card frame, embedded subsetted JetBrains Mono, and reduced-motion rules.
 * @param {object} opts
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {any} opts.theme
 * @param {string} opts.fontCss
 * @param {string} opts.extraCss
 * @param {string} opts.defs
 * @param {string} opts.body
 * @param {string} opts.ariaLabel
 * @returns {string}
 */
export function wrapCardSvg({ width, height, theme, fontCss, extraCss, defs = '', body, ariaLabel }) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(ariaLabel)}">`,
    `<style>`,
    fontCss,
    `text{font-family:'JetBrains Mono',monospace;}`,
    extraCss,
    `@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation:none !important;transition:none !important;}}`,
    `</style>`,
    defs ? `<defs>${defs}</defs>` : '',
    `<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="18" fill="${theme.card}" stroke="${theme.border}" stroke-width="1.5"/>`,
    body,
    `</svg>`,
  ]
    .filter(Boolean)
    .join('\n');
}
