import { useEffect, useRef, useState } from 'react';
import { Mascot } from '../components/Mascot.jsx';
import { Field } from '../components/ui.jsx';
import { useVisualViewport } from '../lib/useVisualViewport.js';

// The artwork is drawn 380px tall. When the screen is short (a small phone, or the keyboard is open) it shrinks to the
// room that is left, so the form never has to scroll to be reached. Measured with one ResizeObserver, no scroll events.
function useArtScale(ref) {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setScale(Math.max(0.3, Math.min(1, entry.contentRect.height / 380))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return scale;
}

const escapeToClose = (onClose) => (e) => {
  if (e.key === 'Escape') {
    e.stopPropagation();
    onClose();
  }
};

// Put the keyboard on the first control when the screen opens (after the app has moved focus to the page).
function useFocusOnOpen(ref) {
  useEffect(() => {
    const id = requestAnimationFrame(() => ref.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [ref]);
}

// Tab and Shift+Tab stay inside the sheet: it is a dialog, and the page behind it is not reachable.
const trapTab = (container) => (e) => {
  if (e.key !== 'Tab') return;
  const items = [...container.current.querySelectorAll('button:not([tabindex="-1"])')];
  const first = items[0];
  const last = items.at(-1);
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
};

// Signed in: a sheet with who you are and Sign out, over the screen you came from.
function AccountSheet({ user, authStore, onDone }) {
  const sheet = useRef(null);
  const closeRef = useRef(null);
  useFocusOnOpen(closeRef);
  return (
    <div className="account-wrap" onKeyDown={escapeToClose(onDone)}>
      <button type="button" className="account-backdrop" aria-label="Close" onClick={onDone} tabIndex={-1} />
      <section ref={sheet} className="account-sheet on-light" role="dialog" aria-modal="true" aria-labelledby="account-h" onKeyDown={trapTab(sheet)}>
        <div className="sheet-head">
          <h1 id="account-h">Your account</h1>
          <button ref={closeRef} type="button" className="btn close" onClick={onDone}>
            Close
          </button>
        </div>
        <p className="account-who">
          Signed in as <strong>{user.name}</strong>
        </p>
        <p className="muted">{user.email}</p>
        {user.role === 'admin' && <p className="tag account-admin">Admin</p>}
        <button
          type="button"
          className="auth-submit"
          onClick={() => {
            authStore.logout();
            onDone();
          }}
        >
          Sign out
        </button>
      </section>
    </div>
  );
}

// `onDone`: the fan is finished here (signed in, signed out or closed). The app takes them back to the screen they came
// from, with everything on it as they left it.
function SignIn({ authStore, onDone, onSignedIn, modeHint, openKey }) {
  const [mode, setMode] = useState(modeHint === 'signup' ? 'signup' : 'login');
  // Opened from the home page's Create account (or Sign in): show that mode each time the screen is opened.
  useEffect(() => {
    if (modeHint) setMode(modeHint === 'signup' ? 'signup' : 'login');
  }, [modeHint, openKey]);
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const artRef = useRef(null);
  const scale = useArtScale(artRef);
  const closeRef = useRef(null);
  useFocusOnOpen(closeRef);
  useVisualViewport(); // with the keyboard open the screen is shorter: the artwork shrinks, the form stays

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  function validate() {
    const next = {};
    if (mode === 'signup' && !form.name.trim()) next.name = 'Enter your name.';
    if (!/^[^\s@]+@[^\s@]+$/.test(form.email.trim())) next.email = 'Enter a valid email address.';
    // Only a NEW password has a minimum. Signing in accepts whatever the account already has: accounts made when the
    // minimum was 4 characters must still be able to log in.
    if (mode === 'signup' && form.password.length < 6) next.password = 'Use at least 6 characters.';
    if (mode === 'login' && form.password.length === 0) next.password = 'Enter your password.';
    return next;
  }

  async function submit(e) {
    e.preventDefault();
    setFormError(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) {
      // Move focus to the first problem, so keyboard and screen-reader users land on it.
      requestAnimationFrame(() => document.getElementById(Object.keys(found)[0])?.focus());
      return;
    }
    setBusy(true);
    try {
      if (mode === 'login') await authStore.login(form.email.trim(), form.password);
      else await authStore.signup(form.name.trim(), form.email.trim(), form.password);
      onSignedIn();
    } catch (err) {
      setFormError(
        err.status === 401 ? 'That email and password do not match.' : err.status === 409 ? 'That email is already registered. Try signing in.' : err.message,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth" data-mode={mode} style={{ '--art': scale }} onKeyDown={escapeToClose(onDone)}>
      <h1 className="sr-only">{mode === 'login' ? 'Sign in to Krikbuzz Live' : 'Create your Krikbuzz Live account'}</h1>
      <button ref={closeRef} type="button" className="auth-close" onClick={onDone}>
        Close
      </button>
      <div className="auth-art" ref={artRef}>
        <Mascot mode={mode} />
      </div>
      <form className="auth-form on-light" onSubmit={submit} noValidate>
        <div className="auth-switch" role="radiogroup" aria-label="Sign in or create an account">
          {[
            ['login', 'Sign in'],
            ['signup', 'Create account'],
          ].map(([value, label]) => (
            <label key={value}>
              <input
                type="radio"
                name="auth-mode"
                value={value}
                checked={mode === value}
                onChange={() => {
                  setMode(value);
                  setErrors({});
                  setFormError(null);
                }}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        {mode === 'signup' && (
          <Field id="name" label="Name" type="text" placeholder="What fans will see" value={form.name} onChange={update('name')} error={errors.name} autoComplete="name" required aria-required="true" />
        )}
        <Field id="email" label="Email" type="email" placeholder="you@example.com" value={form.email} onChange={update('email')} error={errors.email} autoComplete="email" required aria-required="true" />
        <Field
          id="password"
          label="Password"
          type="password"
          placeholder={mode === 'signup' ? 'At least 6 characters' : undefined}
          value={form.password}
          onChange={update('password')}
          error={errors.password}
          hint={mode === 'signup' ? 'At least 6 characters.' : undefined}
          hintHidden
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          required
          aria-required="true"
        />
        {formError && (
          <p className="error" role="alert">
            {formError}
          </p>
        )}
        <button type="submit" className="auth-submit" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
        </button>
      </form>
    </div>
  );
}

// `onSignedIn`: after a successful sign in or sign up (defaults to `onDone`). `modeHint`: 'login' or 'signup', when the fan came from
// a button that names a mode; `openKey` changes each time the screen is opened.
export function AccountView({ auth, authStore, onDone, onSignedIn = onDone, modeHint, openKey }) {
  return auth.user ? (
    <AccountSheet user={auth.user} authStore={authStore} onDone={onDone} />
  ) : (
    <SignIn authStore={authStore} onDone={onDone} onSignedIn={onSignedIn} modeHint={modeHint} openKey={openKey} />
  );
}
