// A picture Claude took of a prototype, as a row of the chat: it opens in the Mac's own app for
// pictures. The row is here from when Claude asks for the picture, so nothing moves when it comes.

import { type ReactNode, useState } from 'react';
import { fileSrc, type Shown } from './api.ts';
import { Folder, Image } from './icons.tsx';

const px = (n: number) => n.toLocaleString('en-US');

/** What the picture is of: which variant, how much of the page, and how large. */
function about(shown: Shown): string {
  const what = shown.page
    ? [`Top ${px(shown.height)} of ${px(shown.page)}px`]
    : [shown.full && 'Whole page', `${shown.width} × ${shown.height}`];
  return [shown.variant, ...what].filter(Boolean).join(' · ');
}

function Face({ thumb, title, about }: { thumb: ReactNode; title: string; about?: string }) {
  return (
    <>
      <span className="shown__thumb">{thumb}</span>
      <span className="shown__what">
        <span className="shown__title">{title}</span>
        {about && <span className="shown__about">{about}</span>}
      </span>
    </>
  );
}

export function PictureCard({
  shown,
  onOpen,
}: {
  /** None while it is taken. */
  shown: Shown | undefined;
  onOpen: (reveal: boolean) => void;
}) {
  const [gone, setGone] = useState(false);
  if (!shown)
    return (
      <div className="shown" role="status">
        <div className="shown__open">
          <Face thumb={<span className="tool__busy" />} title="Taking a picture…" />
        </div>
      </div>
    );
  if (gone)
    return (
      <div className="shown">
        <div className="shown__open">
          <Face thumb={<Image />} title={shown.title} about="Deleted. Ask Claude for it again." />
        </div>
      </div>
    );
  const said = about(shown);
  return (
    <div className="shown">
      <button
        type="button"
        className="shown__open"
        onClick={() => onOpen(false)}
        aria-label={`Open the picture of ${shown.title}, ${said}`}
      >
        <Face
          thumb={<img src={fileSrc(shown.file)} alt="" decoding="async" onError={() => setGone(true)} />}
          title={shown.title}
          about={said}
        />
      </button>
      <button
        type="button"
        className="icon-button"
        onClick={() => onOpen(true)}
        aria-label="Show in Finder"
        data-tip="Show in Finder"
        data-tip-align="end"
      >
        <Folder />
      </button>
    </div>
  );
}
