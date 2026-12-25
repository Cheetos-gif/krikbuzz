import { useEffect, useRef, useState } from 'react';
import { api, matchPath } from '../lib/api.js';
import { createVoiceInput, speak as speakAloud, speechErrorText, speechSupport } from '../lib/speech.js';

const SUGGESTIONS = ["What's the score?", 'Who is the top scorer?', 'Who is the best bowler?', 'What happened on the last ball?', 'What is the run rate?'];

const SOURCE_LABEL = {
  direct: 'From the match data',
  ai: 'AI, checked against the data',
  refusal: 'Not in the match data',
  fallback: 'AI unavailable',
};

// `speech` can be replaced in tests; in the browser it is the real thing.
export function AskView({ auth, speech = { ...speechSupport(), speak: speakAloud } }) {
  const { token } = auth;
  const { Recognition, canSpeak } = speech;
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

  return (
    <>
      <h1 className="view-title">Ask the match</h1>
      <form
        className="card"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
      >
        <div className="field">
          <label htmlFor="question">Your question</label>
          <input
            id="question"
            type="text"
            value={question}
            maxLength={300}
            onChange={(e) => setQuestion(e.target.value)}
            autoComplete="off"
            aria-describedby={['ask-hint', error && 'ask-error'].filter(Boolean).join(' ')}
            aria-invalid={error ? 'true' : undefined}
          />
          <span id="ask-hint" className="small muted">
            Answers come only from this match's data. Anything else is refused, and numbers are never invented.
          </span>
          {error && (
            <span id="ask-error" className="error" role="alert">
              {error}
            </span>
          )}
        </div>
        <div className="row">
          <button type="submit" className="btn" disabled={busy}>
            {busy ? 'Asking…' : 'Ask'}
          </button>
          {Recognition && (
            <button type="button" className="btn secondary" aria-pressed={listening} onClick={toggleListening} disabled={busy}>
              {listening ? 'Stop listening' : 'Speak your question'}
            </button>
          )}
        </div>
        {/* Announces that the microphone is on, politely, without moving focus. */}
        <p className="small muted" role="status">
          {listening ? 'Listening… ask your question now.' : ''}
        </p>
        {canSpeak && (
          <label className="row small">
            <input type="checkbox" checked={readAloud} onChange={(e) => changeReadAloud(e.target.checked)} />
            Read answers aloud
          </label>
        )}
        <div className="chips" role="group" aria-label="Suggested questions">
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" className="chip" disabled={busy} onClick={() => ask(s)}>
              {s}
            </button>
          ))}
        </div>
      </form>

      <section aria-labelledby="answers-h" className="qa">
        <h2 id="answers-h" className="sr-only">
          Answers
        </h2>
        {/* One polite region: a new answer is announced when it is added, without moving focus. */}
        <div role="log" aria-live="polite" aria-relevant="additions">
          {history.length === 0 ? (
            <p className="muted">Ask about the score, the top scorer, the best bowler or the last ball.</p>
          ) : (
            history.map((h) => (
              <article key={h.id} className="qa card">
                <p className="muted small">{h.question}</p>
                <p className="answer" data-source={h.source}>
                  {h.answer}
                </p>
                <p className="small muted">{SOURCE_LABEL[h.source] ?? h.source}</p>
              </article>
            ))
          )}
        </div>
      </section>
    </>
  );
}
