// @ts-check
import sharp from 'sharp';
import { buildEmbeddedFontCss } from './font.mjs';
import { renderIcon } from './icons.mjs';
import {
  PIXEL_FONT_5X7,
  allocateHundredSquares,
  createRng,
  escapeXml,
  fmt,
  formatCount,
  formatShortDate,
  renderSampleBadge,
  shortHash,
  wrapCardSvg,
  wrapText,
} from './svg.mjs';

/**
 * Extract a 40x40 portrait shade matrix (values 0..6, where 0 is background empty square)
 * from the configured avatar image using border flood-fill background masking.
 * @param {string} avatarPath
 * @param {{ crop?: { left: number, top: number, size: number } | null, backgroundThreshold?: number }} avatarCfg
 * @returns {Promise<number[][]>}
 */
export async function extractPortraitGrid(avatarPath, avatarCfg) {
  const GRID = 40;
  const img = sharp(avatarPath);
  const meta = await img.metadata();
  const srcW = meta.width || 400;
  const srcH = meta.height || 400;

  let pipeline = sharp(avatarPath).rotate();
  if (avatarCfg?.crop) {
    const base = Math.min(srcW, srcH);
    const size = Math.max(40, Math.min(base, Math.round(base * avatarCfg.crop.size)));
    const left = Math.max(0, Math.min(srcW - size, Math.round(srcW * avatarCfg.crop.left)));
    const top = Math.max(0, Math.min(srcH - size, Math.round(srcH * avatarCfg.crop.top)));
    pipeline = pipeline.extract({ left, top, width: size, height: size });
  }

  const raw = await pipeline
    .grayscale()
    .normalise({ lower: 3, upper: 97 })
    .resize(GRID, GRID, { fit: 'cover', kernel: 'lanczos3' })
    .raw()
    .toBuffer();

  /** @type {number[]} */
  const lum = new Array(GRID * GRID);
  for (let i = 0; i < GRID * GRID; i += 1) {
    lum[i] = raw[i] / 255;
  }

  // Detect connected light background from top and side borders via BFS flood-fill
  // so light facial highlights inside the head stay intact.
  const threshold = Number(avatarCfg?.backgroundThreshold ?? 0.78);
  const bgMask = new Uint8Array(GRID * GRID);
  /** @type {number[]} */
  const queue = [];

  const enqueueIfBg = (x, y) => {
    const idx = y * GRID + x;
    if (bgMask[idx]) return;
    // Allow slightly softer threshold along outer border, stricter inward to keep cheekbones intact.
    const isOuter = x <= 1 || x >= GRID - 2 || y <= 1;
    const cutoff = isOuter ? threshold - 0.1 : threshold - 0.04;
    if (lum[idx] >= cutoff) {
      bgMask[idx] = 1;
      queue.push(idx);
    }
  };

  for (let x = 0; x < GRID; x += 1) {
    enqueueIfBg(x, 0);
  }
  for (let y = 0; y < Math.floor(GRID * 0.72); y += 1) {
    enqueueIfBg(0, y);
    enqueueIfBg(GRID - 1, y);
  }

  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++];
    const x = idx % GRID;
    const y = Math.floor(idx / GRID);
    const neighbors = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];
    for (const [nx, ny] of neighbors) {
      if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) continue;
      // Avoid flooding below chin/shoulders on the lower half if bright clothing appears.
      if (ny > Math.floor(GRID * 0.78) && nx > 6 && nx < GRID - 7) continue;
      const nIdx = ny * GRID + nx;
      if (bgMask[nIdx]) continue;
      if (lum[nIdx] >= threshold - 0.08) {
        bgMask[nIdx] = 1;
        queue.push(nIdx);
      }
    }
  }

  // Remove isolated background debris (e.g. distant trees/buildings) by keeping only the main portrait silhouette component.
  const visited = new Uint8Array(GRID * GRID);
  /** @type {number[]} */
  let largestComp = [];
  for (let start = 0; start < GRID * GRID; start += 1) {
    if (bgMask[start] || visited[start]) continue;
    /** @type {number[]} */
    const comp = [];
    const stack = [start];
    visited[start] = 1;
    while (stack.length > 0) {
      const cur = /** @type {number} */ (stack.pop());
      comp.push(cur);
      const cx = cur % GRID;
      const cy = Math.floor(cur / GRID);
      for (const [nx, ny] of [
        [cx - 1, cy],
        [cx + 1, cy],
        [cx, cy - 1],
        [cx, cy + 1],
      ]) {
        if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) continue;
        const nIdx = ny * GRID + nx;
        if (!bgMask[nIdx] && !visited[nIdx]) {
          visited[nIdx] = 1;
          stack.push(nIdx);
        }
      }
    }
    if (comp.length > largestComp.length) {
      largestComp = comp;
    }
  }
  const keepMask = new Uint8Array(GRID * GRID);
  for (const idx of largestComp) keepMask[idx] = 1;
  for (let i = 0; i < GRID * GRID; i += 1) {
    if (!keepMask[i]) bgMask[i] = 1;
  }

  // Stretch foreground luminance across shades 1..6 for crisp portrait contrast.
  let minFg = 1;
  let maxFg = 0;
  for (let i = 0; i < GRID * GRID; i += 1) {
    if (!bgMask[i]) {
      if (lum[i] < minFg) minFg = lum[i];
      if (lum[i] > maxFg) maxFg = lum[i];
    }
  }
  const span = Math.max(0.15, maxFg - minFg);

  /** @type {number[][]} */
  const matrix = [];
  for (let y = 0; y < GRID; y += 1) {
    const row = [];
    for (let x = 0; x < GRID; x += 1) {
      const idx = y * GRID + x;
      if (bgMask[idx]) {
        row.push(0);
      } else {
        const norm = Math.max(0, Math.min(1, (lum[idx] - minFg) / span));
        // Gentle gamma curve keeps facial midtones well-separated on both themes.
        const curved = Math.pow(norm, 0.9);
        const darkness = 1 - curved;
        const shade = Math.max(1, Math.min(6, 1 + Math.round(darkness * 5)));
        row.push(shade);
      }
    }
    matrix.push(row);
  }
  return matrix;
}

/**
 * Map a portrait shade (0..6) to light or dark palette color, inverting foreground shades for dark mode.
 * @param {number} shade
 * @param {any} theme
 * @param {'light' | 'dark'} mode
 * @returns {string}
 */
function portraitShadeColor(shade, theme, mode) {
  if (shade === 0) return theme.portrait[0];
  if (mode === 'light') {
    return theme.portrait[shade];
  }
  // Flip shades in dark mode so bright facial planes glow brightest while hair/shadows stay deeper.
  const flipped = 7 - shade;
  return theme.portrait[Math.max(1, Math.min(6, flipped))];
}

/**
 * 1. Header Card (1280x420): 40x40 square portrait + 5x7 pixel-font animated name + role & location.
 */
export async function renderHeaderCard(config, portraitGrid, mode) {
  const width = 1280;
  const height = 420;
  const theme = config.palette[mode];
  const shortName = String(config.headerName || 'DEV').toUpperCase().slice(0, 8);
  const role = config.role;
  const metaLine = `${config.location}  ·  @${config.username}`;

  const fontCss = await buildEmbeddedFontCss(`${role}${metaLine}`);

  // Left: 40x40 portrait grid
  const pStartX = 42;
  const pStartY = 41;
  const pSize = 7;
  const pPitch = 8.5;
  /** @type {string[]} */
  const portraitRects = [];
  for (let r = 0; r < 40; r += 1) {
    for (let c = 0; c < 40; c += 1) {
      const shade = portraitGrid[r][c];
      const fill = portraitShadeColor(shade, theme, mode);
      const x = fmt(pStartX + c * pPitch);
      const y = fmt(pStartY + r * pPitch);
      if (shade === 0) {
        portraitRects.push(
          `<rect x="${x}" y="${y}" width="${pSize}" height="${pSize}" rx="1.8" fill="${fill}"/>`
        );
      } else {
        const delay = fmt(((r + c) / 78) * 1.65);
        portraitRects.push(
          `<rect class="p-sq" x="${x}" y="${y}" width="${pSize}" height="${pSize}" rx="1.8" fill="${fill}" style="animation-delay:${delay}s"/>`
        );
      }
    }
  }

  // Right: 5x7 pixel-font contribution grid
  const letters = [...shortName].map((ch) => PIXEL_FONT_5X7[ch] || PIXEL_FONT_5X7[' ']);
  const textCols = letters.length * 5 + Math.max(0, letters.length - 1);
  const gridCols = Math.max(35, textCols + 6);
  const gridRows = 11;
  const gridBoxW = 804;
  const gridPitch = Math.min(23, Math.floor((gridBoxW + 5) / gridCols));
  const sqGap = gridPitch >= 20 ? 5 : 3;
  const sqSize = gridPitch - sqGap;
  const actualGridW = gridCols * gridPitch - sqGap;
  const actualGridH = gridRows * gridPitch - sqGap;
  const gStartX = 432 + Math.floor((gridBoxW - actualGridW) / 2);
  const gStartY = 44 + Math.floor((248 - actualGridH) / 2);
  const colOffset = Math.floor((gridCols - textCols) / 2);
  const rowOffset = Math.floor((gridRows - 7) / 2);

  /** @type {Set<string>} */
  const namePixels = new Set();
  letters.forEach((glyph, li) => {
    const baseC = colOffset + li * 6;
    for (let r = 0; r < 7; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        if (glyph[r][c] === '1') {
          namePixels.add(`${baseC + c},${rowOffset + r}`);
        }
      }
    }
  });

  const rng = createRng(918273);
  /** @type {string[]} */
  const baseGridRects = [];
  /** @type {string[]} */
  const randomOverlayRects = [];
  /** @type {string[]} */
  const nameOverlayRects = [];
  /** @type {string[]} */
  const clipRects = [];

  for (let r = 0; r < gridRows; r += 1) {
    for (let c = 0; c < gridCols; c += 1) {
      const x = fmt(gStartX + c * gridPitch);
      const y = fmt(gStartY + r * gridPitch);
      const key = `${c},${r}`;
      const isName = namePixels.has(key);

      // Base empty cell always visible underneath
      baseGridRects.push(
        `<rect x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="4" fill="${theme.squares[0]}"/>`
      );

      // Initial random contribution graph cell (fades down as the name builds)
      const roll = rng();
      if (roll > 0.44) {
        const randLvl = roll > 0.88 ? 3 : roll > 0.7 ? 2 : 1;
        const rDelay = fmt((c / gridCols) * 0.35);
        randomOverlayRects.push(
          `<rect class="rand-sq" x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="4" fill="${theme.squares[randLvl]}" style="animation-delay:${rDelay}s"/>`
        );
      }

      if (isName) {
        const nDelay = fmt(((c - colOffset) / Math.max(1, textCols)) * 1.1);
        const litFill = mode === 'dark' ? theme.squares[4] : theme.squares[3];
        nameOverlayRects.push(
          `<rect class="name-sq" x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="4" fill="${litFill}" style="animation-delay:${nDelay}s"/>`
        );
        clipRects.push(
          `<rect x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="4"/>`
        );
      }
    }
  }

  const sweepColor = mode === 'dark' ? '#FFFFFF' : '#E0F0FF';
  const defs = [
    `<clipPath id="name-clip">${clipRects.join('')}</clipPath>`,
    `<linearGradient id="sweep-grad" x1="0%" y1="0%" x2="100%" y2="0%">`,
    `<stop offset="0%" stop-color="${sweepColor}" stop-opacity="0"/>`,
    `<stop offset="50%" stop-color="${sweepColor}" stop-opacity="${mode === 'dark' ? '0.68' : '0.55'}"/>`,
    `<stop offset="100%" stop-color="${sweepColor}" stop-opacity="0"/>`,
    `</linearGradient>`,
  ].join('');

  const extraCss = `
.p-sq{transform-box:fill-box;transform-origin:center;animation:pPop 12s cubic-bezier(.22,1,.36,1) infinite both;}
.rand-sq{opacity:0;animation:randFade 12s ease-in-out infinite both;}
.name-sq{transform-box:fill-box;transform-origin:center;animation:nameReveal 12s cubic-bezier(.22,1,.36,1) infinite both;}
.sweep-bar{opacity:0;animation:sweepAcross 12s ease-in-out infinite;}
.meta-fade{animation:metaIn 12s ease-out infinite both;}
@keyframes pPop{
  0%{opacity:0;transform:scale(.35);}
  5%{opacity:1;transform:scale(1.06);}
  8%,80%{opacity:1;transform:scale(1);}
  88%,100%{opacity:0;transform:scale(.35);}
}
@keyframes randFade{
  0%,11%{opacity:.9;}
  18%,82%{opacity:0;}
  89%,100%{opacity:.9;}
}
@keyframes nameReveal{
  0%,12%{opacity:0;transform:scale(.45);}
  17%{opacity:1;transform:scale(1.08);}
  21%,81%{opacity:1;transform:scale(1);}
  88%,100%{opacity:0;transform:scale(.45);}
}
@keyframes sweepAcross{
  0%,27%{opacity:0;transform:translateX(-220px);}
  30%{opacity:1;}
  41%{opacity:1;transform:translateX(940px);}
  43%,57%{opacity:0;transform:translateX(-220px);}
  60%{opacity:1;}
  71%{opacity:1;transform:translateX(940px);}
  73%,100%{opacity:0;transform:translateX(940px);}
}
@keyframes metaIn{
  0%,14%{opacity:0;transform:translateY(8px);}
  22%,82%{opacity:1;transform:translateY(0);}
  90%,100%{opacity:0;transform:translateY(4px);}
}
`;

  const body = [
    // Subtle frame around portrait
    `<rect x="${pStartX - 10}" y="${pStartY - 10}" width="358.5" height="358.5" rx="14" fill="none" stroke="${theme.border}" stroke-width="1"/>`,
    `<g aria-label="Portrait mosaic">${portraitRects.join('')}</g>`,
    `<g aria-label="Contribution graph name">${baseGridRects.join('')}${randomOverlayRects.join('')}${nameOverlayRects.join('')}</g>`,
    `<g clip-path="url(#name-clip)"><rect class="sweep-bar" x="${gStartX}" y="${gStartY}" width="180" height="${actualGridH}" fill="url(#sweep-grad)" transform="skewX(-18)"/></g>`,
    `<g class="meta-fade">`,
    `<text x="432" y="336" font-size="19.5" font-weight="700" fill="${theme.text}">${escapeXml(role)}</text>`,
    renderIcon('pin', 432, 355, 18, theme.accent),
    `<text x="458" y="370" font-size="15.5" font-weight="400" fill="${theme.secondary}">${escapeXml(metaLine)}</text>`,
    `</g>`,
  ].join('\n');

  return wrapCardSvg({
    width,
    height,
    theme,
    fontCss,
    extraCss,
    defs,
    body,
    ariaLabel: `${config.fullName} — ${role} (${config.location})`,
  });
}

/**
 * 2. About Card (1280x332): git log --graph panel with hashes, (HEAD -> main), and drawing branch line.
 */
export async function renderAboutCard(config, mode) {
  const width = 1280;
  const height = 332;
  const theme = config.palette[mode];
  const entries = config.about.slice(0, 4).map((entry) => ({
    ...entry,
    hash: shortHash(`${entry.message}|${entry.date}`),
  }));

  const headerCmd = '$ git log --graph --oneline -n 4';
  const allText = [
    headerCmd,
    ...entries.flatMap((e) => [e.hash, e.ref ? `(${e.ref})` : '', e.message, e.date]),
  ].join('');
  const fontCss = await buildEmbeddedFontCss(allText);

  const branchX = 68;
  const startY = 114;
  const rowStep = 56;
  const lineLen = (entries.length - 1) * rowStep;

  /** @type {string[]} */
  const rowMarkup = [];
  entries.forEach((entry, idx) => {
    const y = startY + idx * rowStep;
    const delay = fmt(0.25 + idx * 0.38);
    const isHead = Boolean(entry.ref);
    const refText = entry.ref ? `(${entry.ref})` : '';
    const refBadgeW = refText ? Math.round(refText.length * 8.2 + 18) : 0;
    const msgX = isHead ? 186 + refBadgeW + 14 : 186;

    rowMarkup.push(
      `<g class="commit-row" style="animation-delay:${delay}s">` +
        (isHead
          ? `<rect x="${branchX - 10}" y="${y - 10}" width="20" height="20" rx="5" fill="${theme.squares[1]}" opacity="0.55"/>`
          : '') +
        `<rect x="${branchX - 6}" y="${y - 6}" width="12" height="12" rx="3" fill="${isHead ? theme.squares[4] : theme.squares[3]}" stroke="${theme.card}" stroke-width="2"/>` +
        `<text x="102" y="${y + 5}" font-size="15.5" font-weight="700" fill="${theme.accent}">${escapeXml(entry.hash)}</text>` +
        (isHead
          ? `<rect x="184" y="${y - 13}" width="${refBadgeW}" height="24" rx="6" fill="${theme.squares[0]}" stroke="${theme.accent}" stroke-width="1"/>` +
            `<text x="193" y="${y + 3}" font-size="13" font-weight="700" fill="${theme.accent}">${escapeXml(refText)}</text>`
          : '') +
        `<text x="${msgX}" y="${y + 5}" font-size="16" font-weight="400" fill="${theme.text}">${escapeXml(entry.message)}</text>` +
        `<text x="1236" y="${y + 5}" text-anchor="end" font-size="14" font-weight="400" fill="${theme.secondary}">${escapeXml(entry.date)}</text>` +
        `</g>`
    );
  });

  const extraCss = `
.branch-line{stroke-dasharray:${lineLen};stroke-dashoffset:0;animation:drawBranch 12s cubic-bezier(.22,1,.36,1) infinite;}
.commit-row{animation:rowIn 12s cubic-bezier(.22,1,.36,1) infinite both;}
@keyframes drawBranch{
  0%,3%{stroke-dashoffset:${lineLen};opacity:.3;}
  20%,83%{stroke-dashoffset:0;opacity:1;}
  91%,100%{stroke-dashoffset:${lineLen};opacity:.2;}
}
@keyframes rowIn{
  0%{opacity:0;transform:translateX(-12px);}
  6%,80%{opacity:1;transform:translateX(0);}
  88%,100%{opacity:0;transform:translateX(-8px);}
}
`;

  const dots = [1, 2, 3, 4]
    .map(
      (lvl, i) =>
        `<rect x="${1164 + i * 19}" y="34" width="12" height="12" rx="3" fill="${theme.squares[lvl]}"/>`
    )
    .join('');

  const body = [
    `<text x="42" y="46" font-size="15" font-weight="700" fill="${theme.secondary}">${escapeXml(headerCmd)}</text>`,
    dots,
    `<line x1="42" y1="68" x2="1238" y2="68" stroke="${theme.border}" stroke-width="1"/>`,
    `<line x1="${branchX}" y1="${startY}" x2="${branchX}" y2="${startY + lineLen}" stroke="${theme.squares[0]}" stroke-width="3" stroke-linecap="round"/>`,
    `<line class="branch-line" x1="${branchX}" y1="${startY}" x2="${branchX}" y2="${startY + lineLen}" stroke="${theme.accent}" stroke-width="3" stroke-linecap="round"/>`,
    rowMarkup.join('\n'),
  ].join('\n');

  return wrapCardSvg({
    width,
    height,
    theme,
    fontCss,
    extraCss,
    defs: '',
    body,
    ariaLabel: `About ${config.fullName} — git log`,
  });
}

/**
 * 3. Stack Card (1280x336): 8 square tiles per row (2x8 = 16 tools), flipping in one by one.
 */
export async function renderStackCard(config, mode) {
  const width = 1280;
  const cols = 8;
  const tools = config.stack.slice(0, 16);
  const rows = Math.ceil(tools.length / cols);
  const tileW = 136;
  const tileH = 104;
  const gap = 16;
  const startX = 40;
  const startY = 82;
  const height = startY + rows * tileH + (rows - 1) * gap + 30;

  const theme = config.palette[mode];
  const title = 'TECH STACK';
  const subtitle = `${tools.length} tools · ${rows}×${cols} grid`;
  const allText = [title, subtitle, ...tools.map((t) => t.name)].join('');
  const fontCss = await buildEmbeddedFontCss(allText);

  const iconColor = mode === 'dark' ? theme.squares[4] : theme.squares[3];

  /** @type {string[]} */
  const tiles = [];
  tools.forEach((tool, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    const x = startX + c * (tileW + gap);
    const y = startY + r * (tileH + gap);
    const delay = fmt(idx * 0.085);

    tiles.push(
      `<g class="tile" style="animation-delay:${delay}s">` +
        `<rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="12" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1.2"/>` +
        `<rect x="${x + tileW - 18}" y="${y + 10}" width="8" height="8" rx="2" fill="${theme.squares[(idx % 3) + 2]}"/>` +
        renderIcon(tool.icon, x + Math.floor((tileW - 34) / 2), y + 20, 34, iconColor) +
        `<text x="${x + tileW / 2}" y="${y + 82}" text-anchor="middle" font-size="13" font-weight="700" fill="${theme.text}">${escapeXml(tool.name)}</text>` +
        `</g>`
    );
  });

  const extraCss = `
.tile{transform-box:fill-box;transform-origin:center;animation:tileFlip 12s cubic-bezier(.22,1,.36,1) infinite both;}
@keyframes tileFlip{
  0%{opacity:0;transform:scaleY(.08);}
  5%{opacity:1;transform:scaleY(1.05);}
  8%,79%{opacity:1;transform:scaleY(1);}
  87%,100%{opacity:0;transform:scaleY(.08);}
}
`;

  const body = [
    `<rect x="40" y="34" width="12" height="12" rx="3" fill="${theme.accent}"/>`,
    `<text x="62" y="45" font-size="15" font-weight="700" letter-spacing="1.4" fill="${theme.text}">${escapeXml(title)}</text>`,
    `<text x="1240" y="45" text-anchor="end" font-size="13.5" font-weight="400" fill="${theme.secondary}">${escapeXml(subtitle)}</text>`,
    tiles.join('\n'),
  ].join('\n');

  return wrapCardSvg({
    width,
    height,
    theme,
    fontCss,
    extraCss,
    defs: '',
    body,
    ariaLabel: `Tech stack: ${tools.map((t) => t.name).join(', ')}`,
  });
}

/**
 * 4. Stats Card (630x380, half width): commits, PRs, issues, stars, repos as log-scaled dropping block towers.
 */
export async function renderStatsCard(config, data, mode) {
  const width = 630;
  const height = 380;
  const theme = config.palette[mode];

  const items = [
    { label: 'Commits', value: data.stats.commits },
    { label: 'PRs', value: data.stats.prs },
    { label: 'Issues', value: data.stats.issues },
    { label: 'Stars', value: data.stats.stars },
    { label: 'Repos', value: data.stats.repos },
  ];

  const title = 'GITHUB STATS';
  const allText = [
    title,
    data.isSample ? 'Sample data' : '',
    ...items.flatMap((i) => [i.label, formatCount(i.value)]),
  ].join('');
  const fontCss = await buildEmbeddedFontCss(allText);

  const maxBlocks = 11;
  const maxVal = Math.max(100, ...items.map((i) => i.value));
  const blockW = 54;
  const blockH = 14;
  const blockPitch = 18;
  const baseY = 310;
  const firstCenterX = 86;
  const colStep = 114.5;

  /** @type {string[]} */
  const towers = [];
  items.forEach((item, col) => {
    const cx = firstCenterX + col * colStep;
    const x = fmt(cx - blockW / 2);
    const blocks =
      item.value <= 0
        ? 0
        : Math.min(
            maxBlocks,
            Math.max(1, Math.round((Math.log10(item.value + 1) / Math.log10(maxVal + 1)) * maxBlocks))
          );

    // Subtle background column slots so tower scale reads clearly
    for (let slot = 0; slot < maxBlocks; slot += 1) {
      const sy = baseY - (slot + 1) * blockPitch;
      towers.push(
        `<rect x="${x}" y="${sy}" width="${blockW}" height="${blockH}" rx="3.5" fill="${theme.squares[0]}" opacity="0.55"/>`
      );
    }

    for (let b = 0; b < blocks; b += 1) {
      const by = baseY - (b + 1) * blockPitch;
      const ratio = blocks === 1 ? 1 : b / (blocks - 1);
      const shadeIdx = ratio < 0.25 ? 1 : ratio < 0.55 ? 2 : ratio < 0.82 ? 3 : 4;
      const delay = fmt(col * 0.14 + b * 0.075);
      towers.push(
        `<rect class="drop-blk" x="${x}" y="${by}" width="${blockW}" height="${blockH}" rx="3.5" fill="${theme.squares[shadeIdx]}" style="animation-delay:${delay}s"/>`
      );
    }

    const labelTopY = baseY - Math.max(1, blocks) * blockPitch - 10;
    const numDelay = fmt(col * 0.14 + blocks * 0.075 + 0.08);
    towers.push(
      `<text class="num-pop" x="${fmt(cx)}" y="${labelTopY}" text-anchor="middle" font-size="15.5" font-weight="700" fill="${theme.text}" style="animation-delay:${numDelay}s">${escapeXml(formatCount(item.value))}</text>`,
      `<text x="${fmt(cx)}" y="344" text-anchor="middle" font-size="13" font-weight="700" fill="${theme.secondary}">${escapeXml(item.label)}</text>`
    );
  });

  const extraCss = `
.drop-blk{animation:blockDrop 12s cubic-bezier(.22,1,.36,1) infinite both;}
.num-pop{animation:numPop 12s ease-out infinite both;}
@keyframes blockDrop{
  0%{opacity:0;transform:translateY(-26px);}
  5%{opacity:1;transform:translateY(2px);}
  8%,80%{opacity:1;transform:translateY(0);}
  88%,100%{opacity:0;transform:translateY(-14px);}
}
@keyframes numPop{
  0%{opacity:0;transform:translateY(6px);}
  6%,80%{opacity:1;transform:translateY(0);}
  88%,100%{opacity:0;transform:translateY(4px);}
}
`;

  const body = [
    `<rect x="30" y="32" width="12" height="12" rx="3" fill="${theme.accent}"/>`,
    `<text x="52" y="43" font-size="15" font-weight="700" letter-spacing="1.4" fill="${theme.text}">${escapeXml(title)}</text>`,
    data.isSample ? renderSampleBadge(width, theme) : '',
    `<line x1="30" y1="322" x2="${width - 30}" y2="322" stroke="${theme.border}" stroke-width="1"/>`,
    towers.join('\n'),
  ].join('\n');

  return wrapCardSvg({
    width,
    height,
    theme,
    fontCss,
    extraCss,
    defs: '',
    body,
    ariaLabel: `GitHub Stats: ${items.map((i) => `${i.label} ${i.value}`).join(', ')}`,
  });
}

/**
 * 5. Languages Card (630x380, half width): 10x10 percentage grid (1 square = 1%) + legend.
 */
export async function renderLanguagesCard(config, data, mode) {
  const width = 630;
  const height = 380;
  const theme = config.palette[mode];
  const segments = allocateHundredSquares(data.languages, 6);

  const title = 'LANGUAGES';
  const footNote = '1 square = 1%';
  const allText = [
    title,
    footNote,
    data.isSample ? 'Sample data' : '',
    ...segments.flatMap((s) => [s.name, `${s.percent}%`]),
  ].join('');
  const fontCss = await buildEmbeddedFontCss(allText);

  // Build 100-cell color array
  /** @type {string[]} */
  const cells = [];
  for (const seg of segments) {
    for (let i = 0; i < seg.squares; i += 1) {
      cells.push(seg.color);
    }
  }

  const gStartX = 34;
  const gStartY = 86;
  const sqSize = 21;
  const sqPitch = 25;

  /** @type {string[]} */
  const gridSvg = [];
  for (let i = 0; i < 100; i += 1) {
    const c = i % 10;
    const r = Math.floor(i / 10);
    const x = gStartX + c * sqPitch;
    const y = gStartY + r * sqPitch;
    const delay = fmt(i * 0.017);
    const fill = cells[i] || theme.accent;

    gridSvg.push(
      `<rect x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="4" fill="${theme.squares[0]}"/>`,
      `<rect class="lang-sq" x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="4" fill="${fill}" style="animation-delay:${delay}s"/>`
    );
  }

  /** @type {string[]} */
  const legendSvg = [];
  const legendStartX = 312;
  const legendStartY = 102;
  const legendStep = 38;
  segments.forEach((seg, idx) => {
    const y = legendStartY + idx * legendStep;
    const delay = fmt(0.25 + idx * 0.14);
    legendSvg.push(
      `<g class="leg-row" style="animation-delay:${delay}s">` +
        `<rect x="${legendStartX}" y="${y - 12}" width="14" height="14" rx="3.5" fill="${seg.color}"/>` +
        `<text x="${legendStartX + 24}" y="${y}" font-size="14.5" font-weight="700" fill="${theme.text}">${escapeXml(seg.name)}</text>` +
        `<text x="${width - 34}" y="${y}" text-anchor="end" font-size="14.5" font-weight="700" fill="${theme.secondary}">${seg.percent}%</text>` +
        `</g>`
    );
  });

  const extraCss = `
.lang-sq{transform-box:fill-box;transform-origin:center;animation:langPop 12s cubic-bezier(.22,1,.36,1) infinite both;}
.leg-row{animation:legIn 12s ease-out infinite both;}
@keyframes langPop{
  0%{opacity:0;transform:scale(.3);}
  4%{opacity:1;transform:scale(1.08);}
  7%,80%{opacity:1;transform:scale(1);}
  88%,100%{opacity:0;transform:scale(.3);}
}
@keyframes legIn{
  0%{opacity:0;transform:translateX(8px);}
  6%,80%{opacity:1;transform:translateX(0);}
  88%,100%{opacity:0;transform:translateX(6px);}
}
`;

  const body = [
    `<rect x="30" y="32" width="12" height="12" rx="3" fill="${theme.accent}"/>`,
    `<text x="52" y="43" font-size="15" font-weight="700" letter-spacing="1.4" fill="${theme.text}">${escapeXml(title)}</text>`,
    data.isSample ? renderSampleBadge(width, theme) : '',
    gridSvg.join('\n'),
    legendSvg.join('\n'),
    `<text x="34" y="354" font-size="12" font-weight="400" fill="${theme.secondary}">${escapeXml(footNote)}</text>`,
  ].join('\n');

  return wrapCardSvg({
    width,
    height,
    theme,
    fontCss,
    extraCss,
    defs: '',
    body,
    ariaLabel: `Top languages: ${segments.map((s) => `${s.name} ${s.percent}%`).join(', ')}`,
  });
}

/**
 * Map GitHub GraphQL contributionLevel to 0..4 shade index.
 * @param {string} level
 * @param {number} count
 * @returns {number}
 */
function contributionLevelIndex(level, count) {
  if (count <= 0 || level === 'NONE') return 0;
  if (level === 'FIRST_QUARTILE') return 1;
  if (level === 'SECOND_QUARTILE') return 2;
  if (level === 'THIRD_QUARTILE') return 3;
  if (level === 'FOURTH_QUARTILE') return 4;
  return count <= 2 ? 1 : count <= 5 ? 2 : count <= 9 ? 3 : 4;
}

/**
 * 6. Streak Card (1280x316): Full year graph + sequential longest-streak day-by-day highlight + stats panel.
 */
export async function renderStreakCard(config, data, mode) {
  const width = 1280;
  const height = 336;
  const theme = config.palette[mode];
  const weeks = data.calendar.weeks.slice(-53);
  const flatDays = weeks.flat();
  const firstDate = flatDays[0]?.date ?? null;
  const lastDate = flatDays[flatDays.length - 1]?.date ?? null;

  const totalNum = formatCount(data.calendar.totalContributions);
  const totalRange = `${formatShortDate(firstDate)} – ${formatShortDate(lastDate)}`;
  const curLen = `${data.streaks.current.length} ${data.streaks.current.length === 1 ? 'day' : 'days'}`;
  const curRange = data.streaks.current.startDate
    ? `${formatShortDate(data.streaks.current.startDate)} – ${formatShortDate(data.streaks.current.endDate)}`
    : 'No active streak';
  const longLen = `${data.streaks.longest.length} ${data.streaks.longest.length === 1 ? 'day' : 'days'}`;
  const longRange = data.streaks.longest.startDate
    ? `${formatShortDate(data.streaks.longest.startDate)} – ${formatShortDate(data.streaks.longest.endDate)}`
    : '—';

  const title = 'CONTRIBUTION STREAK';
  const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // Collect month labels along the top of the 53-week grid
  /** @type {Array<{ x: number, label: string }>} */
  const monthLabels = [];
  const gStartX = 40;
  const gStartY = 104;
  const sqSize = 13;
  const sqPitch = 16;
  let lastMonth = -1;
  let lastLabelX = -100;
  weeks.forEach((week, wIdx) => {
    const sampleDay = week[0];
    if (!sampleDay?.date) return;
    const month = Number(sampleDay.date.slice(5, 7)) - 1;
    const x = gStartX + wIdx * sqPitch;
    if (month !== lastMonth && x - lastLabelX >= 44) {
      monthLabels.push({ x, label: monthsShort[month] });
      lastMonth = month;
      lastLabelX = x;
    }
  });

  const allText = [
    title,
    data.isSample ? 'Sample data' : '',
    'Less',
    'More',
    'Longest streak',
    'TOTAL CONTRIBUTIONS',
    'CURRENT STREAK',
    'LONGEST STREAK',
    totalNum,
    totalRange,
    curLen,
    curRange,
    longLen,
    longRange,
    ...monthLabels.map((m) => m.label),
  ].join('');
  const fontCss = await buildEmbeddedFontCss(allText);

  const longStart = data.streaks.longest.startDate;
  const longEnd = data.streaks.longest.endDate;

  /** @type {string[]} */
  const graphRects = [];
  /** @type {string[]} */
  const streakHighlightRects = [];
  let streakDayIdx = 0;
  const streakLen = Math.max(1, data.streaks.longest.length);
  const streakStep = Math.min(0.085, 1.8 / streakLen);

  weeks.forEach((week, wIdx) => {
    const colDelay = fmt(wIdx * 0.02);
    week.forEach((day) => {
      const x = gStartX + wIdx * sqPitch;
      const y = gStartY + day.weekday * sqPitch;
      const lvl = contributionLevelIndex(day.contributionLevel, day.contributionCount);

      if (lvl === 0) {
        graphRects.push(
          `<rect x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="3" fill="${theme.squares[0]}"/>`
        );
      } else {
        graphRects.push(
          `<rect x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="3" fill="${theme.squares[0]}"/>`,
          `<rect class="cal-sq" x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" rx="3" fill="${theme.squares[lvl]}" style="animation-delay:${colDelay}s"/>`
        );
      }

      if (longStart && longEnd && day.date >= longStart && day.date <= longEnd && day.contributionCount > 0) {
        const sDelay = fmt(1.45 + streakDayIdx * streakStep);
        streakDayIdx += 1;
        const hlFill = mode === 'dark' ? '#93C5FD' : '#0A2E75';
        const hlStroke = mode === 'dark' ? '#FFFFFF' : '#1D6FF2';
        streakHighlightRects.push(
          `<rect class="streak-hl" x="${x - 0.5}" y="${y - 0.5}" width="${sqSize + 1}" height="${sqSize + 1}" rx="3.2" fill="${hlFill}" stroke="${hlStroke}" stroke-width="1.3" style="animation-delay:${sDelay}s"/>`
        );
      }
    });
  });

  const extraCss = `
.cal-sq{transform-box:fill-box;transform-origin:center;animation:calPop 13s cubic-bezier(.22,1,.36,1) infinite both;}
.streak-hl{transform-box:fill-box;transform-origin:center;animation:streakLit 13s cubic-bezier(.22,1,.36,1) infinite both;}
.kpi-fade{animation:kpiIn 13s ease-out infinite both;}
@keyframes calPop{
  0%{opacity:0;transform:scale(.4);}
  4%,82%{opacity:1;transform:scale(1);}
  90%,100%{opacity:0;transform:scale(.4);}
}
@keyframes streakLit{
  0%,1%{opacity:0;transform:scale(.45);}
  5%{opacity:1;transform:scale(1.22);}
  9%,72%{opacity:1;transform:scale(1);}
  80%,100%{opacity:0;transform:scale(.5);}
}
@keyframes kpiIn{
  0%,6%{opacity:0;transform:translateY(6px);}
  14%,83%{opacity:1;transform:translateY(0);}
  91%,100%{opacity:0;transform:translateY(4px);}
}
`;

  const legendSquares = theme.squares
    .map(
      (col, idx) =>
        `<rect x="${84 + idx * 17}" y="242" width="13" height="13" rx="3" fill="${col}"/>`
    )
    .join('');
  const hlLegendFill = mode === 'dark' ? '#93C5FD' : '#0A2E75';
  const hlLegendStroke = mode === 'dark' ? '#FFFFFF' : '#1D6FF2';

  const body = [
    `<rect x="40" y="34" width="12" height="12" rx="3" fill="${theme.accent}"/>`,
    `<text x="62" y="45" font-size="15" font-weight="700" letter-spacing="1.4" fill="${theme.text}">${escapeXml(title)}</text>`,
    data.isSample ? renderSampleBadge(width, theme) : '',
    monthLabels
      .map(
        (m) =>
          `<text x="${m.x}" y="90" font-size="11.5" font-weight="400" fill="${theme.secondary}">${escapeXml(m.label)}</text>`
      )
      .join(''),
    `<g aria-label="Yearly contribution calendar">${graphRects.join('')}${streakHighlightRects.join('')}</g>`,
    // Legend
    `<text x="40" y="253" font-size="11.5" font-weight="400" fill="${theme.secondary}">Less</text>`,
    legendSquares,
    `<text x="176" y="253" font-size="11.5" font-weight="400" fill="${theme.secondary}">More</text>`,
    `<rect x="242" y="242" width="13" height="13" rx="3" fill="${hlLegendFill}" stroke="${hlLegendStroke}" stroke-width="1.2"/>`,
    `<text x="263" y="253" font-size="11.5" font-weight="700" fill="${theme.text}">Longest streak</text>`,
    // Right KPI panel
    `<line x1="910" y1="68" x2="910" y2="306" stroke="${theme.border}" stroke-width="1"/>`,
    `<g class="kpi-fade">`,
    `<text x="938" y="92" font-size="11" font-weight="700" letter-spacing="1.2" fill="${theme.secondary}">TOTAL CONTRIBUTIONS</text>`,
    `<text x="938" y="122" font-size="26" font-weight="700" fill="${theme.text}">${escapeXml(totalNum)}</text>`,
    `<text x="938" y="142" font-size="11.5" font-weight="400" fill="${theme.secondary}">${escapeXml(totalRange)}</text>`,
    `<line x1="938" y1="158" x2="1240" y2="158" stroke="${theme.border}" stroke-width="1"/>`,
    `<text x="938" y="180" font-size="11" font-weight="700" letter-spacing="1.2" fill="${theme.secondary}">CURRENT STREAK</text>`,
    `<text x="938" y="207" font-size="22" font-weight="700" fill="${theme.text}">${escapeXml(curLen)}</text>`,
    `<text x="938" y="226" font-size="11.5" font-weight="400" fill="${theme.secondary}">${escapeXml(curRange)}</text>`,
    `<line x1="938" y1="242" x2="1240" y2="242" stroke="${theme.border}" stroke-width="1"/>`,
    `<text x="938" y="264" font-size="11" font-weight="700" letter-spacing="1.2" fill="${theme.accent}">LONGEST STREAK</text>`,
    `<text x="938" y="291" font-size="22" font-weight="700" fill="${theme.accent}">${escapeXml(longLen)}</text>`,
    `<text x="938" y="310" font-size="11.5" font-weight="400" fill="${theme.secondary}">${escapeXml(longRange)}</text>`,
    `</g>`,
  ].join('\n');

  return wrapCardSvg({
    width,
    height,
    theme,
    fontCss,
    extraCss,
    defs: '',
    body,
    ariaLabel: `Contribution streak: ${totalNum} total, ${curLen} current, ${longLen} longest`,
  });
}

/**
 * 7a. Projects Heading Card (1280x78)
 */
export async function renderProjectsHeadingCard(config, mode) {
  const width = 1280;
  const height = 78;
  const theme = config.palette[mode];
  const title = 'FEATURED PROJECTS';
  const sub = `github.com/${config.username}`;
  const fontCss = await buildEmbeddedFontCss(`${title}${sub}`);

  const squares = [1, 2, 3, 4]
    .map(
      (lvl, idx) =>
        `<rect class="ph-sq" x="${40 + idx * 17}" y="33" width="12" height="12" rx="3" fill="${theme.squares[lvl]}" style="animation-delay:${fmt(idx * 0.12)}s"/>`
    )
    .join('');

  const extraCss = `
.ph-sq{transform-box:fill-box;transform-origin:center;animation:phPop 11s ease-in-out infinite both;}
@keyframes phPop{
  0%{opacity:0;transform:scale(.35);}
  6%,82%{opacity:1;transform:scale(1);}
  90%,100%{opacity:0;transform:scale(.35);}
}
`;

  const body = [
    squares,
    `<text x="120" y="45" font-size="16" font-weight="700" letter-spacing="1.6" fill="${theme.text}">${escapeXml(title)}</text>`,
    `<text x="1240" y="45" text-anchor="end" font-size="14" font-weight="400" fill="${theme.secondary}">${escapeXml(sub)}</text>`,
  ].join('\n');

  return wrapCardSvg({
    width,
    height,
    theme,
    fontCss,
    extraCss,
    defs: '',
    body,
    ariaLabel: `Featured Projects on GitHub (${config.username})`,
  });
}

/**
 * 7b. Individual Project Card (630x216, half width)
 */
export async function renderProjectCard(config, project, index, mode) {
  const width = 630;
  const height = 216;
  const theme = config.palette[mode];
  const descLines = wrapText(project.description, 56, 2);
  const tags = (project.tags || []).slice(0, 3);
  const arrow = '↗';

  const allText = [project.name, arrow, ...descLines, project.language, ...tags].join('');
  const fontCss = await buildEmbeddedFontCss(allText);

  // Decorative 3x3 animated contribution accent in top-right
  /** @type {string[]} */
  const accentGrid = [];
  const rng = createRng(500 + index * 37);
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      const lvl = Math.min(4, Math.max(1, Math.floor(rng() * 4) + 1));
      const delay = fmt((r + c) * 0.09 + index * 0.12);
      accentGrid.push(
        `<rect class="pr-sq" x="${width - 78 + c * 15}" y="${26 + r * 15}" width="11" height="11" rx="2.8" fill="${theme.squares[lvl]}" style="animation-delay:${delay}s"/>`
      );
    }
  }

  // Right-aligned tags laid out from right edge inward
  /** @type {string[]} */
  const tagNodes = [];
  let rightCursor = width - 30;
  for (let i = tags.length - 1; i >= 0; i -= 1) {
    const tag = tags[i];
    const tagW = Math.round(tag.length * 7.4 + 20);
    const tx = rightCursor - tagW;
    tagNodes.push(
      `<rect x="${tx}" y="160" width="${tagW}" height="26" rx="7" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>`,
      `<text x="${tx + tagW / 2}" y="177" text-anchor="middle" font-size="11.5" font-weight="700" fill="${theme.secondary}">${escapeXml(tag)}</text>`
    );
    rightCursor = tx - 8;
  }

  const cardDelay = fmt(index * 0.18);
  const extraCss = `
.pr-sq{transform-box:fill-box;transform-origin:center;animation:prPop 12s cubic-bezier(.22,1,.36,1) infinite both;}
.pr-content{animation:prFade 12s ease-out infinite both;}
@keyframes prPop{
  0%{opacity:0;transform:scale(.35);}
  6%,80%{opacity:1;transform:scale(1);}
  89%,100%{opacity:0;transform:scale(.35);}
}
@keyframes prFade{
  0%{opacity:0;transform:translateY(6px);}
  8%,82%{opacity:1;transform:translateY(0);}
  90%,100%{opacity:0;transform:translateY(4px);}
}
`;

  const body = [
    accentGrid.join(''),
    `<g class="pr-content" style="animation-delay:${cardDelay}s">`,
    renderIcon('repo', 30, 31, 22, theme.accent),
    `<text x="62" y="49" font-size="20" font-weight="700" fill="${theme.text}">${escapeXml(project.name)}</text>`,
    `<text x="${62 + Math.round(project.name.length * 12.2) + 12}" y="49" font-size="18" font-weight="700" fill="${theme.accent}">${arrow}</text>`,
    descLines
      .map(
        (line, li) =>
          `<text x="32" y="${96 + li * 26}" font-size="14.5" font-weight="400" fill="${theme.secondary}">${escapeXml(line)}</text>`
      )
      .join(''),
    `<line x1="30" y1="146" x2="${width - 30}" y2="146" stroke="${theme.border}" stroke-width="1"/>`,
    `<circle cx="38" cy="173" r="6" fill="${project.languageColor || theme.accent}"/>`,
    `<text x="53" y="178" font-size="13.5" font-weight="700" fill="${theme.text}">${escapeXml(project.language)}</text>`,
    tagNodes.join(''),
    `</g>`,
  ].join('\n');

  return wrapCardSvg({
    width,
    height,
    theme,
    fontCss,
    extraCss,
    defs: '',
    body,
    ariaLabel: `Project ${project.name}: ${project.description}`,
  });
}

/**
 * 8. Individual Link Button Card (300x112)
 */
export async function renderLinkCard(config, link, index, mode) {
  const width = 300;
  const height = 112;
  const theme = config.palette[mode];
  const fontCss = await buildEmbeddedFontCss(`${link.label}${link.handle}`);
  const iconColor = mode === 'dark' ? theme.squares[4] : theme.squares[3];

  const miniSquares = [1, 2, 3, 4]
    .map((lvl, i) => {
      const delay = fmt(index * 0.14 + i * 0.08);
      return `<rect class="lk-sq" x="${width - 78 + i * 14}" y="84" width="10" height="10" rx="2.5" fill="${theme.squares[lvl]}" style="animation-delay:${delay}s"/>`;
    })
    .join('');

  const extraCss = `
.lk-sq{transform-box:fill-box;transform-origin:center;animation:lkPop 11s cubic-bezier(.22,1,.36,1) infinite both;}
.lk-body{animation:lkIn 11s ease-out infinite both;}
@keyframes lkPop{
  0%{opacity:0;transform:scale(.3);}
  7%,81%{opacity:1;transform:scale(1);}
  90%,100%{opacity:0;transform:scale(.3);}
}
@keyframes lkIn{
  0%{opacity:0;transform:translateX(-6px);}
  8%,82%{opacity:1;transform:translateX(0);}
  90%,100%{opacity:0;transform:translateX(-4px);}
}
`;

  const body = [
    `<g class="lk-body" style="animation-delay:${fmt(index * 0.1)}s">`,
    `<rect x="20" y="26" width="52" height="52" rx="13" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1.2"/>`,
    renderIcon(link.icon, 34, 40, 24, iconColor),
    `<text x="88" y="49" font-size="17.5" font-weight="700" fill="${theme.text}">${escapeXml(link.label)}</text>`,
    `<text x="88" y="72" font-size="12.5" font-weight="400" fill="${theme.secondary}">${escapeXml(link.handle)}</text>`,
    `</g>`,
    miniSquares,
  ].join('\n');

  return wrapCardSvg({
    width,
    height,
    theme,
    fontCss,
    extraCss,
    defs: '',
    body,
    ariaLabel: `${link.label}: ${link.handle}`,
  });
}

/**
 * 9. Footer Card (1280x142): "git push origin main", 40-square progress bar, "Everything up-to-date".
 */
export async function renderFooterCard(config, mode) {
  const width = 1280;
  const height = 142;
  const theme = config.palette[mode];
  const promptPrefix = '$';
  const cmd = 'git push origin main';
  const doneMsg = '✓ Everything up-to-date';
  const pct = '100%';
  const fontCss = await buildEmbeddedFontCss(`${promptPrefix}${cmd}${doneMsg}${pct}`);

  const totalSq = 40;
  const sqW = 24;
  const sqH = 18;
  const pitch = 30;
  const startX = 43;
  const barY = 62;

  /** @type {string[]} */
  const barTrack = [];
  /** @type {string[]} */
  const barFill = [];
  for (let i = 0; i < totalSq; i += 1) {
    const x = startX + i * pitch;
    const ratio = i / (totalSq - 1);
    const lvl = ratio < 0.25 ? 1 : ratio < 0.55 ? 2 : ratio < 0.82 ? 3 : 4;
    const delay = fmt(0.2 + i * 0.045);

    barTrack.push(
      `<rect x="${x}" y="${barY}" width="${sqW}" height="${sqH}" rx="4" fill="${theme.squares[0]}"/>`
    );
    barFill.push(
      `<rect class="ft-sq" x="${x}" y="${barY}" width="${sqW}" height="${sqH}" rx="4" fill="${theme.squares[lvl]}" style="animation-delay:${delay}s"/>`
    );
  }

  const extraCss = `
.ft-sq{transform-box:fill-box;transform-origin:center;animation:ftPop 12s cubic-bezier(.22,1,.36,1) infinite both;}
.ft-done{animation:ftDone 12s ease-out infinite both;}
@keyframes ftPop{
  0%{opacity:0;transform:scale(.3);}
  4%{opacity:1;transform:scale(1.08);}
  7%,78%{opacity:1;transform:scale(1);}
  86%,100%{opacity:0;transform:scale(.3);}
}
@keyframes ftDone{
  0%,18%{opacity:0;transform:translateY(5px);}
  24%,81%{opacity:1;transform:translateY(0);}
  89%,100%{opacity:0;transform:translateY(4px);}
}
`;

  const body = [
    `<text x="43" y="42" font-size="15.5" font-weight="700" fill="${theme.accent}">${promptPrefix}</text>`,
    `<text x="62" y="42" font-size="15.5" font-weight="700" fill="${theme.text}">${escapeXml(cmd)}</text>`,
    `<text class="ft-done" x="1237" y="42" text-anchor="end" font-size="14" font-weight="700" fill="${theme.accent}">${pct}</text>`,
    barTrack.join(''),
    barFill.join(''),
    `<text class="ft-done" x="43" y="114" font-size="14.5" font-weight="700" fill="${theme.secondary}">${escapeXml(doneMsg)}</text>`,
  ].join('\n');

  return wrapCardSvg({
    width,
    height,
    theme,
    fontCss,
    extraCss,
    defs: '',
    body,
    ariaLabel: 'git push origin main — Everything up-to-date',
  });
}
