// Text styles for the app.
//
// Body text uses the device's system font (no fontFamily), so the user's own
// font choice (e.g. Samsung font styles) and iOS "Bold Text" apply. The brand
// font is reserved for large titles.
//
// Sizes are a base: React Native multiplies them by the user's font-size
// setting (allowFontScaling is on by default). Never put fixed heights on
// things that contain text - use minHeight + padding instead.

// Must match the name used in Font.loadAsync (app/index.js).
export const BRAND_FONT = 'CalifornianFB';

export const type = {
  display: { fontSize: 28, lineHeight: 34, fontWeight: '800', fontFamily: BRAND_FONT },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  heading: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 22 },
  bodyStrong: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  caption: { fontSize: 12, lineHeight: 16 },
};

// Maximum font scaling for crowded UI (tab labels, badges, chips) so the very
// largest accessibility sizes don't overflow them. Body text is never capped.
export const MAX_SCALE = {
  dense: 1.3,
  compact: 1.5,
};

// Minimum touch target (Apple HIG 44pt, Material 48dp).
export const TOUCH = 44;
