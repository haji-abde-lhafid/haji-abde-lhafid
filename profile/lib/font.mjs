// @ts-check
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import subsetFont from 'subset-font';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.resolve(
  __dirname,
  '../../node_modules/@fontsource/jetbrains-mono/files'
);

const REGULAR_FONT_PATH = path.join(FONT_DIR, 'jetbrains-mono-latin-400-normal.woff2');
const BOLD_FONT_PATH = path.join(FONT_DIR, 'jetbrains-mono-latin-700-normal.woff2');

/** @type {Buffer | null} */
let regularBuffer = null;
/** @type {Buffer | null} */
let boldBuffer = null;

/** @type {Map<string, string>} */
const subsetCache = new Map();

/**
 * Deduplicate and sort characters for deterministic font subset caching.
 * @param {string} text
 * @returns {string}
 */
function normalizeChars(text) {
  const unique = new Set([...text, ' ']);
  return [...unique].sort().join('');
}

/**
 * Load source WOFF2 buffers once per process.
 */
async function ensureSourceFonts() {
  if (!regularBuffer) {
    regularBuffer = await fs.readFile(REGULAR_FONT_PATH);
  }
  if (!boldBuffer) {
    boldBuffer = await fs.readFile(BOLD_FONT_PATH);
  }
}

/**
 * Build base64 @font-face CSS rules for JetBrains Mono subsetted strictly to `text`.
 * @param {string} text
 * @returns {Promise<string>}
 */
export async function buildEmbeddedFontCss(text) {
  await ensureSourceFonts();
  const chars = normalizeChars(text);

  const regularKey = `400:${chars}`;
  const boldKey = `700:${chars}`;

  let regularB64 = subsetCache.get(regularKey);
  if (!regularB64) {
    const sub = await subsetFont(/** @type {Buffer} */ (regularBuffer), chars, {
      targetFormat: 'woff2',
    });
    regularB64 = sub.toString('base64');
    subsetCache.set(regularKey, regularB64);
  }

  let boldB64 = subsetCache.get(boldKey);
  if (!boldB64) {
    const sub = await subsetFont(/** @type {Buffer} */ (boldBuffer), chars, {
      targetFormat: 'woff2',
    });
    boldB64 = sub.toString('base64');
    subsetCache.set(boldKey, boldB64);
  }

  return [
    `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:400;src:url(data:font/woff2;base64,${regularB64}) format('woff2');}`,
    `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:700;src:url(data:font/woff2;base64,${boldB64}) format('woff2');}`,
  ].join('\n');
}

