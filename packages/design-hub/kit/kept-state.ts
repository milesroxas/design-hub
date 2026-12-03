import { useEffect, useState } from 'react';

// State a prototype keeps for itself, outside the URL and the dials: a step,
// a scenario picked on the page, an open card. A review comment carries every
// value registered here and sets them back when someone opens the comment, so
// they see what the commenter saw. Values must survive JSON (numbers, strings,
// booleans, null, plain arrays and objects); anything else is left out.

type Kept = { get: () => unknown; set: (value: unknown) => void };

const kept = new Map<string, Kept>();

/**
 * Registers state a module store keeps, under a name unique on the page.
 * Returns the way to unregister it. In a component, use useKeptState.
 */
export function keepState<T>(name: string, get: () => T, set: (value: T) => void): () => void {
  const entry: Kept = { get, set: set as (value: unknown) => void };
  kept.set(name, entry);
  return () => {
    if (kept.get(name) === entry) kept.delete(name);
  };
}

/** useState that a review comment carries: opening the comment sets it back. `name` is unique on the page. */
export function useKeptState<T>(name: string, initial: T | (() => T)) {
  const [value, setValue] = useState(initial);
  useEffect(() => keepState(name, () => value, setValue), [name, value]);
  return [value, setValue] as const;
}

/** A JSON copy of the value, or undefined when JSON cannot hold it. */
function jsonCopy(value: unknown): unknown {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Every registered value that JSON can hold, by name. */
export function snapshotKeptState(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, entry] of kept) {
    const value = jsonCopy(entry.get());
    if (value !== undefined) out[name] = value;
  }
  return out;
}

/** Sets each named value; returns the names this page has not registered. */
export function restoreKeptState(snapshot: Record<string, unknown>): string[] {
  const missing: string[] = [];
  for (const [name, value] of Object.entries(snapshot)) {
    const entry = kept.get(name);
    if (entry) entry.set(value);
    else missing.push(name);
  }
  return missing;
}
