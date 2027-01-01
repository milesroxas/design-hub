// Settings: how the app looks, whether it is up to date, and the Claude Code it runs. Laid out as
// Surface's: a heading, then rows with the control at the right.

import { type ReactNode, useEffect, useId, useState } from 'react';
import { version } from '../package.json';
import { type Appearance, type Claude, call, type Known, type Studio, words } from './api.ts';
import { ClaudeGate, KeyForm } from './ClaudeGate.tsx';
import { allowedWords, isStudio, placeOf } from './library.ts';
import type { Hubs } from './useHubs.ts';
import type { Updating } from './useUpdate.ts';

/** One setting: what it is, and its control at the right. */
function Setting({ name, detail, children }: { name: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="setting">
      <p>
        <span>{name}</span>
        {detail && <span role="status">{detail}</span>}
      </p>
      {children}
    </div>
  );
}

function updateWords({ newer, looked, stuck }: Updating) {
  if (stuck) return 'Quit and open the app to finish the update.';
  if (newer) return `Version ${newer.version} is ready. Restart to use it.`;
  if (looked === 'looking') return `Version ${version}. Looking for a newer one…`;
  if (looked === 'failed') return `Version ${version}. The check did not work. Look at your connection.`;
  return looked === 'newest' ? `Version ${version}, the newest` : `Version ${version}`;
}

function Updates({ updating }: { updating: Updating }) {
  return (
    <Setting name="Design Hub for Mac" detail={updateWords(updating)}>
      {updating.newer ? (
        <button
          type="button"
          className="button button--primary"
          onClick={updating.restart}
          disabled={updating.restarting}
        >
          Restart
        </button>
      ) : (
        <button
          type="button"
          className="button"
          onClick={updating.look}
          disabled={updating.looked === 'looking'}
        >
          Check for updates
        </button>
      )}
    </Setting>
  );
}

/** Each studio and project that is on an older Design Hub than npm has, with its own button. */
function Behind({ hubs, onStudio }: { hubs: Hubs; onStudio: (studio: Studio) => void }) {
  const { newest, studios, projects, at, failed, update } = hubs;
  const from = (version: string | null) => `On Design Hub ${version}. ${newest} is ready.`;
  if (hubs.behind === 0)
    return newest && <Setting name="Studios and projects" detail={`On Design Hub ${newest}, the newest`} />;
  return (
    <>
      {studios.map((s) => (
        <Setting key={s.id} name={s.name} detail={`The studio. ${from(s.version)}`}>
          <button
            type="button"
            className="button"
            aria-label={`Update ${s.name}…`}
            disabled={at !== null}
            onClick={() => onStudio(s)}
          >
            Update…
          </button>
        </Setting>
      ))}
      {projects.map((p) => {
        const name = p.client ? `${p.client} · ${p.label}` : p.label;
        return (
          <Setting
            key={p.folder}
            name={name}
            detail={at === p.folder ? `Updating to ${newest}…` : (failed[p.folder] ?? from(p.version))}
          >
            <button
              type="button"
              className="button"
              aria-label={`Update ${name}`}
              disabled={at !== null}
              onClick={() => void update([p])}
            >
              Update
            </button>
          </Setting>
        );
      })}
      {projects.length > 0 && (
        <div className="setting">
          <p>
            <span>
              An update changes the project’s package.json and lockfile. Save them to GitHub with the rest of
              its work.
            </span>
          </p>
          {projects.length > 1 && (
            <button
              type="button"
              className="button"
              disabled={at !== null}
              onClick={() => void update(projects)}
            >
              Update all {projects.length} projects
            </button>
          )}
        </div>
      )}
    </>
  );
}

function claudeWords(claude: Claude) {
  if (!claude.installed) return 'Not on this Mac';
  const stands = claude.has_key
    ? 'Uses your API key'
    : claude.signed_in
      ? 'Signed in on this Mac'
      : 'Not signed in';
  return claude.version ? `${stands}. Version ${claude.version}` : stands;
}

/** The person's own key, in place of their sign-in: added, replaced or taken away. */
function ApiKey({ claude, onRead }: { claude: Claude; onRead: () => Promise<unknown> }) {
  const [adding, setAdding] = useState(false);
  const [failed, setFailed] = useState<string>();
  const has = claude.has_key;
  const remove = async () => {
    setFailed(undefined);
    setAdding(false);
    await call('key_clear')
      .then(onRead)
      .catch((why) => setFailed(words(why)));
  };
  const saved = async () => {
    setAdding(false);
    await onRead();
  };
  return (
    <>
      <Setting
        name="API key"
        detail={
          failed ??
          (has
            ? 'In this Mac’s Keychain. Your chats are billed to it.'
            : 'None. Your chats use your Claude sign-in.')
        }
      >
        <div className="setting__acts">
          {has && (
            <button type="button" className="button" onClick={remove}>
              Remove
            </button>
          )}
          <button
            type="button"
            className="button"
            aria-expanded={adding}
            onClick={() => setAdding((had) => !had)}
          >
            {adding ? 'Cancel' : has ? 'Replace' : 'Add a key'}
          </button>
        </div>
      </Setting>
      {adding && (
        <div className="setting__more">
          <KeyForm onSaved={saved} />
        </div>
      )}
    </>
  );
}

function ClaudeCode({ claude, onRead }: { claude: Claude | null; onRead: () => Promise<unknown> }) {
  const [checking, setChecking] = useState(false);
  const ready = claude?.installed && (claude.signed_in || claude.has_key);
  const check = async () => {
    setChecking(true);
    await onRead().catch(() => null);
    setChecking(false);
  };
  return (
    <>
      <Setting name="Claude Code" detail={!claude || checking ? 'Checking…' : claudeWords(claude)}>
        {ready && (
          <button type="button" className="button" onClick={check} disabled={checking}>
            Check again
          </button>
        )}
      </Setting>
      {claude && !ready && <ClaudeGate claude={claude} onCheck={onRead} />}
      {claude && ready && <ApiKey claude={claude} onRead={onRead} />}
    </>
  );
}

const LOOKS: { value: Appearance; name: string }[] = [
  { value: 'mac', name: 'Same as Mac' },
  { value: 'light', name: 'Light' },
  { value: 'dark', name: 'Dark' },
];

function Look() {
  const [look, setLook] = useState<Appearance | null>(null);
  const [failed, setFailed] = useState<string>();
  const group = useId();
  useEffect(() => void call('appearance').then(setLook), []);
  const pick = async (to: Appearance) => {
    setLook(to);
    setFailed(undefined);
    await call('appearance_set', { appearance: to }).catch((why) => setFailed(words(why)));
  };
  return (
    <Setting name="Light or dark" detail={failed}>
      <fieldset className="segments" aria-label="Appearance">
        {LOOKS.map(({ value, name }) => (
          <label key={value} className="segments__one">
            <input
              type="radio"
              name={group}
              value={value}
              checked={look === value}
              onChange={() => void pick(value)}
            />
            {name}
          </label>
        ))}
      </fieldset>
    </Setting>
  );
}

/** What the person always allows Claude, each with the way back. Nothing allowed, nothing shown. */
function Allowed() {
  const [allowed, setAllowed] = useState<Record<string, string[]>>({});
  const [known, setKnown] = useState<Known[]>([]);
  const [failed, setFailed] = useState<string>();
  const read = () => call('allowed').then(setAllowed);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, and again after each change
  useEffect(() => {
    void read();
    void call('projects').then(setKnown);
  }, []);
  const remove = async (folder: string, rule: string) => {
    setFailed(undefined);
    await call('allowed_remove', { folder, rule })
      .then(read)
      .catch((why) => setFailed(words(why)));
  };
  const rows = Object.entries(allowed).flatMap(([folder, rules]) => rules.map((rule) => ({ folder, rule })));
  if (rows.length === 0) return null;
  const where = (folder: string) =>
    isStudio(folder) ? 'Every chat without a project' : placeOf(known, folder);
  return (
    <section>
      <h2>Always allowed</h2>
      {failed && <p role="alert">{failed}</p>}
      {rows.map(({ folder, rule }) => (
        <Setting key={`${folder} ${rule}`} name={allowedWords(rule)} detail={where(folder)}>
          <button type="button" className="button" onClick={() => void remove(folder, rule)}>
            Ask again
          </button>
        </Setting>
      ))}
    </section>
  );
}

export function Settings({
  updating,
  hubs,
  onStudio,
  claude,
  onClaude,
}: {
  updating: Updating;
  hubs: Hubs;
  /** Update this studio's site. */
  onStudio: (studio: Studio) => void;
  claude: Claude | null;
  onClaude: () => Promise<unknown>;
}) {
  // It may have been signed in or out since the app started.
  useEffect(() => void onClaude().catch(() => null), [onClaude]);
  return (
    <section className="panel" aria-label="Settings">
      <header className="bar" data-tauri-drag-region>
        <h1 className="bar__title" data-tauri-drag-region>
          Settings
        </h1>
      </header>
      <div className="settings">
        <div className="settings__in">
          <section>
            <h2>Updates</h2>
            <Updates updating={updating} />
            <Behind hubs={hubs} onStudio={onStudio} />
          </section>
          <section>
            <h2>Claude</h2>
            <ClaudeCode claude={claude} onRead={onClaude} />
          </section>
          <Allowed />
          <section>
            <h2>Appearance</h2>
            <Look />
          </section>
        </div>
      </div>
    </section>
  );
}
