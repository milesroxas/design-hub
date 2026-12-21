// The app's icons: one set, 16px on a 1.5 stroke, drawn in the current color.

import type { ReactNode } from 'react';

function Svg({ children }: { children: ReactNode }) {
  return (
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
}

export const ArrowUp = () => (
  <Svg>
    <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />
  </Svg>
);
export const Stop = () => (
  <Svg>
    <rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" stroke="none" />
  </Svg>
);
export const Chevron = () => (
  <Svg>
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </Svg>
);
export const Plus = () => (
  <Svg>
    <path d="M8 3v10M3 8h10" />
  </Svg>
);
export const Terminal = () => (
  <Svg>
    <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" />
    <path d="m4.5 6 2 2-2 2M8.5 10h3" />
  </Svg>
);
export const Reload = () => (
  <Svg>
    <path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3" />
  </Svg>
);
export const Home = () => (
  <Svg>
    <path d="M2.5 7.5 8 2.75l5.5 4.75M4 6.5v6.75h8V6.5" />
  </Svg>
);
export const Image = () => (
  <Svg>
    <rect x="2" y="2.75" width="12" height="10.5" rx="2" />
    <path d="m2.5 11 3.25-3.25L9 11l2-2 2.5 2.5" />
    <circle cx="10.25" cy="6" r="0.9" />
  </Svg>
);
export const Close = () => (
  <Svg>
    <path d="m4 4 8 8M12 4l-8 8" />
  </Svg>
);
export const Undo = () => (
  <Svg>
    <path d="M3 6.5h6.25a3.25 3.25 0 0 1 0 6.5H6M5.5 4 3 6.5 5.5 9" />
  </Svg>
);
export const Check = () => (
  <Svg>
    <path d="m3.5 8.5 3 3 6-7" />
  </Svg>
);
export const Alert = () => (
  <Svg>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 5v3.5M8 11v.01" />
  </Svg>
);
export const Folder = () => (
  <Svg>
    <path d="M1.75 4.5c0-.7.55-1.25 1.25-1.25h3l1.5 1.5H13c.7 0 1.25.55 1.25 1.25v5.75c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25Z" />
  </Svg>
);
export const Back = () => (
  <Svg>
    <path d="M10 3.5 5.5 8l4.5 4.5" />
  </Svg>
);
export const Forward = () => (
  <Svg>
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </Svg>
);
export const Grid = () => (
  <Svg>
    <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
    <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
    <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
    <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
  </Svg>
);
export const Sort = () => (
  <Svg>
    <path d="m5.5 6.25 2.5-2.5 2.5 2.5M5.5 9.75l2.5 2.5 2.5-2.5" />
  </Svg>
);
