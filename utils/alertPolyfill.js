// Native: the real Alert works, nothing to do. See alertPolyfill.web.js.
// (The web-only helpers below are never called on native.)
export function subscribeAlerts() { return () => {}; }
export function closeAlert() {}
