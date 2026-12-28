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

const SAYS = { waiting: 'Needs you', working: 'Working', done: 'Done' };

/** How a chat stands, in a word and with no dot. It stands where the chat's time does, in its place. */
export const Stands = ({ state }: { state: State }) => {
  if (state === 'quiet') return null;
  return (
    <span className="stands" data-state={state}>
      {SAYS[state]}
    </span>
  );
};
