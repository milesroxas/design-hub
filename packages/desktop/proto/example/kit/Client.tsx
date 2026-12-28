import type { ReactNode } from 'react';
import './client.css';

const CLIENTS = {
  halden: { name: 'Halden Freight', nav: ['Dispatch', 'Loads', 'Drivers'] },
  figfen: { name: 'Fig & Fen', nav: ['Weekly box', 'Shop', 'Supper'] },
  longwave: { name: 'Long Wave', nav: ['Visit', 'Tickets', 'Rooms'] },
};

/** The page of one of the invented clients: its own type, colour and header. */
export function Client({ of, at, children }: { of: keyof typeof CLIENTS; at?: string; children: ReactNode }) {
  const { name, nav } = CLIENTS[of];
  return (
    <div className={`client client--${of}`}>
      <header className="client__top">
        <strong>{name}</strong>
        <nav aria-label="Main">
          {nav.map((t) => (
            <a key={t} href="#/" aria-current={t === at ? 'page' : undefined}>
              {t}
            </a>
          ))}
        </nav>
      </header>
      <main>{children}</main>
    </div>
  );
}
