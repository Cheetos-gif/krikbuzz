import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/api.js', () => ({
  api: vi.fn(),
  setUnauthorizedHandler: vi.fn(),
  matchPath: (s = '') => `/api/matches/demo${s}`,
}));
import { api } from '../lib/api.js';
import { live } from '../lib/liveStore.js';
import { AskView } from '../views/AskView.jsx';
import { ChatView } from '../views/ChatView.jsx';

const fan = { token: 't', user: { id: 7, name: 'Asha Verma', role: 'fan' } };
const msg = (id, extra = {}) => ({ type: 'chat', id, userId: 99, name: 'Meera', text: `message ${id}`, ...extra });

const asError = (status, body) => Object.assign(new Error(status === 429 ? 'Too many' : 'Blocked'), { status, body });

describe('chat', () => {
  beforeEach(() => {
    api.mockReset();
    for (let i = 1; i <= 3; i++) live.addChat(msg(i));
  });

  it('puts your own messages on the right as "You" and everyone else\'s under their name', () => {
    live.addChat(msg(4, { userId: 7, name: 'Asha Verma', text: 'mine' }));
    render(<ChatView auth={fan} live={live} goAccount={() => {}} />);
    const mine = screen.getByText('mine').closest('.bubble');
    expect(mine).toHaveAttribute('data-mine');
    expect(mine).toHaveTextContent('You');
    expect(screen.getByText('message 1').closest('.bubble')).not.toHaveAttribute('data-mine');
  });

  it('sends, shows the message at once, and empties the box', async () => {
    api.mockResolvedValue({ message: msg(50, { userId: 7, name: 'Asha Verma', text: 'what a catch' }) });
    const user = userEvent.setup();
    render(<ChatView auth={fan} live={live} goAccount={() => {}} />);
    await user.type(screen.getByLabelText('Your message'), 'what a catch');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(api).toHaveBeenCalledWith('/api/matches/demo/chat', expect.objectContaining({ method: 'POST', body: { text: 'what a catch' } }));
    expect(await screen.findByText('what a catch')).toBeInTheDocument();
    expect(screen.getByLabelText('Your message')).toHaveValue('');
  });

  it('keeps what you typed when it was not sent, and says why: too fast, or blocked', async () => {
    const user = userEvent.setup();
    render(<ChatView auth={fan} live={live} goAccount={() => {}} />);
    api.mockRejectedValueOnce(asError(429, { retryAfterMs: 7000 }));
    await user.type(screen.getByLabelText('Your message'), 'hello again');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You are sending messages too fast. You can send again in 7s.');
    expect(screen.getByRole('button', { name: /^Wait \d+s$/ })).toBeDisabled();
    expect(screen.getByLabelText('Your message')).toHaveValue('hello again');
  });

  it('shows the moderation reason for a blocked message and keeps the text', async () => {
    api.mockRejectedValueOnce(asError(422, { reason: 'abuse' }));
    const user = userEvent.setup();
    render(<ChatView auth={fan} live={live} goAccount={() => {}} />);
    await user.type(screen.getByLabelText('Your message'), 'rude words');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your message was blocked: abuse. Please keep it friendly.');
    expect(screen.getByLabelText('Your message')).toHaveValue('rude words');
  });

  it('shows the character counter only from 240 characters', async () => {
    render(<ChatView auth={fan} live={live} goAccount={() => {}} />);
    const box = screen.getByLabelText('Your message');
    fireEvent.change(box, { target: { value: 'a'.repeat(239) } });
    expect(screen.queryByText('239/280')).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'a'.repeat(240) } });
    expect(screen.getByText('240/280')).toBeInTheDocument();
  });

  it('says "1 new message" to a reader who has scrolled up, and does not move them', () => {
    render(<ChatView auth={fan} live={live} goAccount={() => {}} />);
    const log = screen.getByRole('log');
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 300 });
    log.scrollTop = 100; // reading older messages, far from the bottom
    fireEvent.scroll(log);
    act(() => live.addChat(msg(1000))); // ids only ever grow on the server, so a new message has the highest id
    expect(screen.getByRole('button', { name: /^\d+ new messages?$/ })).toBeInTheDocument();
    expect(log.scrollTop).toBe(100);
  });

  it('asks a signed-out fan to sign in instead of showing the box', async () => {
    const goAccount = vi.fn();
    const user = userEvent.setup();
    render(<ChatView auth={{ token: null, user: null }} live={live} goAccount={goAccount} />);
    expect(screen.queryByLabelText('Your message')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign in to join the chat' }));
    expect(goAccount).toHaveBeenCalled();
  });
});

describe('the Ask answer', () => {
  const noVoice = { Recognition: null, canSpeak: false, speak: vi.fn() };
  beforeEach(() => api.mockReset());

  async function ask(answer, source) {
    api.mockResolvedValue({ answer, source });
    const user = userEvent.setup();
    render(<AskView auth={{ token: null, user: null }} speech={noVoice} />);
    await user.type(screen.getByLabelText('Your question'), 'whats the score');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByText(answer);
  }

  it('makes the number the graphic, hides it from screen readers, and keeps the full sentence', async () => {
    await ask('Mumbai Mavericks are 51/2 after 5.4 overs (run rate 9.00).', 'direct');
    const numeral = document.querySelector('.ask-numeral');
    expect(numeral).toHaveTextContent('51/2');
    expect(numeral).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('From the match data')).toBeInTheDocument();
  });

  it('has no number for a refusal, and says so honestly', async () => {
    await ask("I can only answer from this match's data.", 'refusal');
    expect(document.querySelector('.ask-numeral')).toBeNull();
    expect(screen.getByText('Not in the match data')).toBeInTheDocument();
  });

  it('has no number for the last-ball answer', async () => {
    await ask('After 5.4 overs: Rohan Iyer against Harsh Balaji, 1 run. Mumbai Mavericks are 51/2.', 'direct');
    expect(document.querySelector('.ask-numeral')).toBeNull();
  });

  it('keeps earlier answers below the newest one', async () => {
    api.mockResolvedValueOnce({ answer: 'Mumbai Mavericks have lost 2 wickets so far.', source: 'direct' });
    api.mockResolvedValueOnce({ answer: 'The run rate for Mumbai Mavericks is 9.00.', source: 'direct' });
    const user = userEvent.setup();
    render(<AskView auth={{ token: null, user: null }} speech={noVoice} />);
    await user.click(screen.getByRole('button', { name: "What's the score?" }));
    await screen.findByText('Mumbai Mavericks have lost 2 wickets so far.');
    await user.click(screen.getByRole('button', { name: 'What is the run rate?' }));
    await waitFor(() => expect(document.querySelector('.ask-now .ask-a')).toHaveTextContent('The run rate for Mumbai Mavericks is 9.00.'));
    expect(document.querySelector('.ask-earlier')).toHaveTextContent('lost 2 wickets');
  });
});
