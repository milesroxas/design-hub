import { Client } from '@kit/Client';
import { useState } from 'react';
import './styles.css';

const BOX = [
  ['Tomatoes', '1 kg', '#e23b22'],
  ['Fennel', '2 bulbs', '#a9c96a'],
  ['Figs', '6', '#5b2a55'],
  ['New potatoes', '1.5 kg', '#e0b565'],
  ['Chard', '1 bunch', '#1f7a44'],
  ['Apricots', '500 g', '#ff9b3d'],
];

export default function Prototype() {
  const [out, setOut] = useState('');
  return (
    <Client of="figfen" at="Weekly box">
      <h1>Thursday’s box</h1>
      <ul className="crate">
        {BOX.map(([name, much, colour]) => (
          <li key={name}>
            <i style={{ background: colour }} />
            <h2>{out === name ? 'Beetroot' : name}</h2>
            <p>{much}</p>
            <button type="button" onClick={() => setOut(out === name ? '' : name)}>
              {out === name ? 'Put back' : 'Swap'}
            </button>
          </li>
        ))}
      </ul>
    </Client>
  );
}
