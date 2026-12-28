import { App } from '@kit/Lido';
import type { CSSProperties } from 'react';
import './styles.css';

const NOW = 14;
const HOURS = [18, 34, 52, 71, 88, 94, 76, 45, 38, 61, 70, 30].map((full, n) => ({ hour: n + 8, full }));

export default function Prototype() {
  return (
    <App at="Pool now" title="Busy now. Quiet at four.">
      <div className="now">
        <section className="now__temp" aria-label="Water">
          <span>Water</span>
          <strong>21°</strong>
          <span>Air 24°, light wind</span>
        </section>
        <section className="paper now__day" aria-label="How full the pool is, by hour">
          <ol>
            {HOURS.map(({ hour, full }) => (
              <li
                key={hour}
                data-now={hour === NOW || undefined}
                aria-label={`${hour}:00, ${full}% full`}
                style={{ '--full': `${full}%` } as CSSProperties}
              >
                <span className="now__bar" />
                <span className="now__hour">{hour === NOW ? 'Now' : hour}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </App>
  );
}
