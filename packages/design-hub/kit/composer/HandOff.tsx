// The composed page, to copy to whoever builds it in the CMS.
import { useState } from 'react';
import { blockMap, gapsOf, uploadsOf } from '../../core/composer/handoff.ts';
import { plural } from '../format';
import { Button, Segmented } from '../ui/Button';
import { SheetBody } from '../ui/Overlay';
import { toast } from '../ui/Toast';
import { handoffData, mediaOf, type Work } from './store';

type Tab = 'map' | 'data';

function notesOf({ at, data }: Work): string[] {
  const uploads = uploadsOf(at, data).length;
  const gaps = gapsOf(at, data).length;
  return [
    ...(uploads
      ? [`${plural(uploads, 'file')} to upload first. Each stands as UPLOAD: name until it has a media id.`]
      : []),
    ...(gaps
      ? [
          `${plural(gaps, 'thing')} still missing. The CMS refuses a block without them, or the site hides it.`,
        ]
      : []),
  ];
}

export function HandOff({ work, id }: { work: Work; id: string | number | null }) {
  const [tab, setTab] = useState<Tab>('map');
  const { slug } = work.collection;
  const text =
    tab === 'map'
      ? blockMap(work.at, work.data, { take: work.take.name, id, media: mediaOf })
      : JSON.stringify(handoffData(work), null, 2);
  const about: Record<Tab, string> = {
    map: 'The page as a table, for Claude or a person to build from.',
    data:
      id === null
        ? `What the CMS takes to create this page in ${slug}.`
        : `What the CMS takes to update ${id} in ${slug}: only the fields that changed here. Blocks keep their ids.`,
  };
  const notes = notesOf(work);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast(tab === 'map' ? 'Block map copied.' : 'CMS data copied.');
    } catch {
      toast('The browser blocked the clipboard. Select the text and copy it.');
    }
  };
  return (
    <SheetBody>
      <div className="handoff">
        <div className="handoff-bar">
          <Segmented<Tab>
            label="Hand-off format"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'map', label: 'Block map' },
              { value: 'data', label: 'CMS data' },
            ]}
          />
          <Button kind="primary" label="Copy" onClick={copy} />
        </div>
        <p className="note">{about[tab]}</p>
        {notes.length ? (
          <ul className="problems">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        ) : null}
        <textarea readOnly aria-label={tab === 'map' ? 'Block map' : 'CMS data'} value={text} rows={24} />
      </div>
    </SheetBody>
  );
}
