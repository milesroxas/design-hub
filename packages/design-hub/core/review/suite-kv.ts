// The store the service suite (service.test.ts) runs on: the memory store,
// unless a test file picks another before it loads the suite, as
// server/stores/service.postgres.test.ts picks Postgres. One signature for
// both: the records to start with, and what to call after each write.
import { type KV, memoryKV, type Snapshot } from './store.ts';

type Make = (initial?: Snapshot, onChange?: (s: Snapshot) => void) => KV;

let make: Make = memoryKV;

/** A new store for one test, holding `initial`. */
export const suiteKV: Make = (initial, onChange) => make(initial, onChange);

/** For a test file that runs the service suite on another store: call before the suite loads. */
export function runSuiteOn(other: Make): void {
  make = other;
}
