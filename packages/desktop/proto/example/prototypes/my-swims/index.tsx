import { App } from '@kit/Lido';
import { useState } from 'react';
import './styles.css';

const TIMES = ['12:30', '15:30', '17:30'];
const SWIMS = [
  { id: 'a', day: 'Today', name: 'Slow and steady', at: '14:30', who: '1 swimmer' },
  { id: 'b', day: 'Sunday 14 June', name: 'Family splash', at: '13:30', who: '2 adults, 2 children' },
  { id: 'c', day: 'Friday 19 June', name: 'Sunset swim', at: '17:30', who: '2 swimmers' },
];

function Pass({ swim }: { swim: (typeof SWIMS)[number] }) {
  const [at, setAt] = useState(swim.at);
  const [swapping, setSwapping] = useState(false);
  return (
    <li className="pass">
      <div className="pass__at">
        <span>{swim.day}</span>
        <time>{at}</time>
      </div>
      <div className="pass__what">
        <h2>{swim.name}</h2>
        <p>{swim.who}</p>
        {swapping ? (
          <fieldset className="pass__times" aria-label="Swap to">
            {TIMES.filter((t) => t !== at).map((t) => (
              <button
                key={t}
                type="button"
                className="go go--quiet"
                onClick={() => {
                  setAt(t);
                  setSwapping(false);
                }}
              >
                {t}
              </button>
            ))}
            <button type="button" className="go" onClick={() => setSwapping(false)}>
              Keep {at}
            </button>
          </fieldset>
        ) : (
          <button type="button" className="go go--quiet" onClick={() => setSwapping(true)}>
            Swap
          </button>
        )}
      </div>
    </li>
  );
}

export default function Prototype() {
  return (
    <App at="My swims" title="Three swims to come">
      <ul className="passes">
        {SWIMS.map((s) => (
          <Pass key={s.id} swim={s} />
        ))}
      </ul>
    </App>
  );
}
