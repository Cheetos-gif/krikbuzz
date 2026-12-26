import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BallFeed } from '../components/BallFeed.jsx';

const match = { teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', overs: 10 };

const makeBalls = (from, to) =>
  Array.from({ length: to - from + 1 }, (_, i) => {
    const n = from + i; // 1-based delivery number; all legal, runs = 1
    const legalBalls = n;
    return {
      seq: n, cycle: 1, innings: 1, battingTeam: 'a', over: Math.floor((n - 1) / 6), ballInOver: ((n - 1) % 6) + 1, legal: true,
      batRuns: 1, extras: 0, extraType: null, runs: 1, wicket: false, wicketKind: null, playerOut: null,
      scoreRuns: n, scoreWickets: 0, legalBalls, target: null, inningsEnd: false, bowler: 'Harsh Balaji', batter: 'Rohan Iyer',
      commentary: `Single number ${n}.`,
    };
  });

// jsdom has no IntersectionObserver. This one lets the test say "the top of the feed just scrolled off the screen".
let observer;
class FakeIO {
  constructor(callback) {
    this.callback = callback;
    observer = this;
  }
  observe() {}
  disconnect() {}
  scrolledPast(past) {
    act(() => this.callback([{ isIntersecting: !past, boundingClientRect: { top: past ? -300 : 200 }, rootBounds: { top: 70 } }]));
  }
}

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', FakeIO);
  window.scrollTo = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

const rows = () => screen.getAllByRole('listitem').filter((li) => li.classList.contains('feed-ball'));

describe('the ball feed while someone is reading', () => {
  it('shows balls newest first, with a chapter for the finished over', () => {
    render(<BallFeed balls={makeBalls(1, 8)} match={match} />);
    expect(rows()).toHaveLength(8);
    expect(within(rows()[0]).getByText('Single number 8.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /^Over 1: 6 runs, 0 wickets, 6\/0/ })).toBeInTheDocument();
  });

  it('adds new balls at once when the fan is at the top', () => {
    const { rerender } = render(<BallFeed balls={makeBalls(1, 8)} match={match} />);
    rerender(<BallFeed balls={makeBalls(1, 9)} match={match} />);
    expect(rows()).toHaveLength(9);
    expect(screen.queryByRole('button', { name: /new ball/ })).not.toBeInTheDocument();
  });

  it('holds the list still while the fan reads, and counts the balls they are missing', () => {
    const { rerender } = render(<BallFeed balls={makeBalls(1, 8)} match={match} />);
    observer.scrolledPast(true);
    rerender(<BallFeed balls={makeBalls(1, 9)} match={match} />);
    expect(rows()).toHaveLength(8);
    expect(screen.getByRole('button', { name: '1 new ball' })).toBeInTheDocument();
    rerender(<BallFeed balls={makeBalls(1, 11)} match={match} />);
    expect(rows()).toHaveLength(8);
    expect(screen.getByRole('button', { name: '3 new balls' })).toBeInTheDocument();
  });

  it('tapping the pill goes to the top and shows everything', async () => {
    const { rerender } = render(<BallFeed balls={makeBalls(1, 8)} match={match} />);
    observer.scrolledPast(true);
    rerender(<BallFeed balls={makeBalls(1, 10)} match={match} />);
    await userEvent.click(screen.getByRole('button', { name: '2 new balls' }));
    expect(window.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
    expect(rows()).toHaveLength(10);
    expect(screen.queryByRole('button', { name: /new ball/ })).not.toBeInTheDocument();
  });

  it('scrolling back up releases the list by itself', () => {
    const { rerender } = render(<BallFeed balls={makeBalls(1, 8)} match={match} />);
    observer.scrolledPast(true);
    rerender(<BallFeed balls={makeBalls(1, 10)} match={match} />);
    observer.scrolledPast(false);
    expect(rows()).toHaveLength(10);
    expect(screen.queryByRole('button', { name: /new ball/ })).not.toBeInTheDocument();
  });

  it('says the commentary is on its way only for the newest ball, and words for older balls that never got a line', () => {
    const balls = makeBalls(1, 3).map((b) => ({ ...b, commentary: null }));
    render(<BallFeed balls={balls} match={match} />);
    expect(screen.getAllByText('Commentary on its way…')).toHaveLength(1);
    expect(within(rows()[0]).getByText('Commentary on its way…')).toBeInTheDocument();
    expect(within(rows()[1]).getAllByText('1 run').length).toBeGreaterThan(0);
  });
});
