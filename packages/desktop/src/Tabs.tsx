// Two or more panels in one place: the names over them, with the arrow keys between.

type Tab<Id extends string> = { id: Id; label: string };

export function Tabs<Id extends string>({
  label,
  tabs,
  tab,
  onTab,
}: {
  label: string;
  tabs: readonly Tab<Id>[];
  tab: Id;
  onTab: (id: Id) => void;
}) {
  return (
    <div className="segments" role="tablist" aria-label={label}>
      {tabs.map((one, n) => (
        <button
          key={one.id}
          type="button"
          role="tab"
          id={`tab-${one.id}`}
          aria-selected={tab === one.id}
          aria-controls={`panel-${one.id}`}
          tabIndex={tab === one.id ? 0 : -1}
          className="segments__one"
          onClick={() => onTab(one.id)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            const next = tabs[(n + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
            onTab(next.id);
            document.getElementById(`tab-${next.id}`)?.focus();
          }}
        >
          {one.label}
        </button>
      ))}
    </div>
  );
}
