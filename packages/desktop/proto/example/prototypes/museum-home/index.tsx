import { Client } from '@kit/Client';
import './styles.css';

export default function Prototype() {
  return (
    <Client of="longwave" at="Visit">
      <h1 className="onair">Open today 10 to 18</h1>
      <div className="wave" aria-hidden="true">
        {Array.from({ length: 48 }, (_, n) => (
          <i key={n} style={{ height: `${12 + Math.abs(Math.sin(n * 0.55) * Math.cos(n * 0.17)) * 88}%` }} />
        ))}
      </div>
      <p>The museum of radio. 400 sets, all of them switched on.</p>
    </Client>
  );
}
