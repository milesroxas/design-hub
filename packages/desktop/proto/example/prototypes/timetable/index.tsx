import { Site } from '@kit/Lido';
import './styles.css';

type Kind = 'lanes' | 'family' | 'late';
const WEEK: { day: string; swims: [string, string, Kind][] }[] = [
  { day: 'Monday', swims: [] },
  {
    day: 'Tuesday',
    swims: [
      ['07:00', 'Early lanes', 'lanes'],
      ['12:30', 'Lane swim', 'lanes'],
      ['15:30', 'After school', 'family'],
    ],
  },
  {
    day: 'Wednesday',
    swims: [
      ['07:00', 'Early lanes', 'lanes'],
      ['14:30', 'Slow and steady', 'lanes'],
      ['18:00', 'Club night', 'late'],
    ],
  },
  {
    day: 'Thursday',
    swims: [
      ['07:00', 'Early lanes', 'lanes'],
      ['12:30', 'Lane swim', 'lanes'],
      ['15:30', 'After school', 'family'],
    ],
  },
  {
    day: 'Friday',
    swims: [
      ['12:30', 'Lane swim', 'lanes'],
      ['13:30', 'Family splash', 'family'],
      ['17:30', 'Sunset swim', 'late'],
    ],
  },
  {
    day: 'Saturday',
    swims: [
      ['08:00', 'Lane swim', 'lanes'],
      ['10:00', 'Family splash with the inflatable otter', 'family'],
      ['17:30', 'Sunset swim', 'late'],
    ],
  },
  {
    day: 'Sunday',
    swims: [
      ['09:00', 'Lane swim', 'lanes'],
      ['13:30', 'Family splash', 'family'],
      ['16:00', 'Slow and steady', 'lanes'],
    ],
  },
];

export default function Prototype() {
  return (
    <Site at="Timetable">
      <main className="table">
        <h1>This week at the pool</h1>
        <ul>
          {WEEK.map(({ day, swims }) => (
            <li key={day} className="day">
              <h2>{day}</h2>
              {swims.length === 0 && <p className="day__closed">Closed for cleaning</p>}
              {swims.map(([at, name, kind]) => (
                <a key={at} href="#/" className="slot" data-kind={kind} title={name}>
                  <time>{at}</time>
                  <span>{name}</span>
                </a>
              ))}
            </li>
          ))}
        </ul>
      </main>
    </Site>
  );
}
