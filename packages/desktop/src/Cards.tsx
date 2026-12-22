// What a turn made for the person to open, as cards in the chat: a picture Claude took of a
// prototype, and the PNGs and PDFs an export wrote. Each opens in the Mac's own app for it.

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { fileSrc, type MadeFile, type Shown } from './api.ts';
import { Document, Folder, Image } from './icons.tsx';

const px = (n: number) => n.toLocaleString('en-US');

function Card({
  thumb,
  title,
  about,
  name,
  onOpen,
}: {
  thumb: ReactNode;
  title: ReactNode;
  about?: string;
  /** What opens, for a screen reader. */
  name?: string;
  /** None when there is nothing to open. */
  onOpen?: (reveal: boolean) => void;
}) {
  const face = (
    <>
      <span className="shown__thumb">{thumb}</span>
      <span className="shown__what">
        <span className="shown__title">{title}</span>
        {about && <span className="shown__about">{about}</span>}
      </span>
    </>
  );
  if (!onOpen)
    return (
      <div className="shown">
        <div className="shown__open">{face}</div>
      </div>
    );
  return (
    <div className="shown">
      <button type="button" className="shown__open" onClick={() => onOpen(false)} aria-label={`Open ${name}`}>
        {face}
      </button>
      <button
        type="button"
        className="icon-button"
        onClick={() => onOpen(true)}
        aria-label={`Show ${name} in Finder`}
        data-tip="Show in Finder"
        data-tip-align="end"
      >
        <Folder />
      </button>
    </div>
  );
}

/** What a picture is of: which variant, how much of the page, and how large. */
function aboutPicture(shown: Shown): string {
  const what = shown.page
    ? [`Top ${px(shown.height)} of ${px(shown.page)}px`]
    : [shown.full && 'Whole page', `${shown.width} × ${shown.height}`];
  return [shown.variant, ...what].filter(Boolean).join(' · ');
}

/** A picture Claude took: here from when it is asked for, so nothing moves when it comes. */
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
      <div role="status">
        <Card thumb={<span className="tool__busy" />} title="Taking a picture…" />
      </div>
    );
  if (gone) return <Card thumb={<Image />} title={shown.title} about="Deleted. Ask Claude for it again." />;
  const about = aboutPicture(shown);
  return (
    <Card
      thumb={<img src={fileSrc(shown.file)} alt="" decoding="async" onError={() => setGone(true)} />}
      title={shown.title}
      about={about}
      name={`the picture of ${shown.title}, ${about}`}
      onOpen={onOpen}
    />
  );
}

/** The end of a file's name that always shows: an export's names differ there. */
const TAIL = 14;

/** What a file is, after the folder that tells it from its namesakes: a set of posts has one each. */
function aboutFile(file: MadeFile): string {
  const folder = file.file.split('/').at(-2) ?? '';
  return [
    !file.name.startsWith(folder) && folder,
    file.name.split('.').at(-1)?.toUpperCase(),
    file.pages && `${file.pages} ${file.pages === 1 ? 'page' : 'pages'}`,
    file.width && file.height && `${file.width} × ${file.height}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function FileCard({ file, onOpen }: { file: MadeFile; onOpen: (reveal: boolean) => void }) {
  const [plain, setPlain] = useState(!file.face);
  const about = aboutFile(file);
  return (
    <Card
      thumb={
        file.face && !plain ? (
          <img src={fileSrc(file.face)} alt="" decoding="async" onError={() => setPlain(true)} />
        ) : (
          <Document />
        )
      }
      title={
        <span className="shown__name">
          <span>{file.name.slice(0, -TAIL)}</span>
          <span>{file.name.slice(-TAIL)}</span>
        </span>
      }
      about={about}
      name={`${file.name}, ${about}`}
      onOpen={onOpen}
    />
  );
}

/** How many cards of a turn show before the person asks for the rest: a post in three formats, as PNG and PDF. */
const FIRST = 6;

export function FileCards({
  files,
  onOpen,
}: {
  files: MadeFile[];
  onOpen: (n: number, reveal: boolean) => void;
}) {
  const [all, setAll] = useState(false);
  const cards = useRef<HTMLDivElement>(null);
  // The button is gone once pressed: the keyboard goes on from the first card it brought.
  useEffect(() => {
    if (all) cards.current?.querySelectorAll<HTMLElement>('.shown__open')[FIRST]?.focus();
  }, [all]);
  // One more than fits is shown: a button for it would take its place.
  const some = !all && files.length > FIRST + 1;
  return (
    <div className="shown-files" ref={cards}>
      {(some ? files.slice(0, FIRST) : files).map((file, n) => (
        <FileCard key={file.file} file={file} onOpen={(reveal) => onOpen(n, reveal)} />
      ))}
      {some && (
        <button type="button" className="link-button" onClick={() => setAll(true)}>
          Show {files.length - FIRST} more files
        </button>
      )}
    </div>
  );
}
