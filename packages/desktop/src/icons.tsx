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
export const Sliders = () => (
  <Svg>
    <path d="M2.5 5h6m3 0h2m-11 6h2m3 0h6M10 3.5v3M6 9.5v3" />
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
export const Clock = () => (
  <Svg>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3.2l2 1.3" />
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
export const Document = () => (
  <Svg>
    <path d="M9 1.75H4.75c-.7 0-1.25.55-1.25 1.25v10c0 .7.55 1.25 1.25 1.25h6.5c.7 0 1.25-.55 1.25-1.25V5.25ZM9 1.75v3.5h3.5" />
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
export const Pointer = () => (
  <Svg>
    <path d="m3.25 2.75 9.5 4-4 1.75-1.75 4.25Z" />
  </Svg>
);
export const Press = () => (
  <Svg>
    <path d="M6 9V3.75a1.25 1.25 0 0 1 2.5 0V7.5l3 .6c.9.2 1.5 1 1.4 1.9l-.4 3.25H6.75L3.6 10.1a1.1 1.1 0 0 1 1.6-1.5L6 9.25" />
  </Svg>
);
export const Fit = () => (
  <Svg>
    <path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />
  </Svg>
);
export const Swap = () => (
  <Svg>
    <circle cx="8" cy="8" r="5.5" />
    <circle cx="8" cy="8" r="2" />
  </Svg>
);
export const Unlink = () => (
  <Svg>
    <path d="m7 4.75 1.5-1.5a3 3 0 0 1 4.25 4.25l-1.5 1.5M9 11.25l-1.5 1.5A3 3 0 0 1 3.25 8.5l1.5-1.5M2.75 2.75l10.5 10.5" />
  </Svg>
);
export const Outer = () => (
  <Svg>
    <rect x="2.5" y="2.5" width="11" height="11" rx="2" strokeDasharray="2.2 2.2" />
    <rect x="5.75" y="5.75" width="4.5" height="4.5" rx="1" />
  </Svg>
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
export const Panel = () => (
  <Svg>
    <rect x="2" y="2.75" width="12" height="10.5" rx="2" />
    <path d="M8.5 2.75v10.5" />
  </Svg>
);

/** Surface's own icons, unchanged: they are drawn on a 1.25 stroke. */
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
export const Bubble = () => (
  <Surface>
    <path d="M2.5 3h11v8H7l-3 2.5V11H2.5z" />
  </Surface>
);
export const Settled = () => (
  <Surface>
    <path d="M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0ZM5.5 8.25l1.75 1.75 3.25-3.75" />
  </Surface>
);
export const Question = () => (
  <Surface>
    <path d="M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0ZM6.5 6.4a1.55 1.55 0 1 1 2.3 1.35c-.5.3-.8.6-.8 1.15M8 11h.01" />
  </Surface>
);
/** Hides the project list, or shows it: the arrow points where it goes. No other panel wears it. */
export const Side = ({ list }: { list: boolean }) => (
  <Surface>
    <rect x="2" y="2.5" width="12" height="11" rx="2" />
    <path d="M6 2.5v11" />
    <path d={list ? 'm10.75 6.25-1.75 1.75 1.75 1.75' : 'm9 6.25 1.75 1.75L9 9.75'} />
  </Surface>
);
