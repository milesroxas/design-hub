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
/** The two arrows of a field that opens a list to pick from. */
export const Pick = () => (
  <Svg>
    <path d="m5 6 3-3 3 3M5 10l3 3 3-3" />
  </Svg>
);
export const Search = () => (
  <Svg>
    <circle cx="7" cy="7" r="4.25" />
    <path d="m10.25 10.25 3 3" />
  </Svg>
);
export const Write = () => (
  <Svg>
    <path d="M13 8.5v3.25c0 .7-.55 1.25-1.25 1.25h-7.5C3.55 13 3 12.45 3 11.75v-7.5C3 3.55 3.55 3 4.25 3H7.5" />
    <path d="m7 9 .5-2 5-5L14 3.5l-5 5Z" />
  </Svg>
);
export const Side = () => (
  <Svg>
    <rect x="2" y="2.75" width="12" height="10.5" rx="2" />
    <path d="M6.25 2.75v10.5" />
  </Svg>
);
export const Panel = () => (
  <Svg>
    <rect x="2" y="2.75" width="12" height="10.5" rx="2" />
    <path d="M8.5 2.75v10.5" />
  </Svg>
);
