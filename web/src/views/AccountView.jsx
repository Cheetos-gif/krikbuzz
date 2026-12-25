import { useState } from 'react';
import { Field } from '../components/ui.jsx';

export function AccountView({ auth, authStore, onDone }) {
  const { user } = auth;
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);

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
      onDone();
    } catch (err) {
      setFormError(
        err.status === 401 ? 'That email and password do not match.' : err.status === 409 ? 'That email is already registered. Try signing in.' : err.message,
      );
    } finally {
      setBusy(false);
    }
  }

  if (user) {
    return (
      <>
        <h1 className="view-title">Your account</h1>
        <section className="card">
          <p>
            Signed in as <strong>{user.name}</strong> <span className="muted">({user.email})</span>
          </p>
          {user.role === 'admin' && <p className="badge">Admin</p>}
          <button type="button" className="btn secondary" onClick={authStore.logout}>
            Sign out
          </button>
        </section>
      </>
    );
  }

  return (
    <>
      <h1 className="view-title">{mode === 'login' ? 'Sign in' : 'Create your account'}</h1>
      <form className="card" onSubmit={submit} noValidate>
        {mode === 'signup' && <Field id="name" label="Name" value={form.name} onChange={update('name')} error={errors.name} autoComplete="name" required aria-required="true" />}
        <Field id="email" label="Email" type="email" value={form.email} onChange={update('email')} error={errors.email} autoComplete="email" required aria-required="true" />
        <Field
          id="password"
          label="Password"
          type="password"
          value={form.password}
          onChange={update('password')}
          error={errors.password}
          hint={mode === 'signup' ? 'At least 6 characters.' : undefined}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          required
          aria-required="true"
        />
        {formError && (
          <p className="error" role="alert">
            {formError}
          </p>
        )}
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
        </button>
        <p className="muted">
          {mode === 'login' ? 'New here? ' : 'Already have an account? '}
          <button
            type="button"
            className="chip"
            onClick={() => {
              setMode(mode === 'login' ? 'signup' : 'login');
              setErrors({});
              setFormError(null);
            }}
          >
            {mode === 'login' ? 'Create an account' : 'Sign in instead'}
          </button>
        </p>
      </form>
    </>
  );
}
