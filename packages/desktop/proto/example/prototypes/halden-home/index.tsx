import { Client } from '@kit/Client';
import './styles.css';

export default function Prototype() {
  return (
    <Client of="halden">
      <section className="haul">
        <h1>We carry what cannot wait</h1>
        <p>Chilled, fragile and late. 31 countries, one phone number.</p>
        <button type="button">Get a price</button>
      </section>
      <div className="haul__road" aria-hidden="true" />
    </Client>
  );
}
