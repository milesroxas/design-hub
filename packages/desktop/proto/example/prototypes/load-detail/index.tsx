import { Client } from '@kit/Client';
import './styles.css';

const STOPS = [
  { at: '06:10', place: 'Rotterdam', note: 'Loaded, 18 pallets' },
  { at: '08:45', place: 'Antwerp', note: 'Customs cleared' },
  { at: 'Now', place: 'Metz', note: 'Held in traffic, 48 min' },
  { at: '14:20', place: 'Lyon', note: 'Dock 4' },
];

export default function Prototype() {
  return (
    <Client of="halden" at="Loads">
      <h1>HF 2081 is outside Metz</h1>
      <ol className="line">
        {STOPS.map((s) => (
          <li key={s.place} data-now={s.at === 'Now' ? '' : undefined}>
            <span>{s.at}</span>
            <h2>{s.place}</h2>
            <p>{s.note}</p>
          </li>
        ))}
      </ol>
      <button type="button">Call the driver</button>
    </Client>
  );
}
