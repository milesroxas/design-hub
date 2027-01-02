// Every block the website has, by the CMS's own groups: to add one, or to swap the selected one for.
import type { Spec } from '../../core/composer/site.ts';
import { actions, type Work } from './store';

type Shape = [kind: 'm' | 'h' | 't' | 'l', x: number, y: number, w: number, h: number];

const ANY: Shape[] = [
  ['h', 4, 5, 26, 5],
  ['t', 4, 14, 36, 3],
  ['t', 4, 20, 28, 3],
];
const HOLDS: Shape[] = [
  ['l', 4, 4, 40, 1],
  ['m', 4, 9, 18, 8],
  ['m', 26, 9, 18, 8],
  ['m', 4, 20, 40, 8],
];
const ONLY_PICTURE: Shape[] = [['m', 4, 4, 40, 24]];
const ONLY_PICTURES: Shape[] = [
  ['m', 4, 8, 12, 16],
  ['m', 18, 8, 12, 16],
  ['m', 32, 8, 12, 16],
];
const PICTURE: Shape[] = [['m', 4, 4, 19, 24]];
const PICTURES: Shape[] = [
  ['m', 4, 4, 9, 24],
  ['m', 14, 4, 9, 24],
];
const NOTHING: Shape[] = [['l', 8, 8, 32, 16]];

const picturesIn = ({ medias, list }: Spec) => medias.length || (list?.media || list?.deep ? 3 : 0);

/** The words of a block, in the room its pictures leave. */
function wordShapes({ heading, body, list }: Spec, left: number, wide: number): Shape[] {
  const shapes: Shape[] = heading ? [['h', left, 6, Math.round(wide * 0.8), 4]] : [];
  if (list?.title) return [...shapes, ...[15, 20, 25].map((y): Shape => ['l', left, y, wide, 1])];
  if (body) shapes.push(['t', left, 14, wide, 3], ['t', left, 20, Math.round(wide * 0.7), 3]);
  return shapes;
}

/** The block as the parts it has, on a 48 by 32 tile: its pictures, its heading, its copy, its list. */
function shapesOf(spec: Spec | undefined): Shape[] {
  if (!spec) return ANY;
  if (spec.holds) return HOLDS;
  const pictures = picturesIn(spec);
  const words = pictures ? wordShapes(spec, 27, 17) : wordShapes(spec, 6, 36);
  if (!pictures) return words.length ? words : NOTHING;
  const many = pictures > 1;
  if (!words.length) return many ? ONLY_PICTURES : ONLY_PICTURE;
  return [...(many ? PICTURES : PICTURE), ...words];
}

export function Wire({ spec }: { spec?: Spec }) {
  return (
    <svg className="wire" viewBox="0 0 48 32" aria-hidden="true">
      {shapesOf(spec).map(([kind, x, y, w, h]) => (
        <rect key={`${x}-${y}`} className={`wire-${kind}`} x={x} y={y} width={w} height={h} />
      ))}
    </svg>
  );
}

type Props = {
  work: Work;
  /** Only these types: what can stand where the selected block stands. */
  only?: string[];
  current?: string;
  onPick: (type: string) => void;
  draggable?: boolean;
};

export function Tiles({ work, only, current, onPick, draggable }: Props) {
  const specs = [...work.site.specs.values()].filter((s) => !only || only.includes(s.slug));
  const groups = [...new Set(specs.map((s) => s.group))];
  return groups.map((group) => (
    <section key={group} className="tiles">
      <h3>{group}</h3>
      <div>
        {specs
          .filter((s) => s.group === group)
          .map((spec) => (
            <button
              key={spec.slug}
              type="button"
              className="tile"
              data-type={spec.slug}
              aria-current={spec.slug === current ? 'true' : undefined}
              disabled={spec.slug === current}
              draggable={draggable}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'copyMove';
                e.dataTransfer.setData('text/plain', spec.slug);
                actions.startDrag({ kind: 'new', type: spec.slug });
              }}
              onDragEnd={() => actions.startDrag(null)}
              onClick={() => onPick(spec.slug)}
            >
              <Wire spec={spec} />
              {spec.label}
            </button>
          ))}
      </div>
    </section>
  ));
}
