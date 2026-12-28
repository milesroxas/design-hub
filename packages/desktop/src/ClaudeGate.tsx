// Shown in place of the chat when Claude Code is missing or signed out. The app holds no
// sign-in of its own: it names the command, and checks again.

import { useId, useState } from 'react';
import { type Claude, call, words } from './api.ts';
import { Check, Chevron } from './icons.tsx';

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="command">
      <code>{text}</code>
      <button
        type="button"
        className="button"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? (
          <>
            <Check /> Copied
          </>
        ) : (
          'Copy'
        )}
      </button>
    </div>
  );
}

/** Takes an API key into the Keychain. The window never reads one back. */
export function KeyForm({ onSaved }: { onSaved: () => Promise<unknown> }) {
  const [key, setKey] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const field = useId();
  return (
    <form
      className="key-form"
      onSubmit={async (event) => {
        event.preventDefault();
        setFailed(null);
        try {
          await call('key_set', { key });
          setKey('');
          await onSaved();
        } catch (why) {
          setFailed(words(why));
        }
      }}
    >
      <label htmlFor={field}>API key</label>
      <input
        id={field}
        type="password"
        value={key}
        onChange={(event) => setKey(event.target.value)}
        autoComplete="off"
        spellCheck={false}
        aria-describedby={`${field}-note`}
      />
      <p id={`${field}-note`}>Kept in this Mac’s Keychain and given only to Claude Code.</p>
      {failed && (
        <p className="gate__failed" role="alert">
          {failed}
        </p>
      )}
      <button type="submit" className="button" disabled={key.trim() === ''}>
        Save key
      </button>
    </form>
  );
}

export function ClaudeGate({ claude, onCheck }: { claude: Claude; onCheck: () => Promise<unknown> }) {
  const [checking, setChecking] = useState(false);
  // Checked, and this gate still shows: nothing changed.
  const [same, setSame] = useState(false);

  const check = async () => {
    setChecking(true);
    try {
      await onCheck();
      setSame(true);
    } finally {
      setChecking(false);
    }
  };
  const still = same && !checking && (
    <p className="gate__still" role="status">
      {claude.installed ? 'Still signed out.' : 'Claude Code is still not found.'} Run the command, then check
      again.
    </p>
  );

  if (!claude.installed) {
    return (
      <div className="gate">
        <h3>Install Claude Code first</h3>
        <p>The chat runs the Claude Code on this Mac. Paste this in Terminal, then check again.</p>
        <Command text="curl -fsSL https://claude.ai/install.sh | bash" />
        <button type="button" className="button button--primary" onClick={check} disabled={checking}>
          {checking ? 'Checking…' : 'Check again'}
        </button>
        {still}
      </div>
    );
  }
  return (
    <div className="gate">
      <h3>Sign in to Claude Code first</h3>
      <p>
        The app uses your own sign-in and never asks for it. Paste this in Terminal, sign in, then check
        again.
      </p>
      <Command text="claude auth login" />
      <button type="button" className="button button--primary" onClick={check} disabled={checking}>
        {checking ? 'Checking…' : 'Check again'}
      </button>
      {still}
      <details className="gate__key">
        <summary>
          <Chevron />
          Use an Anthropic API key instead
        </summary>
        <KeyForm onSaved={onCheck} />
      </details>
    </div>
  );
}
