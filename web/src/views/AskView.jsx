import { useEffect, useRef, useState } from 'react';
import { api, matchPath } from '../lib/api.js';
import { askNumeral, numeralSize } from '../lib/ask.js';
import { useVisualViewport } from '../lib/useVisualViewport.js';
import { createVoiceInput, speak as speakAloud, speechErrorText, speechSupport } from '../lib/speech.js';

const SUGGESTIONS = ["What's the score?", 'Who is the top scorer?', 'Who is the best bowler?', 'What happened on the last ball?', 'What is the run rate?'];

const SOURCE_LABEL = {
  direct: 'From the match data',
  ai: 'AI, checked against the data',
  refusal: 'Not in the match data',
  fallback: 'AI unavailable',
};

const MicIcon = () => (
  <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);

// `speech` can be replaced in tests; in the browser it is the real thing.
export function AskView({ auth, speech = { ...speechSupport(), speak: speakAloud } }) {
  const { token } = auth;
  const { Recognition, canSpeak } = speech;
  useVisualViewport();
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]); // newest first
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const voiceRef = useRef(null);
  const stopSpeaking = useRef(() => {});
  const readAloudRef = useRef(false);
  // The answer arrives later, from a handler created before the box was ticked, so it reads the latest
  // choice from a ref. The ref is kept in step by an effect, not written during render.
  useEffect(() => {
    readAloudRef.current = readAloud;
  }, [readAloud]);

  // The tabs stay mounted, so leaving this one is a HIDE, not an unmount. React runs an effect's cleanup when a
  // tab is hidden and runs the effect again when it comes back, so this is where the microphone and any voice
  // are stopped. `showingRef` also stops an answer that arrives after the fan has left from being read aloud.
  const showingRef = useRef(false);
  useEffect(() => {
    showingRef.current = true;
    return () => {
      showingRef.current = false;
      voiceRef.current?.abort();
      stopSpeaking.current();
    };
  }, []);

  async function ask(q) {
    const text = q.trim();
    if (!text) {
      setError('Type a question first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { answer, source } = await api(matchPath('/ask'), { method: 'POST', token, body: { question: text } });
      setHistory((h) => [{ id: crypto.randomUUID(), question: text, answer, source }, ...h].slice(0, 6));
      setQuestion('');
      if (readAloudRef.current && canSpeak && showingRef.current) {
        try {
          stopSpeaking.current = speech.speak(answer);
        } catch {
          /* the answer is on screen; not being able to read it aloud is not an error worth showing */
        }
      }
    } catch (err) {
      setError(err.status === 429 ? 'You are asking too fast. Wait a few seconds and try again.' : err.message);
    } finally {
      setBusy(false);
    }
  }

  function changeReadAloud(on) {
    setReadAloud(on);
    if (!on) stopSpeaking.current(); // unticking silences a reading that is already under way
  }

  function toggleListening() {
    if (listening) {
      voiceRef.current?.stop();
      return;
    }
    stopSpeaking.current(); // do not listen to ourselves talking
    setError(null);
    // Someone who asks out loud probably wants the answer out loud. They can untick the box.
    if (canSpeak) setReadAloud(true);
    const voice = createVoiceInput({
      Recognition,
      onText: (text, isFinal) => {
        setQuestion(text); // the words appear as they are said
        if (isFinal && text) {
          voice.stop(); // one question, then stop listening, even if the browser is slow to say it has ended
          ask(text);
        }
      },
      onError: (code) => setError(speechErrorText(code)),
      onEnd: () => setListening(false),
    });
    voiceRef.current = voice;
    setListening(true);
    voice.start();
  }

  const [latest, ...earlier] = history;
  const numeral = latest ? askNumeral(latest.answer, latest.source) : null;

  return (
    <>
      <h1 className="sr-only">Ask the match</h1>
      <section aria-labelledby="answers-h" className="ask-scroll">
        <h2 id="answers-h" className="sr-only">
          Answers
        </h2>
        {/* One polite region: a new answer is announced when it is added, without moving focus. */}
        <div role="log" aria-live="polite" aria-relevant="additions">
          {!latest ? (
            <p className="ask-empty">Ask about the score, the top scorer, the best bowler or the last ball. Answers come only from this match&apos;s data: anything else is refused, and numbers are never invented.</p>
          ) : (
            <>
              <article key={latest.id} className="ask-now" data-source={latest.source}>
                <p className="ask-q">{latest.question}</p>
                {/* The number is only decoration: the sentence below always says it too. */}
                {numeral && (
                  <div className="ask-numeral" data-size={numeralSize(numeral)} aria-hidden="true">
                    {numeral}
                  </div>
                )}
                <p className="ask-a">{latest.answer}</p>
                <div className="ask-meta">
                  <span className="ask-source">{SOURCE_LABEL[latest.source] ?? latest.source}</span>
                </div>
              </article>
              {earlier.map((h) => (
                <article key={h.id} className="ask-earlier" data-source={h.source}>
                  <p className="ask-q">{h.question}</p>
                  <p className="ask-a-small">{h.answer}</p>
                  <p className="ask-source">{SOURCE_LABEL[h.source] ?? h.source}</p>
                </article>
              ))}
            </>
          )}
        </div>
      </section>

      <div className="ask-controls">
        {canSpeak && (
          <label className="aloud" data-on={readAloud || undefined}>
            <input type="checkbox" aria-label="Read answers aloud" checked={readAloud} onChange={(e) => changeReadAloud(e.target.checked)} />
            <span aria-hidden="true">{readAloud ? 'Reading aloud' : 'Read aloud'}</span>
          </label>
        )}
        <div className="ask-chips" role="group" aria-label="Suggested questions">
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" className="chip" disabled={busy} onClick={() => ask(s)}>
              {s}
            </button>
          ))}
        </div>
        <form
          className="ask-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
        >
          <label htmlFor="question" className="sr-only">
            Your question
          </label>
          <input
            id="question"
            type="text"
            className="ask-input"
            value={question}
            maxLength={300}
            placeholder={listening ? 'Listening…' : 'Ask about this match'}
            onChange={(e) => setQuestion(e.target.value)}
            autoComplete="off"
            enterKeyHint="send"
            aria-describedby={error ? 'ask-error' : undefined}
            aria-invalid={error ? 'true' : undefined}
          />
          {Recognition && (
            <button type="button" className="ask-mic" data-on={listening || undefined} aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Speak your question'} onClick={toggleListening} disabled={busy}>
              <MicIcon />
            </button>
          )}
          <button type="submit" className="ask-go" disabled={busy}>
            {busy ? 'Asking…' : 'Ask'}
          </button>
        </form>
        {/* Announces that the microphone is on, politely, without moving focus. */}
        <p className="sr-only" role="status">
          {listening ? 'Listening… ask your question now.' : ''}
        </p>
        {error && (
          <p id="ask-error" className="ask-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </>
  );
}
