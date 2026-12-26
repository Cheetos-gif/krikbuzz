import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Activity, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AskView } from '../views/AskView.jsx';

vi.mock('../lib/api.js', () => ({
  api: vi.fn(),
  matchPath: (s = '') => `/api/matches/demo${s}`,
}));
import { api } from '../lib/api.js';

class FakeRecognition {
  static last = null;
  constructor() {
    FakeRecognition.last = this;
    this.abort = vi.fn(() => this.onend?.());
  }
  start() {}
  stop() {
    this.onend?.();
  }
  say(text, isFinal) {
    this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });
  }
}

// Two "tabs" mounted side by side, exactly the way App.jsx mounts them: one visible, the others hidden.
function Tabs({ children }) {
  const [view, setView] = useState('ask');
  return (
    <>
      <button type="button" onClick={() => setView('ask')}>go ask</button>
      <button type="button" onClick={() => setView('chat')}>go chat</button>
      <Activity mode={view === 'ask' ? 'visible' : 'hidden'}>
        <div data-testid="ask-panel">{children.ask}</div>
      </Activity>
      <Activity mode={view === 'chat' ? 'visible' : 'hidden'}>
        <div data-testid="chat-panel">{children.chat}</div>
      </Activity>
    </>
  );
}

function Draft() {
  const [text, setText] = useState('');
  return (
    <label>
      Draft
      <input value={text} onChange={(e) => setText(e.target.value)} />
    </label>
  );
}

describe('tabs that stay mounted', () => {
  it('keeps what was typed when you leave a tab and come back', async () => {
    const user = userEvent.setup();
    render(<Tabs>{{ ask: <p>ask</p>, chat: <Draft /> }}</Tabs>);
    await user.click(screen.getByRole('button', { name: 'go chat' }));
    await user.type(screen.getByLabelText('Draft'), 'what a catch');
    await user.click(screen.getByRole('button', { name: 'go ask' }));
    expect(screen.getByTestId('chat-panel')).not.toBeVisible();
    await user.click(screen.getByRole('button', { name: 'go chat' }));
    expect(screen.getByLabelText('Draft')).toHaveValue('what a catch');
  });

  it('hides a tab from the page and from the keyboard, not just from view', async () => {
    const user = userEvent.setup();
    render(<Tabs>{{ ask: <p>ask</p>, chat: <Draft /> }}</Tabs>);
    expect(screen.getByTestId('chat-panel')).not.toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Draft' })).not.toBeInTheDocument(); // not in the accessibility tree
    await user.click(screen.getByRole('button', { name: 'go chat' }));
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBeVisible();
  });
});

describe('the Ask tab when it is not showing', () => {
  const auth = { token: null, user: null };
  let spoken;
  let stopped;
  const speech = () => ({
    Recognition: FakeRecognition,
    canSpeak: true,
    speak: vi.fn((t) => {
      spoken.push(t);
      return () => stopped.push(t);
    }),
  });

  beforeEach(() => {
    spoken = [];
    stopped = [];
    api.mockReset();
    api.mockResolvedValue({ answer: 'Aarav Sharma is the top scorer with 31 runs.', source: 'direct' });
  });

  it('stops the microphone the moment the fan leaves the tab', async () => {
    const user = userEvent.setup();
    render(<Tabs>{{ ask: <AskView auth={auth} speech={speech()} />, chat: <p>chat</p> }}</Tabs>);
    await user.click(screen.getByRole('button', { name: 'Speak your question' }));
    expect(screen.getByRole('button', { name: 'Stop listening' })).toBeInTheDocument();
    const rec = FakeRecognition.last;
    await user.click(screen.getByRole('button', { name: 'go chat' }));
    expect(rec.abort).toHaveBeenCalled();
  });

  it('stops a voice that is reading an answer when the fan leaves', async () => {
    const user = userEvent.setup();
    render(<Tabs>{{ ask: <AskView auth={auth} speech={speech()} />, chat: <p>chat</p> }}</Tabs>);
    await user.click(screen.getByLabelText('Read answers aloud'));
    await user.type(screen.getByLabelText('Your question'), 'who is top scorer');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => expect(spoken).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'go chat' }));
    expect(stopped).toEqual(['Aarav Sharma is the top scorer with 31 runs.']);
  });

  it('does not read an answer aloud that arrives after the fan has already left', async () => {
    const user = userEvent.setup();
    let release;
    api.mockReturnValue(new Promise((resolve) => (release = resolve))); // the server is slow
    render(<Tabs>{{ ask: <AskView auth={auth} speech={speech()} />, chat: <p>chat</p> }}</Tabs>);
    await user.click(screen.getByLabelText('Read answers aloud'));
    await user.type(screen.getByLabelText('Your question'), 'who is top scorer');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await user.click(screen.getByRole('button', { name: 'go chat' })); // leave while waiting
    await act(async () => release({ answer: 'Late answer.', source: 'direct' }));
    expect(spoken).toEqual([]); // nothing spoken into a tab nobody is looking at
    await user.click(screen.getByRole('button', { name: 'go ask' }));
    expect(await screen.findByText('Late answer.')).toBeInTheDocument(); // but it is there when they return
  });
});
