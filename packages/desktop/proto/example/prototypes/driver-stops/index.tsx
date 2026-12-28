import { Client } from '@kit/Client';
import { useState } from 'react';
import './styles.css';

export default function Prototype() {
  const [done, setDone] = useState(false);
  return (
    <Client of="halden" at="Drivers">
      <section className="stop">
        <p>Stop 3 of 5, 14:20</p>
        <h1>Quai Perrache, Lyon</h1>
        <p>Dock 4. 18 pallets. Ask for Inès.</p>
        <button type="button" aria-pressed={done} onClick={() => setDone((d) => !d)}>
          {done ? 'Delivered. Undo' : 'Delivered'}
        </button>
      </section>
    </Client>
  );
}
