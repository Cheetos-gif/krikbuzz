import { useEffect } from 'react';

// With the on-screen keyboard open, the part of the screen you can see is shorter than the page. Chat and Ask pin
// their text box to the bottom of a fixed-height pane, so they need the real height: this writes it to the CSS
// variable --vvh. It runs only while the screen is showing (the tabs stay mounted, and React runs this cleanup when a
// tab is hidden), so the variable never leaks onto another screen.
export function useVisualViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const root = document.documentElement;
    const set = () => root.style.setProperty('--vvh', `${vv.height}px`);
    set();
    vv.addEventListener('resize', set);
    return () => {
      vv.removeEventListener('resize', set);
      root.style.removeProperty('--vvh');
    };
  }, []);
}
