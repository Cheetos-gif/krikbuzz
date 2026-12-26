// Small presentational pieces shared by the views. No state, no data fetching.
import { badgeFor } from '../lib/connection.js';

// role="status" announces a change in connection state politely, without stealing focus.
// `everLive` is false until the app has been live once, so the first wait reads "Connecting", not "Reconnecting".
export function ConnectionBadge({ status, everLive = true }) {
  const { tone, label } = badgeFor(status, everLive);
  return (
    <span className="badge" data-tone={tone} role="status">
      {label}
    </span>
  );
}

export function Skeleton({ lines = 3, label = 'Loading' }) {
  return (
    <div className="card" role="status" aria-busy="true">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton" aria-hidden="true" style={{ height: i === 0 ? 44 : 18, width: i === 0 ? '60%' : `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

export function ErrorState({ title = "Can't reach the match", message, onRetry }) {
  return (
    <div className="card error-state" role="alert">
      <h2>{title}</h2>
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="btn" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, children }) {
  return (
    <div className="card light empty on-light">
      <strong>{title}</strong>
      {children && <p className="muted">{children}</p>}
    </div>
  );
}

// A form field with its label wired to the input, and any error wired to it with aria-describedby, so a
// screen reader says "Email, required, invalid entry, <the error>".
// `hintHidden`: the hint is still read out with the field (aria-describedby) but not drawn, for a design that shows
// the same words as the placeholder.
export function Field({ id, label, error, hint, hintHidden = false, ...inputProps }) {
  const errId = `${id}-error`;
  const hintId = `${id}-hint`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={[error && errId, hint && hintId].filter(Boolean).join(' ') || undefined}
        {...inputProps}
      />
      {hint && (
        <span id={hintId} className={hintHidden ? 'sr-only' : 'muted small'}>
          {hint}
        </span>
      )}
      {error && (
        <span id={errId} className="error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
