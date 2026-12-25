import { act, render, screen } from '@testing-library/react';
import { memo } from 'react';
import { describe, expect, it } from 'vitest';
import { useSelect } from '../lib/useStore.js';

// A store shaped like the live one: every change makes a NEW state object, and only the changed keys get new values.
function fakeStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => state,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    set(patch) {
      state = { ...state, ...patch };
      listeners.forEach((l) => l());
    },
  };
}

describe('useSelect', () => {
  it('re-renders a component only when the part it reads changes', () => {
    const store = fakeStore({ balls: [1], chat: ['hi'] });
    const renders = { chat: 0, balls: 0 };
    function Chat() {
      const chat = useSelect(store, (s) => s.chat);
      renders.chat += 1;
      return <p>{chat.join(',')}</p>;
    }
    function Balls() {
      const balls = useSelect(store, (s) => s.balls);
      renders.balls += 1;
      return <p>{balls.length} balls</p>;
    }
    render(
      <>
        <Chat />
        <Balls />
      </>,
    );
    expect(renders).toEqual({ chat: 1, balls: 1 });

    act(() => store.set({ balls: [1, 2] })); // a ball arrives
    act(() => store.set({ balls: [1, 2, 3] }));
    expect(screen.getByText('3 balls')).toBeInTheDocument();
    expect(renders.balls).toBe(3);
    expect(renders.chat).toBe(1); // Chat never re-rendered for a ball

    act(() => store.set({ chat: ['hi', 'there'] }));
    expect(screen.getByText('hi,there')).toBeInTheDocument();
    expect(renders.chat).toBe(2);
  });

  it('works with a selector that returns a single value, such as a flag', () => {
    const store = fakeStore({ status: 'loading', balls: [] });
    let renders = 0;
    function Ready() {
      const ready = useSelect(store, (s) => s.status !== 'loading');
      renders += 1;
      return <p>{ready ? 'ready' : 'waiting'}</p>;
    }
    render(<Ready />);
    act(() => store.set({ balls: [1] }));
    act(() => store.set({ balls: [1, 2] }));
    expect(renders).toBe(1); // the flag did not change, so neither did the component
    act(() => store.set({ status: 'live' }));
    expect(screen.getByText('ready')).toBeInTheDocument();
    expect(renders).toBe(2);
  });

  it('a memoised child with unchanged props is skipped when its parent re-renders for another reason', () => {
    const store = fakeStore({ balls: [1], leaderboard: [{ id: 1 }] });
    let rowRenders = 0;
    const Rows = memo(function Rows({ rows }) {
      rowRenders += 1;
      return <p>{rows.length} rows</p>;
    });
    function Page() {
      const balls = useSelect(store, (s) => s.balls);
      const rows = useSelect(store, (s) => s.leaderboard);
      return (
        <>
          <p>{balls.length} balls</p>
          <Rows rows={rows} />
        </>
      );
    }
    render(<Page />);
    act(() => store.set({ balls: [1, 2] }));
    act(() => store.set({ balls: [1, 2, 3] }));
    expect(screen.getByText('3 balls')).toBeInTheDocument();
    expect(rowRenders).toBe(1);
  });
});
