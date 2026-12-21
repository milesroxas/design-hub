// The app's one window: Claude Code's state first, then the projects, then the open project.

import { useCallback, useEffect, useRef, useState } from 'react';
import { type Claude, call, type Known, type OpenError, type Opened, on, update, words } from './api.ts';
import { Close } from './icons.tsx';
import { Projects } from './Projects.tsx';
import { Workspace } from './Workspace.tsx';

type Opening = { folder: string; step: string } | null;

export function App() {
  const [claude, setClaude] = useState<Claude | null>(null);
  const [known, setKnown] = useState<Known[] | null>(null);
  const [opening, setOpening] = useState<Opening>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [refused, setRefused] = useState<{ folder: string; why: OpenError } | null>(null);
  const [newer, setNewer] = useState<{ version: string; restart: () => Promise<void> } | null>(null);

  const readClaude = useCallback(() => call('claude_state').then(setClaude), []);
  const readKnown = useCallback(() => call('projects').then(setKnown), []);

  useEffect(() => {
    readClaude();
    readKnown();
    update().then(setNewer);
  }, [readClaude, readKnown]);

  useEffect(() => on('open://progress', (step) => setOpening((o) => (o ? { ...o, step } : o))), []);

  const open = useCallback(async (folder: string) => {
    setRefused(null);
    setOpening({ folder, step: 'Opening the project' });
    try {
      setOpened(await call('open_project', { folder }));
    } catch (why) {
      const known = typeof why === 'object' && why !== null && 'why' in why;
      setRefused({ folder, why: known ? (why as OpenError) : { why: 'failed', message: words(why) } });
    } finally {
      setOpening(null);
    }
  }, []);

  const upgrade = useCallback(
    async (folder: string) => {
      setRefused(null);
      setOpening({ folder, step: 'Updating Design Hub in the project' });
      try {
        await call('upgrade_project', { folder });
      } catch (why) {
        const known = typeof why === 'object' && why !== null && 'why' in why;
        setRefused({ folder, why: known ? (why as OpenError) : { why: 'failed', message: words(why) } });
        setOpening(null);
        return;
      }
      await open(folder);
    },
    [open],
  );

  // Started with a folder: open it at once, and only once.
  const launched = useRef(false);
  useEffect(() => {
    if (launched.current) return;
    launched.current = true;
    call('launch_folder').then((folder) => {
      if (folder) open(folder);
    });
  }, [open]);

  const close = useCallback(async () => {
    await call('close_project');
    setOpened(null);
    readKnown();
  }, [readKnown]);

  const notice = newer && (
    <div className="update" role="status">
      <span>Design Hub {newer.version} is installed.</span>
      <button type="button" className="button button--small" onClick={() => newer.restart()}>
        Restart to use it
      </button>
      <button
        type="button"
        className="icon-button"
        onClick={() => setNewer(null)}
        aria-label="Later"
        data-tip="Later"
        data-tip-side="top"
        data-tip-align="end"
      >
        <Close />
      </button>
    </div>
  );

  if (opened) {
    return (
      <>
        <Workspace project={opened} claude={claude} onClaude={readClaude} onClose={close} />
        {notice}
      </>
    );
  }
  return (
    <>
      <Projects
        known={known}
        opening={opening}
        refused={refused}
        onOpen={open}
        onUpgrade={upgrade}
        onDismiss={() => setRefused(null)}
        onForget={async (folder) => {
          await call('forget_project', { folder });
          readKnown();
        }}
      />
      {notice}
    </>
  );
}
