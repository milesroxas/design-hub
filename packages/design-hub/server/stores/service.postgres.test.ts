// The service suite (core/review/service.test.ts), every test of it, on
// Postgres: each test's store a new table in the embedded one, through the
// adapter's own SQL.
import { runSuiteOn } from '../../core/review/suite-kv.ts';
import { pgliteKV } from './pglite.ts';

runSuiteOn(pgliteKV);
await import('../../core/review/service.test.ts');
