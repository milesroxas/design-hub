// A list's filters, as the index draws them (index.css, .ix-chips): a Filter
// menu of facets, each value a check, and a chip for each facet in use that
// removes it. The index narrows its milestones by them; the studio page
// narrows a project's prototypes the same way.
import { Icon } from '@kit/Icon';
import { useMenu } from '@kit/ui';

/** What is picked, by facet: an empty list is no filter on that facet. */
export type Filters<K extends string = string> = Record<K, string[]>;

/** One thing a list can be narrowed by, and its values as [value, label]. */
export type Facet<K extends string = string> = { key: K; label: string; values: [string, string][] };

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Whether an item passes every facet in use, `of` naming its value for each. */
export const matches = <K extends string>(filters: Filters<K>, of: (key: K) => string) =>
  (Object.keys(filters) as K[]).every((k) => !filters[k].length || filters[k].includes(of(k)));

/** Whether any facet narrows the list. */
export const filtering = (filters: Filters) => Object.values<string[]>(filters).some((v) => v.length > 0);

export function useFilterMenu<K extends string>(
  facets: Facet<K>[],
  filters: Filters<K>,
  onFilters: (f: Filters<K>) => void,
) {
  return useMenu({
    sheet: true,
    label: 'Filter',
    align: 'end',
    width: 220,
    items: facets.flatMap((f) => [
      { heading: f.label },
      ...f.values.map(([value, label]) => ({
        label,
        checked: filters[f.key].includes(value),
        onClick: () => onFilters({ ...filters, [f.key]: toggle(filters[f.key], value) }),
      })),
    ]),
  });
}

/** Each filter in use, as a chip that removes it, and Clear for all of them. */
export function Chips<K extends string>({
  facets,
  filters,
  onFilters,
  onClear,
}: {
  facets: Facet<K>[];
  filters: Filters<K>;
  onFilters: (f: Filters<K>) => void;
  onClear: () => void;
}) {
  const active = facets.filter((f) => filters[f.key].length);
  if (!active.length) return null;
  const labelOf = (f: Facet<K>, v: string) => f.values.find(([value]) => value === v)?.[1] ?? v;
  return (
    <div className="ix-chips">
      {active.map((f) => (
        <span key={f.key} className="ix-chip">
          <span className="ix-chip-facet">{f.label}</span>
          {filters[f.key].map((v) => labelOf(f, v)).join(', ')}
          <button
            type="button"
            className="ix-chip-x"
            aria-label={`Remove the ${f.label.toLowerCase()} filter`}
            onClick={() => onFilters({ ...filters, [f.key]: [] })}
          >
            <Icon name="x-close" size={14} />
          </button>
        </span>
      ))}
      <button type="button" className="ix-chips-clear" onClick={onClear}>
        Clear
      </button>
    </div>
  );
}
