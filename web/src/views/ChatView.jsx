import { useEffect, useRef, useState } from 'react';
import { api, matchPath } from '../lib/api.js';
import { useLive } from '../lib/useStore.js';

const MAX = 280;

export function ChatView({ auth, live, goAccount }) {
  const chat = useLive((s) => s.chat);
  const { token, user } = auth;
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [waitUntil, setWaitUntil] = useState(0); // set by a 429 so the button waits out the limit
  const [now, setNow] = useState(Date.now());
  const logRef = useRef(null);
  const stickToBottom = useRef(true);
  const lastTop = useRef(0); // the list's own scroll position, written down as it scrolls

  // The tabs stay mounted, and a hidden element forgets how far it was scrolled. When this tab comes back (the
  // effect runs again) a reader who was part-way up the history is put back where they were.
  useEffect(() => {
    const el = logRef.current;
    if (el && !stickToBottom.current) el.scrollTop = lastTop.current;
  }, []);

  // Keep the newest message in view, but only if the reader was already at the bottom.
  useEffect(() => {
    const el = logRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [chat]);

  useEffect(() => {
    if (waitUntil <= Date.now()) return undefined;
    const id = setInterval(() => setNow(Date.now()), 500);
    const stop = setTimeout(() => clearInterval(id), waitUntil - Date.now() + 600);
    return () => {
      clearInterval(id);
      clearTimeout(stop);
    };
  }, [waitUntil]);

  const secondsLeft = Math.max(0, Math.ceil((waitUntil - now) / 1000));

  async function submit(e) {
    e.preventDefault();
    const body = text.trim();
    if (!body) {
      setError('Type a message first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { message } = await api(matchPath('/chat'), { method: 'POST', token, body: { text: body } });
      live.addChat(message);
      setText('');
    } catch (err) {
      if (err.status === 429) {
        setWaitUntil(Date.now() + (err.body?.retryAfterMs ?? 5000));
        setNow(Date.now());
        setError('You are sending messages too fast.');
      } else if (err.status === 422) {
        setError(`Your message was blocked${err.body?.reason ? `: ${err.body.reason}` : ''}. Please keep it friendly.`);
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="view-title">Fan chat</h1>
      <section className="card" aria-labelledby="chat-h">
        <h2 id="chat-h" className="sr-only">
          Messages
        </h2>
        {chat.length === 0 ? (
          <p className="muted">No messages yet. Say something about the match.</p>
        ) : (
          <div
            ref={logRef}
            className="log"
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            tabIndex={0}
            aria-label="Chat messages"
            onScroll={(e) => {
              const el = e.currentTarget;
              lastTop.current = el.scrollTop;
              stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
          >
            {chat.map((m) => (
              <p className="msg" key={m.id}>
                <b>{m.name}</b> {m.text}
              </p>
            ))}
          </div>
        )}
      </section>
      {!user ? (
        <section className="card">
          <p>Sign in to join the chat.</p>
          <button type="button" className="btn" onClick={goAccount}>
            Sign in or create an account
          </button>
        </section>
      ) : (
        <form className="card" onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="chat-text">Your message</label>
            <input
              id="chat-text"
              type="text"
              value={text}
              maxLength={MAX}
              onChange={(e) => setText(e.target.value)}
              autoComplete="off"
              aria-describedby={['chat-count', error && 'chat-error'].filter(Boolean).join(' ')}
              aria-invalid={error ? 'true' : undefined}
            />
            <span id="chat-count" className="small muted">
              {text.length}/{MAX}
            </span>
            {error && (
              <span id="chat-error" className="error" role="alert">
                {error}
                {secondsLeft > 0 && ` You can send again in ${secondsLeft}s.`}
              </span>
            )}
          </div>
          <button type="submit" className="btn" disabled={busy || secondsLeft > 0}>
            {secondsLeft > 0 ? `Wait ${secondsLeft}s` : busy ? 'Sending…' : 'Send'}
          </button>
          <p className="small muted">Up to 5 messages every 10 seconds. Abuse is blocked automatically.</p>
        </form>
      )}
    </>
  );
}
