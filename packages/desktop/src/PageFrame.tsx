// A page of the project in a frame, and what stands in its place until it draws: its last picture
// when it has one, that it is loading, and a way on when it does not come.

import type { Framed } from './api.ts';
import { Face } from './Marks.tsx';
import { type Arrival, useArrival } from './useArrival.ts';
import type { Bridge } from './useBridge.ts';

/** Over a page that is not there yet. */
export function Arriving({
  arrival,
  title,
  onReload,
}: {
  arrival: Arrival;
  title: string;
  onReload: () => void;
}) {
  if (arrival === 'here') return null;
  if (arrival === 'coming')
    return (
      <p className="arriving" role="status">
        <span>Loading {title}</span>
      </p>
    );
  return (
    <div className="stage__silent" role="alert">
      <h2>{title} is not loading</h2>
      <p>It is taking longer than it should. It shows here if it still comes, or you can reload it.</p>
      <button type="button" className="button" onClick={onReload}>
        Reload
      </button>
    </div>
  );
}

type Props = {
  bridge: Bridge;
  id: string;
  /** Names the load: another one is a new frame. */
  load: string;
  src: string;
  title: string;
  hidden: boolean;
  onReload: () => void;
  /** The prototype whose last picture stands in. */
  of?: Framed;
  attach?: (frame: HTMLIFrameElement | null) => void;
};

export function PageFrame({ bridge, id, load, src, title, hidden, onReload, of, attach }: Props) {
  const arrival = useArrival(bridge, id, load);
  return (
    <div className="stage__hub" data-hidden={hidden || undefined}>
      {arrival !== 'here' && <Face of={of} className="work__face" />}
      <iframe
        key={load}
        ref={attach ?? bridge.attach(id)}
        className="stage__frame"
        data-coming={arrival !== 'here' || undefined}
        src={src}
        title={title}
        allow="clipboard-read; clipboard-write; fullscreen"
      />
      <Arriving arrival={arrival} title={title} onReload={onReload} />
    </div>
  );
}
