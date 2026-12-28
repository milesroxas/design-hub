// What several parts of the window say the same way: a prototype's picture, and how a chat stands.

import type { ReactNode } from 'react';
import { type Framed, fileSrc } from './api.ts';
import type { State } from './library.ts';

/** Its last picture, or `none` until there is one. */
export const Face = ({
  of,
  none = null,
  className,
}: {
  of: Framed | undefined;
  none?: ReactNode;
  className?: string;
}) => (of?.face ? <img className={className} src={fileSrc(of.face, of.drawn)} alt="" /> : none);

/** A run is Surface's yellow dot. Everything else that says how a chat stands has its word beside it. */
export const Stands = ({ state }: { state: State }) => {
  if (state === 'quiet') return null;
  if (state === 'working') return <span className="live" role="img" aria-label="Working" />;
  return (
    <span className="stands" data-state={state}>
      {state === 'waiting' ? 'Needs you' : 'Done'}
    </span>
  );
};
