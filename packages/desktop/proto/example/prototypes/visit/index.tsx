import { Site } from '@kit/Lido';
import './styles.css';

const NEWS = [
  { when: '6 June', title: 'Sunset swims are back', tone: 'sun' },
  { when: '30 May', title: 'The high board opens again', tone: 'coral' },
  { when: '21 May', title: 'Learn to swim in ten mornings', tone: 'water' },
];

export default function Prototype() {
  return (
    <Site at="Visit">
      <section className="hero">
        <div className="hero__sun" aria-hidden="true" />
        <div className="hero__water" aria-hidden="true" />
        <h1>Fifty metres of cold, clear sea water</h1>
        <p>Open today until 20:00. Adults £6, children £3.</p>
        <button type="button" className="go">
          Book a swim
        </button>
      </section>
      <section className="news" aria-label="News">
        {NEWS.map((n) => (
          <a key={n.title} href="#/" data-tone={n.tone}>
            <time>{n.when}</time>
            <h2>{n.title}</h2>
          </a>
        ))}
      </section>
    </Site>
  );
}
