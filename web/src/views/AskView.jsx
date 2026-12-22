import { useState } from 'react';
import { api, matchPath } from '../lib/api.js';

const SUGGESTIONS = ["What's the score?", 'Who is the top scorer?', 'Who is the best bowler?', 'What happened on the last ball?', 'What is the run rate?'];

const SOURCE_LABEL = {
  direct: 'From the match data',
  ai: 'AI, checked against the data',
  refusal: 'Not in the match data',
  fallback: 'AI unavailable',
};

export function AskView({ auth }) {
  const { token } = auth;
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]); // newest first
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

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
    } catch (err) {
      setError(err.status === 429 ? 'You are asking too fast. Wait a few seconds and try again.' : err.message);
    } finally {
      setBusy(false);
    }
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
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Asking…' : 'Ask'}
        </button>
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
