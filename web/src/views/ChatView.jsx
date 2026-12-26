import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { api, matchPath } from '../lib/api.js';
import { MAX_MESSAGE, nearBottom, showCounter, unseenCount, unseenText } from '../lib/chat.js';
import { useLive } from '../lib/useStore.js';
import { useVisualViewport } from '../lib/useVisualViewport.js';

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// One message. memo: a new message adds a bubble and leaves the ones already there alone.
const Bubble = memo(function Bubble({ name, text, mine }) {
  return (
    <p className="bubble" data-mine={mine || undefined}>
      <b>{mine ? 'You' : name}</b> {text}
    </p>
  );
});

// The chat screen is ONE scroller: the message list fills the space between the pinned score bar and the box you type
// in, and only the list scrolls. (CSS: .panel[data-view='chat'].)
export function ChatView({ auth, live, goAccount }) {
  const chat = useLive((s) => s.chat);
  const { token, user } = auth;
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [waitUntil, setWaitUntil] = useState(0); // set by a 429 so the button waits out the limit
  const [now, setNow] = useState(Date.now());
  const [atBottom, setAtBottom] = useState(true);
  const [seenId, setSeenId] = useState(0); // the newest message the reader has actually been shown
  const logRef = useRef(null);
  const stickToBottom = useRef(true);
  const lastTop = useRef(0); // the list's own scroll position, written down as it scrolls

  // The tabs stay mounted, and a hidden element forgets how far it was scrolled. When this tab comes back (the
  // effect runs again) a reader who was part-way up the history is put back where they were.
  useEffect(() => {
    const el = logRef.current;
    if (el && !stickToBottom.current) el.scrollTop = lastTop.current;
  }, []);

  useVisualViewport(); // the box you type in stays above the on-screen keyboard

  // New messages: follow them only if the reader was already at the bottom. Otherwise leave the list alone; the
  // "New messages" pill says something arrived.
  useEffect(() => {
    const el = logRef.current;
    if (el && stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
      setSeenId(chat.at(-1)?.id ?? 0);
    }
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

  const toBottom = useCallback(() => {
    const el = logRef.current;
    if (!el) return;
    stickToBottom.current = true;
    setAtBottom(true);
    setSeenId(chat.at(-1)?.id ?? 0);
    el.scrollTo({ top: el.scrollHeight, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [chat]);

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
      stickToBottom.current = true; // you just spoke: show it
      setAtBottom(true);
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

  const unseen = atBottom ? 0 : unseenCount(chat, seenId);

  return (
    <>
      <h1 className="sr-only">Fan chat</h1>
      <div className="chat-log-wrap">
        {chat.length === 0 ? (
          <p className="chat-empty">No messages yet. Say something about the match.</p>
        ) : (
          <div
            ref={logRef}
            className="chat-log"
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            tabIndex={0}
            aria-label="Chat messages"
            onScroll={(e) => {
              const el = e.currentTarget;
              lastTop.current = el.scrollTop;
              const near = nearBottom(el);
              stickToBottom.current = near;
              setAtBottom(near);
              if (near) setSeenId(chat.at(-1)?.id ?? 0);
            }}
          >
            {chat.map((m) => (
              <Bubble key={m.id} name={m.name} text={m.text} mine={Boolean(user) && m.userId === user.id} />
            ))}
          </div>
        )}
        {unseen > 0 && (
          <button type="button" className="new-messages" onClick={toBottom}>
            {unseenText(unseen)}
          </button>
        )}
      </div>
      {error && (
        <p id="chat-error" className="chat-error" role="alert">
          {error}
          {secondsLeft > 0 && ` You can send again in ${secondsLeft}s.`}
        </p>
      )}
      {!user ? (
        <div className="chat-foot">
          <button type="button" className="chat-signin" onClick={goAccount}>
            Sign in to join the chat
          </button>
        </div>
      ) : (
        <form className="chat-foot" onSubmit={submit} noValidate>
          <label htmlFor="chat-text" className="sr-only">
            Your message
          </label>
          <input
            id="chat-text"
            type="text"
            className="chat-input"
            placeholder="Say something"
            value={text}
            maxLength={MAX_MESSAGE}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
            enterKeyHint="send"
            aria-describedby={['chat-count', error && 'chat-error'].filter(Boolean).join(' ')}
            aria-invalid={error ? 'true' : undefined}
          />
          <button type="submit" className="chat-send" disabled={busy || secondsLeft > 0}>
            {secondsLeft > 0 ? `Wait ${secondsLeft}s` : busy ? 'Sending…' : 'Send'}
          </button>
          <span id="chat-count" className="chat-count" aria-live="off" data-shown={showCounter(text.length) || undefined}>
            {showCounter(text.length) ? `${text.length}/${MAX_MESSAGE}` : ''}
          </span>
        </form>
      )}
    </>
  );
}
