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
/* These two stand side by side: both are 12.5px of ink on the middle of the box, on the same stroke. */
export const Search = () => (
  <Svg>
    <circle cx="7.25" cy="7.25" r="4.75" />
    <path d="m10.75 10.75 2.75 2.75" />
  </Svg>
);
export const Write = () => (
  <Svg>
    <path d="M7.5 3.5H4.25c-.97 0-1.75.78-1.75 1.75v6.5c0 .97.78 1.75 1.75 1.75h6.5c.97 0 1.75-.78 1.75-1.75V8.5" />
    <path d="m7.25 8.75 6.25-6.25" />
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
