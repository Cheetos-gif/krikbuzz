import { describe, expect, it, vi } from 'vitest';
import { createPredictions } from '../lib/predictions.js';

const path = (s = '') => `/api/matches/demo${s}`;
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
};

describe('predictions store', () => {
  it('loads the fan\'s picks for the current innings and tells subscribers', async () => {
    const request = vi.fn(async () => ({ predictions: [{ innings: 1, over: 3, bucket: '6-10', points: null }] }));
    const store = createPredictions({ request, path });
    const seen = vi.fn();
    store.subscribe(seen);
    await store.load('tok');
    expect(request).toHaveBeenCalledWith('/api/matches/demo/predictions/me', expect.objectContaining({ token: 'tok' }));
    expect(store.getSnapshot().items).toHaveLength(1);
    expect(store.has(1, 3)).toBe(true);
    expect(store.has(1, 4)).toBe(false);
    expect(store.pickFor(1, 3).bucket).toBe('6-10');
    expect(seen).toHaveBeenCalled();
  });

  it('signing out clears the picks, so the next fan never sees them', async () => {
    const store = createPredictions({ request: async () => ({ predictions: [{ innings: 1, over: 2, bucket: '0-5', points: null }] }), path });
    await store.load('a');
    await store.load(null);
    expect(store.getSnapshot()).toEqual({ token: null, items: [] });
  });

  it('a different fan starts with an empty list while their own picks load', async () => {
    const second = deferred();
    const request = vi.fn().mockResolvedValueOnce({ predictions: [{ innings: 1, over: 2, bucket: '0-5', points: null }] }).mockReturnValueOnce(second.promise);
    const store = createPredictions({ request, path });
    await store.load('a');
    const pending = store.load('b');
    expect(store.getSnapshot().items).toEqual([]);
    second.resolve({ predictions: [] });
    await pending;
  });

  it('a slow older reply cannot overwrite a newer one', async () => {
    const slow = deferred();
    const request = vi
      .fn()
      .mockImplementationOnce((p, { signal }) => slow.promise.then((v) => (signal.aborted ? Promise.reject(new Error('aborted')) : v)))
      .mockResolvedValueOnce({ predictions: [{ innings: 1, over: 5, bucket: '11+', points: null }] });
    const store = createPredictions({ request, path });
    const first = store.load('a');
    await store.load('a');
    slow.resolve({ predictions: [{ innings: 1, over: 1, bucket: '0-5', points: null }] });
    await first;
    expect(store.getSnapshot().items.map((p) => p.over)).toEqual([5]);
  });

  it('keeps what it has when a refresh fails', async () => {
    const request = vi.fn().mockResolvedValueOnce({ predictions: [{ innings: 1, over: 2, bucket: '0-5', points: null }] }).mockRejectedValueOnce(new Error('offline'));
    const store = createPredictions({ request, path });
    await store.load('a');
    await store.load('a');
    expect(store.getSnapshot().items).toHaveLength(1);
  });

  it('submit posts the pick and then both screens see it, in over order', async () => {
    const request = vi.fn(async () => ({}));
    const store = createPredictions({ request, path });
    await store.submit({ token: 't', innings: 1, over: 6, bucket: '0-5' });
    await store.submit({ token: 't', innings: 1, over: 4, bucket: '11+' });
    expect(request).toHaveBeenCalledWith('/api/matches/demo/predictions', { method: 'POST', token: 't', body: { innings: 1, over: 4, bucket: '11+' } });
    expect(store.getSnapshot().items.map((p) => p.over)).toEqual([4, 6]);
  });

  it('a refused pick (too late) is thrown to the caller and nothing is added', async () => {
    const err = Object.assign(new Error('too late'), { status: 409 });
    const store = createPredictions({ request: async () => Promise.reject(err), path });
    await expect(store.submit({ token: 't', innings: 1, over: 4, bucket: '0-5' })).rejects.toBe(err);
    expect(store.getSnapshot().items).toEqual([]);
  });
});
