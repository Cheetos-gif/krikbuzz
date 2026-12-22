import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createVoiceInput, speak, speechErrorText, speechSupport } from '../lib/speech.js';
import { AskView } from '../views/AskView.jsx';

vi.mock('../lib/api.js', () => ({
  api: vi.fn(),
  matchPath: (s = '') => `/api/matches/demo${s}`,
}));
import { api } from '../lib/api.js';

// A recogniser we can drive by hand, standing in for the browser's.
class FakeRecognition {
  static last = null;
  constructor() {
    FakeRecognition.last = this;
    this.started = false;
  }
  start() {
    this.started = true;
  }
  stop() {
    this.onend?.();
  }
  abort() {
    this.onend?.();
  }
  say(text, isFinal) {
    this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });
  }
}

describe('speech support', () => {
  it('finds the standard or the prefixed recogniser, and reports when there is none', () => {
    expect(speechSupport({}).Recognition).toBeNull();
    expect(speechSupport({ webkitSpeechRecognition: FakeRecognition }).Recognition).toBe(FakeRecognition);
    expect(speechSupport({ SpeechRecognition: FakeRecognition }).Recognition).toBe(FakeRecognition);
  });
  it('can only speak when both the synthesiser and the utterance class exist', () => {
    expect(speechSupport({ speechSynthesis: {} }).canSpeak).toBe(false);
    expect(speechSupport({ speechSynthesis: {}, SpeechSynthesisUtterance: class {} }).canSpeak).toBe(true);
  });
});

describe('voice input', () => {
  it('passes words on as they arrive, then the final sentence, then reports the end', () => {
    const seen = [];
    const voice = createVoiceInput({ Recognition: FakeRecognition, onText: (t, f) => seen.push([t, f]), onEnd: () => seen.push('end') });
    voice.start();
    expect(voice.listening).toBe(true);
    FakeRecognition.last.say('who is the', false);
    FakeRecognition.last.say('who is the top scorer', true);
    FakeRecognition.last.onend();
    expect(seen).toEqual([['who is the', false], ['who is the top scorer', true], 'end']);
    expect(voice.listening).toBe(false);
  });

  it('asks the browser for one question at a time, in Indian English', () => {
    createVoiceInput({ Recognition: FakeRecognition, onText() {} }).start();
    expect(FakeRecognition.last).toMatchObject({ lang: 'en-IN', continuous: false, interimResults: true });
  });

  it('does not start a second session while one is running', () => {
    const voice = createVoiceInput({ Recognition: FakeRecognition, onText() {} });
    voice.start();
    const first = FakeRecognition.last;
    voice.start();
    expect(FakeRecognition.last).toBe(first);
  });

  it('explains each failure in words a person can act on', () => {
    expect(speechErrorText('not-allowed')).toMatch(/Microphone access is blocked/);
    expect(speechErrorText('no-speech')).toMatch(/did not hear/);
    expect(speechErrorText('network')).toMatch(/internet/);
    expect(speechErrorText('something-new')).toMatch(/type your question/);
  });
});

describe('reading aloud', () => {
  it('cancels earlier speech before starting, so answers do not pile up, and can be cancelled', () => {
    const calls = [];
    const win = {
      speechSynthesis: { cancel: () => calls.push('cancel'), speak: (u) => calls.push(`speak:${u.text}`) },
      SpeechSynthesisUtterance: class {
        constructor(text) {
          this.text = text;
        }
      },
    };
    const stop = speak('Aarav is top scorer', win);
    expect(calls).toEqual(['cancel', 'speak:Aarav is top scorer']);
    stop();
    expect(calls.at(-1)).toBe('cancel');
  });
  it('never throws, even if the browser refuses to speak', () => {
    const win = { speechSynthesis: { cancel() {}, speak() { throw new TypeError('not allowed'); } }, SpeechSynthesisUtterance: class {} };
    expect(() => speak('hi', win)()).not.toThrow();
  });
  it('does nothing in a browser that cannot speak', () => {
    expect(() => speak('hi', {})()).not.toThrow();
  });
});

describe('Ask view with a microphone', () => {
  const auth = { token: null, user: null };
  let spoken;
  const speech = () => ({ Recognition: FakeRecognition, canSpeak: true, speak: vi.fn((t) => (spoken.push(t), () => {})) });

  beforeEach(() => {
    spoken = [];
    api.mockReset();
    api.mockResolvedValue({ answer: 'Aarav Sharma is the top scorer with 31 runs.', source: 'direct' });
  });

  it('hides the microphone in a browser that has no speech recognition', () => {
    render(<AskView auth={auth} speech={{ Recognition: null, canSpeak: false, speak: vi.fn() }} />);
    expect(screen.queryByRole('button', { name: /speak your question/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/read answers aloud/i)).not.toBeInTheDocument();
  });

  it('listens, shows the words as they come, asks when the sentence is final, and reads the answer out', async () => {
    const user = userEvent.setup();
    render(<AskView auth={auth} speech={speech()} />);
    await user.click(screen.getByRole('button', { name: 'Speak your question' }));
    expect(screen.getByRole('button', { name: 'Stop listening' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Listening… ask your question now.')).toBeInTheDocument();

    act(() => FakeRecognition.last.say('who is the top', false));
    expect(screen.getByLabelText('Your question')).toHaveValue('who is the top');

    act(() => FakeRecognition.last.say('who is the top scorer', true));
    await waitFor(() => expect(api).toHaveBeenCalledWith('/api/matches/demo/ask', expect.objectContaining({ body: { question: 'who is the top scorer' } })));
    expect(await screen.findByText('Aarav Sharma is the top scorer with 31 runs.')).toBeInTheDocument();
    expect(spoken).toEqual(['Aarav Sharma is the top scorer with 31 runs.']);
    expect(screen.getByLabelText('Read answers aloud')).toBeChecked();
  });

  it('does not read answers aloud for a typed question until asked to', async () => {
    const user = userEvent.setup();
    render(<AskView auth={auth} speech={speech()} />);
    await user.type(screen.getByLabelText('Your question'), 'whats the score');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByText('Aarav Sharma is the top scorer with 31 runs.');
    expect(spoken).toEqual([]);
  });

  it('tells the fan, in words, when the microphone is blocked', async () => {
    const user = userEvent.setup();
    render(<AskView auth={auth} speech={speech()} />);
    await user.click(screen.getByRole('button', { name: 'Speak your question' }));
    act(() => FakeRecognition.last.onerror({ error: 'not-allowed' }));
    act(() => FakeRecognition.last.onend());
    expect(await screen.findByRole('alert')).toHaveTextContent(/Microphone access is blocked/);
    expect(screen.getByRole('button', { name: 'Speak your question' })).toHaveAttribute('aria-pressed', 'false');
    expect(api).not.toHaveBeenCalled();
  });

  it('still shows the answer, with no error, when the browser cannot read it aloud', async () => {
    const user = userEvent.setup();
    const broken = { Recognition: FakeRecognition, canSpeak: true, speak: vi.fn(() => { throw new TypeError('speak failed'); }) };
    render(<AskView auth={auth} speech={broken} />);
    await user.click(screen.getByRole('button', { name: 'Speak your question' }));
    act(() => FakeRecognition.last.say('who is the top scorer', true));
    expect(await screen.findByText('Aarav Sharma is the top scorer with 31 runs.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(broken.speak).toHaveBeenCalled();
  });

  it('stops listening as soon as the final sentence arrives', async () => {
    const user = userEvent.setup();
    render(<AskView auth={auth} speech={speech()} />);
    await user.click(screen.getByRole('button', { name: 'Speak your question' }));
    act(() => FakeRecognition.last.say('whats the score', true));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Speak your question' })).toHaveAttribute('aria-pressed', 'false'));
  });

  it('stops the microphone when the fan leaves the page', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<AskView auth={auth} speech={speech()} />);
    await user.click(screen.getByRole('button', { name: 'Speak your question' }));
    const rec = FakeRecognition.last;
    rec.abort = vi.fn(rec.abort.bind(rec));
    unmount();
    expect(rec.abort).toHaveBeenCalled();
  });
});
