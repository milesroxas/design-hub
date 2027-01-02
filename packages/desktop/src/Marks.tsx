// What several parts of the window say the same way: a prototype's picture, and how a chat stands.

import type { ReactNode } from 'react';
import { type Framed, fileSrc } from './api.ts';
import { Settled } from './icons.tsx';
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

const SAYS = { waiting: 'Claude is waiting for you', working: 'Working', done: 'Done' };

type Standing = Exclude<State, 'quiet'>;

/** How a chat stands: Surface's own dot of a run and check of what is settled, and words when it waits on the person. */
export const Sign = ({ state }: { state: Standing }) => (
  <span className="stands" data-state={state} aria-hidden="true">
    {state === 'waiting' && 'Needs you'}
    {state === 'working' && <i className="live" />}
    {state === 'done' && <Settled />}
  </span>
);

/** The sign with its name, in the place of the chat's time. A quiet chat has no sign, only its time. */
export const Stands = ({ state }: { state: State }) =>
  state === 'quiet' ? null : (
    <span
      className="standing"
      role="img"
      aria-label={SAYS[state]}
      data-tip={SAYS[state]}
      data-tip-side="left"
    >
      <Sign state={state} />
    </span>
  );
