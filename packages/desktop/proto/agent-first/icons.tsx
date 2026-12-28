// PROTOTYPE. The icons the app's set does not have, drawn the same: 16px on a 1.5 stroke.

import type { ReactNode } from 'react';

const Svg = ({ children }: { children: ReactNode }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);
export const More = () => (
  <Svg>
    <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" strokeWidth="2" />
  </Svg>
);
export const Dials = () => (
  <Svg>
    <path d="M2.5 5h5M11.5 5h2M2.5 11h2M8.5 11h5" />
    <circle cx="9.5" cy="5" r="1.75" />
    <circle cx="6.5" cy="11" r="1.75" />
  </Svg>
);
/** Surface's own icons, unchanged: its app's icons.tsx and its folding.tsx. They are drawn on a 1.25 stroke. */
const Surface = ({ children }: { children: ReactNode }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.25"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);
export const Search = () => (
  <Surface>
    <path d="M11.5 7a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Zm-1.3 3.2 3.3 3.3" />
  </Surface>
);
export const NewChat = () => (
  <Surface>
    <path d="M7.5 3h-5v8H4v2.5L7 11h6.5V8.5M12 2v5M9.5 4.5h5" />
  </Surface>
);
/** Hides the list, or shows it: the arrow points where the list goes. */
export const Side = ({ list }: { list: boolean }) => (
  <Surface>
    <rect x="2" y="2.5" width="12" height="11" rx="2" />
    <path d="M6 2.5v11" />
    <path d={list ? 'm10.75 6.25-1.75 1.75 1.75 1.75' : 'm9 6.25 1.75 1.75L9 9.75'} />
  </Surface>
);
export const Panel = () => (
  <Svg>
    <rect x="2" y="2.75" width="12" height="10.5" rx="2" />
    <path d="M8.5 2.75v10.5" />
  </Svg>
);
