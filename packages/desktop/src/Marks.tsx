// What several parts of the window say the same way: a prototype's picture, and how a chat stands.

import { type ReactNode, useState } from 'react';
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

const SAYS = { waiting: 'Claude is waiting for you', working: 'Claude is working', done: 'Claude is done' };

type Standing = Exclude<State, 'quiet'>;

/** How a chat stands: a circle of one color when it waits on the person and of another while it runs, or Surface's check. */
export const Sign = ({ state }: { state: Standing }) => (
  <span className="stands" data-state={state} aria-hidden="true">
    {state === 'waiting' && <i className="needs" />}
    {state === 'working' && <i className="live" />}
    {state === 'done' && <Settled />}
  </span>
);

/** As wide as the longest tip, and some. */
const TIP = 220;

/** The sign, and what it says in a tip: to its left at the end of a row, or over it right after a name. A quiet chat has none. */
export function Stands({ state, side = 'left' }: { state: State; side?: 'left' | 'top' }) {
  // A tip over the sign opens to whichever side the window has room for.
  const [align, setAlign] = useState<'start' | 'end'>('start');
  if (state === 'quiet') return null;
  return (
    <span
      className="standing"
      role="img"
      aria-label={SAYS[state]}
      data-tip={SAYS[state]}
      data-tip-side={side}
      data-tip-align={side === 'top' ? align : undefined}
      onPointerEnter={(e) =>
        setAlign(e.currentTarget.getBoundingClientRect().left + TIP > innerWidth ? 'end' : 'start')
      }
    >
      <Sign state={state} />
    </span>
  );
}
