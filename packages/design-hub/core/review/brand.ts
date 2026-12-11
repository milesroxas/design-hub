// The studio's own brand: its name and its logo, set by the owner on the
// studio's Settings page or with `design-hub studio brand`, and shown on the
// studio hub, every client's hub and the sign-in pages. The name is plain
// text; the logo is a small PNG, JPEG or SVG kept in the store itself, so the
// gate can serve it before anyone signs in, from `/_gate/logo`.
import { base64, hex, sha256 } from '../bytes.ts';
import { imageSize } from '../image.ts';
import { type Checked, isRecord, LIMITS } from './model.ts';

/** Where every host serves the logo, before sign-in: `?v=` names the one it is, so a browser keeps it. */
export const GATE_LOGO = '/_gate/logo';
const logoSrc = (id: string) => `${GATE_LOGO}?v=${id}`;

/** The largest logo the store keeps: a browser shrinks a bigger picture before it sends it (the Settings page). */
export const LOGO_MAX_BYTES = 40 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/svg+xml'] as const;
export type LogoType = (typeof LOGO_TYPES)[number];

/**
 * A logo as the store keeps it: what it is, its size in pixels (an SVG's
 * from its width and height, else its viewBox) and `id`, the start of the
 * SHA-256 of its bytes. The bytes themselves are kept apart, base64.
 */
export type LogoMeta = { type: LogoType; width: number; height: number; id: string };
export type Logo = LogoMeta & { data: string };

/**
 * What a page is told of the brand: the name (null while the studio has none
 * and no owner), and the logo's address and whether it is a wordmark. A
 * logo twice as wide as it is tall already says the name, so a page shows
 * the logo alone; any other is a mark, shown beside the name.
 */
export type Brand = { name: string | null; logo: { src: string; wide: boolean } | null };

export const isWide = ({ width, height }: Pick<LogoMeta, 'width' | 'height'>) => width >= height * 2;
export const brandOf = (name: string | null, logo: LogoMeta | null): Brand => ({
  name,
  logo: logo ? { src: logoSrc(logo.id), wide: isWide(logo) } : null,
});

const LOGO_PROBLEM = 'logo: a PNG, JPEG or SVG of 40 KB at most';
const NAME_PROBLEM = `name: ${LIMITS.team} characters at most`;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses.
const CONTROL = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/;

/** A name a person types: trimmed, not empty, no control or direction characters, `max` characters at most. */
export function checkName(input: unknown, max: number): Checked<string> {
  const name = typeof input === 'string' ? input.trim() : '';
  if (!name) return { ok: false, problems: ['name: required'] };
  if (name.length > max)
    return { ok: false, problems: [max === LIMITS.team ? NAME_PROBLEM : `name: ${max} characters at most`] };
  if (CONTROL.test(name)) return { ok: false, problems: ['name: no control characters'] };
  return { ok: true, value: name };
}

/** The studio's name as the owner gives it. */
export const checkStudioName = (input: unknown) => checkName(input, LIMITS.team);

function decode(data: string): Uint8Array | null {
  try {
    const raw = atob(data);
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const number = (v: string | undefined) => {
  const n = v === undefined ? Number.NaN : Number.parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** An SVG's size: its root's width and height when both are plain numbers (or px), else its viewBox's. */
export function svgSize(text: string): { width: number; height: number } | null {
  const root = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!root) return null;
  const attr = (name: string) =>
    new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(px)?\\s*["']`, 'i').exec(root)?.[1];
  const width = number(attr('width'));
  const height = number(attr('height'));
  if (width && height) return { width, height };
  const box = /\sviewBox\s*=\s*["']([^"']+)["']/i
    .exec(root)?.[1]
    .trim()
    .split(/[\s,]+/);
  const w = number(box?.[2]);
  const h = number(box?.[3]);
  return box?.length === 4 && w && h ? { width: w, height: h } : null;
}

/**
 * What an SVG may not hold: it is shown in an <img>, where none of this runs,
 * and served with a policy that runs nothing, but a logo has no use for any of it.
 */
const SVG_ACTIVE = /<script\b|<foreignObject\b|\son[a-z]+\s*=|javascript:|<!ENTITY/i;

function sizeOf(type: LogoType, bytes: Uint8Array) {
  if (type !== 'image/svg+xml') {
    const size = imageSize(bytes);
    return size && size.format === (type === 'image/png' ? 'png' : 'jpg') ? size : null;
  }
  const text = new TextDecoder().decode(bytes);
  return SVG_ACTIVE.test(text) ? null : svgSize(text);
}

/** A logo as sent, `{ type, data }`, data its bytes in base64: checked, sized, and named by its hash. */
export async function checkLogo(input: unknown): Promise<Checked<Logo>> {
  const refused: Checked<Logo> = { ok: false, problems: [LOGO_PROBLEM] };
  if (!isRecord(input) || typeof input.data !== 'string') return refused;
  const type = LOGO_TYPES.find((t) => t === input.type);
  const bytes = type ? decode(input.data) : null;
  if (!type || !bytes?.length || bytes.length > LOGO_MAX_BYTES) return refused;
  const size = sizeOf(type, bytes);
  if (!size) return refused;
  const id = hex(await sha256(input.data)).slice(0, 16);
  return { ok: true, value: { type, width: size.width, height: size.height, id, data: base64(bytes) } };
}

/** A stored logo's meta, or null for anything that is not a well-formed one. */
export function readLogoMeta(json: string | null): LogoMeta | null {
  if (!json) return null;
  try {
    const m = JSON.parse(json) as Record<string, unknown>;
    const type = LOGO_TYPES.find((t) => t === m.type);
    const ok = type && typeof m.id === 'string' && number(String(m.width)) && number(String(m.height));
    return ok ? { type, width: Number(m.width), height: Number(m.height), id: m.id as string } : null;
  } catch {
    return null;
  }
}

/** A logo's bytes from their base64. */
export const logoBytes = (data: string): Uint8Array | null => decode(data);
