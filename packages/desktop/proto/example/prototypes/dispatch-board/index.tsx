import { Client } from '@kit/Client';
import './styles.css';

const LOADS = [
  { id: 'HF 2081', from: 'Rotterdam', to: 'Lyon', eta: '14:20', late: '48 min late', driver: 'M. Osei' },
  { id: 'HF 2094', from: 'Ghent', to: 'Basel', eta: '15:05', late: '20 min late', driver: 'J. Vidal' },
  { id: 'HF 2077', from: 'Hamburg', to: 'Turin', eta: '16:40', late: '', driver: 'A. Brandt' },
  { id: 'HF 2102', from: 'Antwerp', to: 'Nantes', eta: '17:15', late: '', driver: 'S. Kaya' },
  { id: 'HF 2099', from: 'Lille', to: 'Bilbao', eta: '19:30', late: '', driver: 'P. Moreau' },
];

export default function Prototype() {
  return (
    <Client of="halden" at="Dispatch">
      <h1>2 loads running late</h1>
      <ul className="loads">
        {LOADS.map((l) => (
          <li key={l.id} data-late={l.late ? '' : undefined}>
            <span className="loads__id">{l.id}</span>
            <h2>
              {l.from} to {l.to}
            </h2>
            <span>{l.driver}</span>
            <strong>{l.eta}</strong>
            <span>{l.late || 'On time'}</span>
          </li>
        ))}
      </ul>
    </Client>
  );
}
