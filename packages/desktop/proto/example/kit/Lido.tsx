import type { ReactNode } from 'react';
import './lido.css';

export const Mark = () => (
  <svg className="mark" viewBox="0 0 40 40" aria-hidden="true">
    <circle cx="20" cy="20" r="20" fill="var(--sun)" />
    <path d="M0 21c5-5 8.5-5 13.3 0s8.5 5 13.4 0 8.3-5 13.3 0a20 20 0 0 1-40 0Z" fill="var(--coral)" />
  </svg>
);

const Brand = () => (
  <span className="brand">
    <Mark />
    Ottersea Lido
  </span>
);

const TABS = ['Book', 'My swims', 'Pool now'];
export function App({ at, title, children }: { at: string; title: ReactNode; children: ReactNode }) {
  return (
    <div className="lido">
      <header className="lido__top">
        <Brand />
        <nav className="lido__nav" aria-label="Main">
          {TABS.map((t) => (
            <a key={t} href="#/" aria-current={t === at ? 'page' : undefined}>
              {t}
            </a>
          ))}
        </nav>
      </header>
      <main className="lido__main">
        <h1>{title}</h1>
        {children}
      </main>
    </div>
  );
}

const LINKS = ['Visit', 'Timetable', 'Lessons', 'Café'];
export function Site({ at, children }: { at: string; children: ReactNode }) {
  return (
    <div className="site">
      <header className="site__top">
        <Brand />
        <nav className="lido__nav" aria-label="Main">
          {LINKS.map((t) => (
            <a key={t} href="#/" aria-current={t === at ? 'page' : undefined}>
              {t}
            </a>
          ))}
        </nav>
      </header>
      {children}
      <footer className="site__foot">
        Ottersea Lido, Marine Parade. Open May to September, closed on Mondays.
      </footer>
    </div>
  );
}
