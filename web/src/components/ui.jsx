// Small presentational pieces shared by the views. No state, no data fetching.

const STATUS = {
  live: { tone: 'live', label: 'Live' },
  loading: { tone: 'wait', label: 'Connecting…' },
  reconnecting: { tone: 'wait', label: 'Reconnecting…' },
  offline: { tone: 'bad', label: 'Offline' },
  error: { tone: 'bad', label: 'Cannot connect' },
};

// role="status" announces a change in connection state politely, without stealing focus.
export function ConnectionBadge({ status }) {
  const { tone, label } = STATUS[status] ?? STATUS.error;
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

export function ErrorState({ message, onRetry }) {
  return (
    <div className="card error-state" role="alert">
      <p className="error">{message}</p>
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
    <div className="card empty">
      <p>
        <strong>{title}</strong>
      </p>
      {children && <p className="muted">{children}</p>}
    </div>
  );
}

// A form field with its label wired to the input, and any error wired to it with aria-describedby, so a
// screen reader says "Email, required, invalid entry, <the error>".
export function Field({ id, label, error, hint, ...inputProps }) {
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
        <span id={hintId} className="muted small">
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

export const Icon = {
  match: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  predict: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />
    </svg>
  ),
  chat: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M21 12a8 8 0 0 1-11.5 7.2L3 21l1.8-6.5A8 8 0 1 1 21 12z" />
    </svg>
  ),
  ask: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01" />
    </svg>
  ),
};
