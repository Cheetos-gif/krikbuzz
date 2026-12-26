import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A stand-in live store: the app thinks it is connected and has a match with a few balls. The four tab screens are stubbed:
// these tests are about the home page, the opening and where sign in returns to, not about the screens themselves.
const fake = vi.hoisted(() => {
  const ball = (seq) => ({ seq, cycle: 1, innings: 1, battingTeam: 'a', over: 0, ballInOver: seq, legal: true, batRuns: 1, runs: 1, wicket: false, scoreRuns: seq, scoreWickets: 0, legalBalls: seq, target: null, inningsEnd: false, bowler: 'Harsh Balaji', batter: 'Rohan Iyer' });
  const state = {
    status: 'live', error: null, notice: null, offlineSince: null, lastSeq: 5, updatedAt: 0,
    match: { id: 'demo', teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', overs: 10, cycle: 1 },
    balls: [1, 2, 3, 4, 5].map(ball), chat: [], leaderboard: [], summaries: [],
  };
  const listeners = new Set();
  return {
    state,
    initialBalls: state.balls.slice(),
    live: {
      getSnapshot: () => state,
      subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
      start: vi.fn(), stop: vi.fn(), retry: vi.fn(), refreshDetail: vi.fn(), addChat: vi.fn(),
    },
  };
});
vi.mock('../lib/liveStore.js', () => ({ live: fake.live }));
vi.mock('../lib/api.js', () => ({ api: vi.fn(), setUnauthorizedHandler: vi.fn(), matchPath: (s = '') => `/api/matches/demo${s}` }));
vi.mock('../views/MatchView.jsx', () => ({ MatchView: () => <h1>Match screen</h1> }));
vi.mock('../views/PredictView.jsx', () => ({ PredictView: () => <h1>Predict screen</h1>, Leaderboard: () => null }));
vi.mock('../views/ChatView.jsx', () => ({ ChatView: () => <h1>Chat screen</h1> }));
vi.mock('../views/AskView.jsx', () => ({ AskView: () => <h1>Ask screen</h1> }));
import { api } from '../lib/api.js';
import App from '../App.jsx';

const watchButtons = () => screen.getAllByRole('button', { name: 'Watch live' });

async function open(hash, { seen = false } = {}) {
  localStorage.clear();
  sessionStorage.clear();
  if (seen) localStorage.setItem('krikbuzz.home.seen', '1');
  window.history.replaceState(null, '', `/${hash}`);
  // The router reads the address once, when the module loads, so each test loads a fresh copy of the app.
  vi.resetModules();
  const { default: Fresh } = await import('../App.jsx');
  return render(<Fresh />);
}

beforeEach(() => {
  fake.state.status = 'live';
  fake.state.balls = fake.initialBalls.slice();
  window.scrollTo = vi.fn();
  api.mockReset();
});

describe('the home page', () => {
  it('is what a first visit with no # part shows: one h1, and no tab bar, pinned bar, header or opening', async () => {
    await open('');
    expect(screen.getByRole('heading', { level: 1, name: 'Never miss a ball' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Sections' })).not.toBeInTheDocument();
    expect(document.querySelector('.topbar')).toBeNull();
    expect(document.querySelector('.pinned')).toBeNull();
    expect(document.querySelector('.opening')).toBeNull();
    expect(document.title).toBe('Krikbuzz Live');
    expect(fake.live.start).toHaveBeenCalled(); // the match is already loading underneath
  });

  it('shows the real score in the chip, and "Live" only because the connection is live', async () => {
    await open('');
    const chip = document.querySelector('.home-chip');
    expect(chip).toHaveTextContent('Mavericks 5/0');
    expect(chip).toHaveTextContent('0.5 overs');
    expect(chip.querySelector('.badge')).toHaveTextContent('Live');
  });

  it('does not say Live when the connection is not live', async () => {
    fake.state.status = 'reconnecting';
    await open('');
    const badge = document.querySelector('.home-chip .badge');
    expect(badge).not.toBeNull();
    expect(badge).not.toHaveTextContent(/^Live$/);
  });

  it('hides the chip until there is data: never a sample score', async () => {
    fake.state.balls = [];
    await open('');
    expect(document.querySelector('.home-chip')).toBeNull();
  });

  it('is skipped on a later visit, which opens on Match', async () => {
    await open('', { seen: true });
    expect(screen.getByRole('heading', { name: 'Match screen' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Never miss a ball' })).not.toBeInTheDocument();
  });

  it('is skipped by a direct link to Predict, even on a first visit', async () => {
    await open('#/predict');
    expect(screen.getByRole('heading', { name: 'Predict screen' })).toBeVisible();
    expect(screen.getByRole('navigation', { name: 'Sections' })).toBeInTheDocument();
  });

  it('still works when browser storage is blocked', async () => {
    const original = Storage.prototype.getItem;
    const set = Storage.prototype.setItem;
    Storage.prototype.getItem = () => { throw new Error('blocked'); };
    Storage.prototype.setItem = () => { throw new Error('blocked'); };
    try {
      localStorage.length; // eslint-disable-line no-unused-expressions
      window.history.replaceState(null, '', '/');
      vi.resetModules();
      const { default: Fresh } = await import('../App.jsx');
      render(<Fresh />);
      expect(screen.getByRole('heading', { name: 'Never miss a ball' })).toBeInTheDocument();
      await userEvent.setup().click(watchButtons()[0]);
      expect(await screen.findByRole('heading', { name: 'Match screen' })).toBeInTheDocument();
    } finally {
      Storage.prototype.getItem = original;
      Storage.prototype.setItem = set;
    }
  });
});

describe('Watch live', () => {
  it('goes to Match and the lime opening plays there: Home does not use it up, and changing screen does not skip it', async () => {
    await open('');
    expect(document.querySelector('.opening')).toBeNull(); // not while Home is showing
    await userEvent.setup().click(watchButtons()[0]);
    expect(await screen.findByRole('heading', { name: 'Match screen' })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('.opening')).not.toBeNull());
    // The screen change calls scrollTo, which can fire a scroll event: that must not end the opening.
    act(() => { window.dispatchEvent(new Event('scroll')); });
    expect(document.querySelector('.opening')).toHaveAttribute('data-phase', 'in');
    expect(window.location.hash).toBe('#/match');
  });

  it('shows the tab bar again once the fan is on Match', async () => {
    await open('');
    await userEvent.setup().click(watchButtons()[0]);
    expect(await screen.findByRole('navigation', { name: 'Sections' })).toBeInTheDocument();
  });
});

describe('sign in from the home page', () => {
  it('opens Create account in sign-up mode, and closing it goes back to Home', async () => {
    await open('');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(window.location.hash).toBe('#/account?mode=signup');
    expect(await screen.findByRole('radio', { name: 'Create account' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.location.hash).toBe('#/home');
    expect(screen.getByRole('heading', { name: 'Never miss a ball' })).toBeVisible();
  });

  it('opens Sign in in sign-in mode from the Sign in button', async () => {
    await open('');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in' }));
    expect(window.location.hash).toBe('#/account?mode=login');
    expect(await screen.findByRole('radio', { name: 'Sign in' })).toBeChecked();
  });

  it('after a successful sign up goes to Match, not back to Home', async () => {
    api.mockResolvedValue({ token: 'tok', user: { id: 1, name: 'Nina Rao', email: 'nina@example.com', role: 'fan' } });
    await open('');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await user.type(await screen.findByLabelText('Name'), 'Nina Rao');
    await user.type(screen.getByLabelText('Email'), 'nina@example.com');
    await user.type(screen.getByLabelText('Password'), 'abc123');
    const submit = screen.getAllByRole('button', { name: 'Create account' }).find((b) => b.type === 'submit');
    await user.click(submit);
    await waitFor(() => expect(window.location.hash).toBe('#/match'));
    expect(await screen.findByRole('heading', { name: 'Match screen' })).toBeInTheDocument();
  });
});
