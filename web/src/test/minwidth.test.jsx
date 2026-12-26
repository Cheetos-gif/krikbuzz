import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMinWidth } from '../lib/useMinWidth.js';

// A matchMedia we can resize by hand.
function stubMatchMedia(initialWidth) {
  let width = initialWidth;
  const listeners = new Set();
  vi.stubGlobal('matchMedia', (query) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(query)[1]);
    return {
      get matches() {
        return width >= min;
      },
      addEventListener: (_type, fn) => listeners.add(fn),
      removeEventListener: (_type, fn) => listeners.delete(fn),
    };
  });
  return (next) => {
    width = next;
    listeners.forEach((fn) => fn());
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('the wide layout switch', () => {
  it('is on from exactly 1000px and off below it, so a phone never gets the laptop layout', () => {
    stubMatchMedia(999);
    expect(renderHook(() => useMinWidth(1000)).result.current).toBe(false);
    stubMatchMedia(1000);
    expect(renderHook(() => useMinWidth(1000)).result.current).toBe(true);
  });

  it('follows the window as it is resized', () => {
    const resize = stubMatchMedia(1200);
    const { result } = renderHook(() => useMinWidth(1000));
    expect(result.current).toBe(true);
    act(() => resize(700));
    expect(result.current).toBe(false);
    act(() => resize(1400));
    expect(result.current).toBe(true);
  });

  it('answers "no" where the browser cannot say (so the phone layout is the safe default)', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(renderHook(() => useMinWidth(1000)).result.current).toBe(false);
  });
});
