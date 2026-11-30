// The gate suite (gate.test.ts), every test of it, on Postgres: the embedded
// one, reached as the site reaches a Postgres store, from DATABASE_URL.
import { onPostgres } from '../server/stores/backends.ts';

onPostgres();
await import('./gate.test.ts');
