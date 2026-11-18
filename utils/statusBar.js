// Picks status-bar icon colour ('light' | 'dark') for a background colour,
// using whichever gives the higher WCAG contrast. Used so the clock, Wi-Fi,
// signal and battery icons are always readable on every screen.

const parseColor = (color) => {
  if (!color || typeof color !== 'string') return null;
  const c = color.trim().toLowerCase();
  if (c === 'transparent') return null;
  let m = /^#([0-9a-f]{3,8})$/.exec(c);
  if (m) {
    let hex = m[1];
    if (hex.length === 3 || hex.length === 4) hex = hex.split('').map(ch => ch + ch).join('');
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
  }
  m = /^rgba?\(([^)]+)\)$/.exec(c);
  if (m) {
    const [r, g, b] = m[1].split(',').map(v => parseFloat(v));
    if ([r, g, b].every(n => Number.isFinite(n))) return [r, g, b];
  }
  if (c === 'white') return [255, 255, 255];
  if (c === 'black') return [0, 0, 0];
  return null;
};

const channel = (v) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export const luminance = (color) => {
  const rgb = parseColor(color);
  if (!rgb) return null;
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
};

/** 'dark' icons on light backgrounds, 'light' icons on dark ones. */
export const statusBarStyleFor = (background, fallback = 'dark') => {
  const L = luminance(background);
  if (L == null) return fallback;
  const contrastWithWhite = 1.05 / (L + 0.05);
  const contrastWithBlack = (L + 0.05) / 0.05;
  return contrastWithBlack >= contrastWithWhite ? 'dark' : 'light';
};
