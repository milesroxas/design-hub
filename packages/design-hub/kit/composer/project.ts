// The composer's files in the project, through the dev server (vite/composer.ts).
import { COMPOSER_PATH, type Composition, type Saved } from '../../core/composer/saved.ts';

const at = (prototype: string, asked: Record<string, string> = {}) =>
  `${COMPOSER_PATH}?${new URLSearchParams({ prototype, ...asked })}`;

async function answer<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (response.ok && body) return body;
  throw Object.assign(new Error(body?.error ?? 'The project did not answer. Is pnpm dev running?'), {
    status: response.status,
  });
}

export const listSaved = async (prototype: string) =>
  (await answer<{ saved: Saved[] }>(await fetch(at(prototype)))).saved;

export const readSaved = async (prototype: string, page: string) =>
  answer<{ composition: Composition; hash: string }>(await fetch(at(prototype, { page })));

/** `from` is the hash of the file this page was last read or written as. */
export const writeSaved = async (prototype: string, page: string, from: string, composition: Composition) =>
  answer<{ hash: string }>(
    await fetch(at(prototype, { page, from }), { method: 'PUT', body: JSON.stringify(composition) }),
  );

export const keepFile = async (prototype: string, file: string, blob: Blob) =>
  answer<object>(await fetch(at(prototype, { file }), { method: 'PUT', body: blob }));

export async function readFile(prototype: string, file: string): Promise<Blob> {
  const response = await fetch(at(prototype, { file }));
  return response.ok ? response.blob() : answer<Blob>(response);
}
