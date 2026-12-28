import { Artboard, Board, type FormatName } from '@kit/Artboard';
import { useDials } from '@kit/dials';
import { Mark } from '@kit/Lido';
import './styles.css';

const POSTERS: { name: string; format: FormatName; tone: string; words: string; when: string }[] = [
  {
    name: 'sunset',
    format: 'post-portrait',
    tone: 'sun',
    words: 'Swim the sun down',
    when: 'Fridays, 17:30',
  },
  {
    name: 'early',
    format: 'post-portrait',
    tone: 'water',
    words: 'First in, coldest nose',
    when: 'Weekdays, 07:00',
  },
  {
    name: 'family',
    format: 'post-portrait',
    tone: 'coral',
    words: 'Bring the whole raft',
    when: 'Saturdays, 10:00',
  },
];

function Posters() {
  const { waves } = useDials('Poster', { waves: [5, 2, 7, 1] });
  return POSTERS.map((p) => (
    <Artboard key={p.name} format={p.format} name={p.name}>
      <div className="poster" data-tone={p.tone}>
        <h2>{p.words}</h2>
        <div className="poster__sun" />
        <div className="poster__sea">
          {['a', 'b', 'c', 'd', 'e', 'f', 'g'].slice(0, waves as number).map((w) => (
            <i key={w} />
          ))}
        </div>
        <p>
          <Mark />
          Ottersea Lido
          <span>{p.when}</span>
        </p>
      </div>
    </Artboard>
  ));
}

export default function Prototype() {
  return (
    <Board title="Summer posters" lede="Does one drawing hold every poster of the season?">
      <Posters />
    </Board>
  );
}
