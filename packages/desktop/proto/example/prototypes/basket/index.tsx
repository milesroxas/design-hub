import { Client } from '@kit/Client';
import './styles.css';

const LINES = [
  ['Weekly box, medium', '£24.00'],
  ['Sourdough', '£4.20'],
  ['Fen honey, 340 g', '£7.50'],
];

export default function Prototype() {
  return (
    <Client of="figfen" at="Shop">
      <div className="till">
        <h1>Comes Thursday</h1>
        <ul>
          {LINES.map(([name, price]) => (
            <li key={name}>
              <span>{name}</span>
              <span>{price}</span>
            </li>
          ))}
          <li className="till__sum">
            <span>Total</span>
            <span>£35.70</span>
          </li>
        </ul>
        <button type="button">Pay £35.70</button>
      </div>
    </Client>
  );
}
