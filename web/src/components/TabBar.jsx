// The four tabs as a floating pill with a lime marker that slides to the active one. Text only.
// `view` can be "account", which is not a tab: then no tab is marked and the lime marker is hidden.
export const TABS = [
  { id: 'match', label: 'Match' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
];

// `inert`: set while the Account screen covers the page, so the keyboard cannot reach tabs hidden behind it.
export function TabBar({ view, onSelect, inert = false }) {
  const index = TABS.findIndex((t) => t.id === view);
  return (
    <>
      <div className="tabfade" aria-hidden="true" />
      <nav className="tabbar" aria-label="Sections" inert={inert} style={{ '--tab': Math.max(index, 0) }} data-idle={index < 0 ? '' : undefined}>
        <span className="tabbar-pill" aria-hidden="true" />
        {TABS.map((t) => (
          <button key={t.id} type="button" className="tab" aria-current={view === t.id ? 'page' : undefined} onClick={() => onSelect(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
    </>
  );
}
