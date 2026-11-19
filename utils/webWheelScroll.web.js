// Mouse wheels only move up and down. The app's sideways strips (filter chips,
// class tabs, date strips: horizontal ScrollViews, mostly with the scrollbar
// hidden) therefore could not be scrolled with a normal mouse, and items past
// the edge were unreachable. While the pointer is over such a strip, turn
// vertical wheel movement into sideways scrolling until the strip reaches its
// end; after that the page scrolls as usual.
//
// Left alone: trackpads and Shift+wheel (already sideways), Ctrl+wheel (zoom),
// and anything whose nearest scrollable box scrolls vertically.
//
// Imported once from App.js; native platforms get the empty webWheelScroll.js.
const overflows = (value) => value === 'auto' || value === 'scroll';

function onWheel(e) {
  if (e.ctrlKey || e.shiftKey || e.deltaY === 0 || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;

  for (let el = e.target; el && el !== document.body; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue;
    const cs = window.getComputedStyle(el);
    if (overflows(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) return; // a vertical scroller: normal
    if (overflows(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) {
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY; // lines → pixels
      const max = el.scrollWidth - el.clientWidth;
      const atEnd = (delta < 0 && el.scrollLeft <= 0) || (delta > 0 && el.scrollLeft >= max - 1);
      if (atEnd) return; // let the page carry on scrolling
      el.scrollLeft += delta;
      e.preventDefault();
      return;
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('wheel', onWheel, { passive: false });
}

export {};
