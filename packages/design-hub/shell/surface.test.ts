import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Three pages cannot load surface.css, so they hold copies of its colours: the sign-in pages, the emails and the setup page.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** The names and values each block of a stylesheet sets, a number written one way (`.5` and `0.50` are `0.5`). */
function blocks(css: string): Record<string, string>[] {
  return [...css.matchAll(/\{([^{}]*)\}/g)]
    .map(([, block]) =>
      Object.fromEntries(
        [...block.matchAll(/(--[\w-]+):\s*([^;]+)/g)].map(([, name, value]) => [
          name,
          value
            .replace(/\d*\.?\d+/g, (number) => String(Number(number)))
            .replace(/\s*([/,])\s*/g, '$1')
            .trim(),
        ]),
      ),
    )
    .filter((block) => Object.keys(block).length > 0);
}

const surface = blocks(read('./surface.css'));
const light = surface[0];
const dark = { ...light, ...surface[surface.length - 1] };

/** An `oklch()` colour as the hex an email needs. */
function hex(colour: string): string {
  const [l, c, h] = (colour.match(/[\d.]+/g) ?? []).map(Number);
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channels = [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ];
  const byte = (v: number) => {
    const shown = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, shown)) * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channels.map(byte).join('')}`;
}

/** Each copy's name for a colour, and Surface's. */
const pages = [
  {
    page: 'sign-in pages',
    file: '../server/gate.ts',
    names: {
      '--bg': '--page',
      '--surface': '--card',
      '--ink': '--ink',
      '--ink-3': '--quiet',
      '--brand': '--next',
      '--on-brand': '--next-ink',
      '--line': '--edge',
      '--danger': '--bad',
    },
  },
  {
    page: 'setup page',
    file: '../../create-design-hub/setup/app.html',
    names: {
      '--bg': '--page',
      '--surface': '--card',
      '--text': '--ink',
      '--quiet': '--quiet',
      '--pick': '--pick',
      '--line': '--line',
      '--edge': '--edge',
      '--next': '--next',
      '--next-ink': '--next-ink',
      '--next-ring': '--next-ring',
      '--ok': '--ok',
      '--warn': '--warn',
      '--error': '--bad',
    },
  },
];

for (const { page, file, names } of pages) {
  const [own, ownDark] = blocks(read(file)).filter((block) => '--bg' in block);
  for (const [theme, copy, hub] of [
    ['light', own, light],
    ['dark', { ...own, ...ownDark }, dark],
  ] as const) {
    test(`${page}: the ${theme} colours are the hub's`, () => {
      for (const [name, from] of Object.entries(names)) {
        assert.ok(hub[from], `surface.css has no ${from}`);
        assert.equal(copy[name], hub[from], `${name} in ${file} is not ${from} in surface.css`);
      }
    });
  }
}

test("emails: the colours are the hub's", () => {
  const mailer = read('../server/mailer.ts');
  for (const name of ['page', 'ink', 'quiet', 'next']) {
    const [, colour] = mailer.match(new RegExp(`\\b${name}: '(#[0-9a-f]{6})'`)) ?? [];
    assert.equal(colour, hex(light[`--${name}`]), `${name} in server/mailer.ts`);
  }
});
