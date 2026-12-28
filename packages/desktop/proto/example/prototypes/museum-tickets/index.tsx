import { Client } from '@kit/Client';
import { useState } from 'react';
import './styles.css';

const TIMES = ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00'];

export default function Prototype() {
  const [at, setAt] = useState('11:00');
  const [people, setPeople] = useState(2);
  return (
    <Client of="longwave" at="Tickets">
      <h1>When will you tune in?</h1>
      <fieldset className="times" aria-label="Time">
        {TIMES.map((t) => (
          <button key={t} type="button" aria-pressed={t === at} onClick={() => setAt(t)}>
            {t}
          </button>
        ))}
      </fieldset>
      <div className="people">
        <button type="button" aria-label="One fewer" onClick={() => setPeople(Math.max(1, people - 1))}>
          −
        </button>
        <strong>{people === 1 ? '1 person' : `${people} people`}</strong>
        <button type="button" aria-label="One more" onClick={() => setPeople(people + 1)}>
          +
        </button>
        <button type="button">Pay £{people * 9}</button>
      </div>
    </Client>
  );
}
