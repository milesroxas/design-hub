import { DialVars } from '@kit/dials';
import { App } from '@kit/Lido';
import { Variants } from '@kit/Variants';
import { useState } from 'react';
import './styles.css';

const DAYS = ['Fri 12', 'Sat 13', 'Sun 14', 'Tue 16', 'Wed 17'];
const SWIMS = [
  { at: '12:30', name: 'Lane swim', where: 'Lanes 1 to 4', left: 11, from: 0, lanes: [1, 4] },
  { at: '13:30', name: 'Family splash', where: 'Shallow end', left: 24, from: 1, lanes: [4, 6] },
  { at: '14:30', name: 'Slow and steady', where: 'Lanes 1 and 2', left: 3, from: 2, lanes: [1, 2] },
  { at: '15:30', name: 'Lane swim', where: 'Lanes 1 to 4', left: 8, from: 3, lanes: [1, 4] },
  { at: '17:30', name: 'Sunset swim', where: 'Whole pool', left: 2, from: 5, lanes: [1, 6] },
];

function useBooked() {
  const [booked, setBooked] = useState<string[]>([]);
  const toggle = (at: string) =>
    setBooked((had) => (had.includes(at) ? had.filter((b) => b !== at) : [...had, at]));
  return { booked, toggle };
}

function Days() {
  const [day, setDay] = useState(DAYS[0]);
  return (
    <fieldset className="days" aria-label="Day">
      {DAYS.map((d) => (
        <button key={d} type="button" aria-pressed={d === day} onClick={() => setDay(d)}>
          {d}
        </button>
      ))}
    </fieldset>
  );
}

function List() {
  const { booked, toggle } = useBooked();
  return (
    <App at="Book" title="Book a swim">
      <Days />
      <ul className="paper swims">
        {SWIMS.map((s) => (
          <li key={s.at} className="swim">
            <time className="swim__at">{s.at}</time>
            <span className="swim__what">
              <strong>{s.name}</strong>
              <span>{s.where}</span>
            </span>
            <span className="spaces" data-few={s.left < 5 || undefined}>
              {s.left} left
            </span>
            <button
              type="button"
              className={booked.includes(s.at) ? 'go go--quiet' : 'go'}
              aria-label={`${booked.includes(s.at) ? 'Cancel' : 'Book'} ${s.name}, ${s.at}`}
              onClick={() => toggle(s.at)}
            >
              {booked.includes(s.at) ? 'Booked' : 'Book'}
            </button>
          </li>
        ))}
        <li className="swims__full">3 morning swims are full</li>
      </ul>
    </App>
  );
}

function Lanes() {
  const { booked, toggle } = useBooked();
  return (
    <App at="Book" title="Book a swim">
      <Days />
      <div className="pool">
        {SWIMS.map((s) => (
          <button
            key={s.at}
            type="button"
            className="pool__swim"
            aria-pressed={booked.includes(s.at)}
            style={{ gridColumn: `${s.lanes[0]} / ${s.lanes[1] + 1}`, gridRow: s.from + 1 }}
            onClick={() => toggle(s.at)}
          >
            <strong>{s.at}</strong>
            <span>{s.name}</span>
            <span>{booked.includes(s.at) ? 'Booked' : `${s.left} left`}</span>
          </button>
        ))}
      </div>
      <DialVars name="Pool" config={{ hour: [72, 56, 120, 4], round: [14, 0, 36, 1] }} />
    </App>
  );
}

export default function Prototype() {
  return <Variants options={{ List, Lanes }} replay={false} />;
}
