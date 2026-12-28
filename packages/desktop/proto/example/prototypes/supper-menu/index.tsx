import { Client } from '@kit/Client';
import './styles.css';

const COURSES = [
  ['First', 'Fennel, orange and olive', 'Broad beans on toast'],
  ['Then', 'Slow tomatoes with brown butter', 'Trout, new potatoes, dill'],
  ['Last', 'Figs in fen honey', 'Apricot tart'],
];

export default function Prototype() {
  return (
    <Client of="figfen" at="Supper">
      <article className="carte">
        <h1>June, at the long table</h1>
        {COURSES.map(([when, ...dishes]) => (
          <section key={when}>
            <h2>{when}</h2>
            {dishes.map((d) => (
              <p key={d}>{d}</p>
            ))}
          </section>
        ))}
        <footer>Fridays at 19:00. £38.</footer>
      </article>
    </Client>
  );
}
