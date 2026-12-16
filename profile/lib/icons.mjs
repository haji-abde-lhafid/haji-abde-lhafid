// @ts-check
import * as si from 'simple-icons';

/**
 * Minimalist 24x24 fallback line/vector icons for symbols unavailable in simple-icons.
 * @type {Record<string, (color: string) => string>}
 */
const LINE_ICONS = {
  linkedin: (color) =>
    `<g fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">` +
    `<rect x="2.5" y="2.5" width="19" height="19" rx="3.5"/>` +
    `<line x1="7.5" y1="10.5" x2="7.5" y2="16.5"/>` +
    `<circle cx="7.5" cy="7.3" r="0.8" fill="${color}" stroke="none"/>` +
    `<path d="M11.5 16.5v-6m0 2.2c0-1.4 1.1-2.4 2.5-2.4s2.5 1 2.5 2.5v3.7"/>` +
    `</g>`,
  globe: (color) =>
    `<g fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">` +
    `<circle cx="12" cy="12" r="9.2"/>` +
    `<ellipse cx="12" cy="12" rx="4.2" ry="9.2"/>` +
    `<line x1="3" y1="9.2" x2="21" y2="9.2"/>` +
    `<line x1="3" y1="14.8" x2="21" y2="14.8"/>` +
    `</g>`,
  mail: (color) =>
    `<g fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">` +
    `<rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/>` +
    `<path d="M3.5 6.2L12 12.6L20.5 6.2"/>` +
    `</g>`,
  repo: (color) =>
    `<g fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M4.5 4.5A2.5 2.5 0 0 1 7 2h12.5v17.5H7A2.5 2.5 0 0 0 4.5 22z"/>` +
    `<path d="M4.5 19.5A2.5 2.5 0 0 1 7 17h12.5"/>` +
    `<line x1="9" y1="7" x2="15" y2="7"/>` +
    `</g>`,
  pin: (color) =>
    `<g fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 1 1 13 0c0 5.4-6.5 11-6.5 11z"/>` +
    `<circle cx="12" cy="10" r="2.2"/>` +
    `</g>`,
  code: (color) =>
    `<g fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">` +
    `<polyline points="8 7 3 12 8 17"/>` +
    `<polyline points="16 7 21 12 16 17"/>` +
    `<line x1="14" y1="5" x2="10" y2="19"/>` +
    `</g>`,
};

/**
 * Render an icon from simple-icons or fallback line icons inside a 24x24 group positioned at (x, y) with `size`.
 * @param {string} iconName
 * @param {number} x
 * @param {number} y
 * @param {number} size
 * @param {string} color
 * @returns {string}
 */
export function renderIcon(iconName, x, y, size, color) {
  const scale = Number((size / 24).toFixed(4));
  const transform = `translate(${x}, ${y}) scale(${scale})`;

  const siIcon = /** @type {Record<string, { path?: string }>} */ (si)[iconName];
  if (siIcon && typeof siIcon.path === 'string') {
    return `<g transform="${transform}"><path d="${siIcon.path}" fill="${color}"/></g>`;
  }

  const lineRenderer = LINE_ICONS[iconName] || LINE_ICONS.code;
  return `<g transform="${transform}">${lineRenderer(color)}</g>`;
}

