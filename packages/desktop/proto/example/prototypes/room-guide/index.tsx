import { Client } from '@kit/Client';
import './styles.css';

const ROOMS = [
  ['1', 'The first voice', '1906'],
  ['2', 'The kitchen set', '1938'],
  ['3', 'Pirates at sea', '1964'],
  ['4', 'The long night', '1969'],
];

export default function Prototype() {
  return (
    <Client of="longwave" at="Rooms">
      <h1>Pirates at sea</h1>
      <div className="playing">
        <button type="button">Pause</button>
        <progress value={96} max={214} aria-label="Played" />
        <span>1:36</span>
      </div>
      <ol className="rooms">
        {ROOMS.map(([n, name, year]) => (
          <li key={n} data-on={n === '3' ? '' : undefined}>
            <span>{n}</span>
            <strong>{name}</strong>
            <span>{year}</span>
          </li>
        ))}
      </ol>
    </Client>
  );
}
