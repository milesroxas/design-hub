// The website's media, and the files added here, to put on the page.
import { useEffect, useRef, useState } from 'react';
import { uploadsOf } from '../../core/composer/handoff.ts';
import type { Media, MediaPage } from '../../core/composer/protocol.ts';
import type { MediaRef } from '../../core/composer/site.ts';
import { Button } from '../ui/Button';
import { ask } from './link';
import { actions, addFiles, learned, useStore, workOf } from './store';

export function Thumb({ media }: { media: Media }) {
  return media.kind === 'video' && !media.poster ? (
    <video src={media.src} muted playsInline preload="metadata" />
  ) : (
    <img src={media.poster ?? media.src} alt="" loading="lazy" draggable={false} />
  );
}

function Shot({
  media,
  mediaRef,
  onPick,
}: {
  media: Media;
  mediaRef: MediaRef;
  onPick: (ref: MediaRef) => void;
}) {
  return (
    <button
      type="button"
      className="shot"
      title={media.alt || media.name}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'copyMove';
        e.dataTransfer.setData('text/plain', media.name);
        actions.startDrag({ kind: 'media', ref: mediaRef });
      }}
      onDragEnd={() => actions.startDrag(null)}
      onClick={() => onPick(mediaRef)}
    >
      <Thumb media={media} />
      <span>{media.name}</span>
      {media.kind === 'video' ? <em>Video</em> : null}
    </button>
  );
}

/** The website's media that matches, a page of it at a time. */
function useLibrary(query: string) {
  const [found, setFound] = useState<MediaPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const page = useRef(1);
  const load = async (next: number, before: Media[]) => {
    const answer = await ask('media', { query, page: next });
    learned(answer.items);
    return { total: answer.total, items: [...before, ...answer.items] };
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: `load` is new on every render and reads only `query`
  useEffect(() => {
    let stale = false;
    page.current = 1;
    const show = (all: MediaPage | null, problem: string | null) => {
      if (stale) return;
      if (all) setFound(all);
      setError(problem);
    };
    const first = () =>
      load(1, []).then(
        (all) => show(all, null),
        (e: Error) => show(null, e.message),
      );
    const timer = setTimeout(first, query ? 200 : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query]);
  const more = async () => {
    page.current += 1;
    await load(page.current, found?.items ?? []).then(setFound, (e: Error) => setError(e.message));
  };
  return { found, error, more };
}

function Library({ onPick }: { onPick: (ref: MediaRef) => void }) {
  const [query, setQuery] = useState('');
  const { found, error, more } = useLibrary(query);
  const left = found ? found.total - found.items.length : 0;
  return (
    <section>
      <h3>On the site</h3>
      <input
        type="search"
        aria-label="Search the site's media"
        placeholder="Search by name or alt text"
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
      />
      {error ? <p className="note">{`The website could not list its media: ${error}`}</p> : null}
      {found?.items.length ? (
        <div className="shots">
          {found.items.map((m) => (
            <Shot key={m.id} media={m} mediaRef={m.id} onPick={onPick} />
          ))}
        </div>
      ) : found ? (
        <p className="note">{query ? `Nothing matches "${query}".` : 'The site has no media yet.'}</p>
      ) : null}
      {left > 0 ? (
        <Button size="sm" kind="tertiary" label={`Show more (${left} left)`} onClick={more} />
      ) : null}
    </section>
  );
}

function AddedHere({ onPick }: { onPick: (ref: MediaRef) => void }) {
  const store = useStore();
  const work = workOf(store);
  const added = Object.values(store.files);
  if (!added.length || !work) return null;
  const used = new Set(uploadsOf(work.at, work.data));
  return (
    <section>
      <h3>Added here</h3>
      <div className="shots">
        {added.map((m) => (
          <Shot key={m.name} media={m} mediaRef={{ file: m.name }} onPick={onPick} />
        ))}
      </div>
      {added
        .filter((m) => used.has(m.name))
        .map((m) => (
          <label key={m.name} className="field">
            <span>Alt text for {m.name}</span>
            <input
              value={m.alt ?? ''}
              onChange={(e) => actions.describeFile(m.name, e.currentTarget.value)}
            />
          </label>
        ))}
    </section>
  );
}

export function MediaShelf({ onPick }: { onPick: (ref: MediaRef) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="shelf">
      <input
        ref={input}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        onChange={async (e) => {
          const field = e.currentTarget;
          const [first] = await addFiles([...(field.files ?? [])]);
          field.value = '';
          if (first) onPick(first);
        }}
      />
      <Button
        size="sm"
        icon="upload-01"
        iconSize={16}
        label="Add files"
        onClick={() => input.current?.click()}
      />
      <AddedHere onPick={onPick} />
      <Library onPick={onPick} />
    </div>
  );
}
