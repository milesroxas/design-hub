// `design-hub studio brand`: the studio's name and logo, as its owner sets
// them on the studio's Settings page, written straight to the studio's store
// with the folder's keys. Every page reads them from the store, so no deploy
// is needed: the hubs show a change on their next load, the sign-in pages
// within a minute. studio.json's name follows a new name.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { base64 } from '../../core/bytes.ts';
import { type Brand, LOGO_MAX_BYTES, type LogoType } from '../../core/review/brand.ts';
import { KEY_HOLDER } from '../../core/review/model.ts';
import { localStudio } from '../../server/local.ts';
import { CliError } from './cli.ts';
import { openReview, type StudioDeps } from './studio-deps.ts';
import { findStudio, studioHost, writeStudio } from './studios.ts';

export type BrandFlags = { studio?: string; name?: string; logo?: string; 'remove-logo'?: boolean };

const TYPES: Record<string, LogoType> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

const SHRINK =
  'Export a smaller PNG (on a Mac: sips -Z 512 <file> --out <smaller>.png) or an SVG, or upload it on the studio’s Settings page, which shrinks it.';

/** The logo file as the service takes it, `{ type, data }`: refused here when it is not a picture the store keeps. */
function readLogo(path: string): { type: LogoType; data: string } {
  if (!existsSync(path) || !statSync(path).isFile())
    throw new CliError(`No file at ${path}.`, { fix: 'Give --logo the path of a PNG, JPEG or SVG.' });
  const type = TYPES[extname(path).toLowerCase()];
  if (!type) throw new CliError('The logo must be a .png, .jpg or .svg file.', { fix: SHRINK });
  const bytes = readFileSync(path);
  if (bytes.length > LOGO_MAX_BYTES)
    throw new CliError(`The logo is ${Math.ceil(bytes.length / 1024)} KB; the most is 40 KB.`, {
      fix: SHRINK,
    });
  return { type, data: base64(new Uint8Array(bytes)) };
}

/** What the command prints of the brand: the name, and the logo's address on the studio's host. */
const shown = (brand: Brand, host: string) => ({
  name: brand.name,
  logo: brand.logo ? { url: `https://${host}${brand.logo.src}`, wide: brand.logo.wide } : null,
});

export async function brand(flags: BrandFlags, deps: StudioDeps) {
  if (flags.logo && flags['remove-logo']) throw new CliError('Give --logo or --remove-logo, not both.');
  const studio = findStudio(deps.home, flags.studio, deps.cwd);
  const { config } = studio;
  const input: Record<string, unknown> = {};
  if (flags.name !== undefined) input.name = flags.name;
  if (flags.logo) input.logo = readLogo(resolve(deps.cwd, flags.logo));
  if (flags['remove-logo']) input.logo = null;
  const review = await openReview(deps, studio);
  // The folder's keys act as the owner (KEY_HOLDER), as every studio command does.
  const keys = localStudio(KEY_HOLDER, config.name);
  const changed = Object.keys(input).length > 0;
  const now = changed ? await review.setBrand(keys, input) : await review.brand();
  const renamed = now.name !== null && flags.name !== undefined && now.name !== config.name;
  if (renamed) writeStudio(studio.dir, { ...config, name: now.name as string });
  return {
    studio: config.slug,
    changed,
    brand: shown(now, studioHost(config.apex)),
    studioJson: renamed ? 'updated' : 'kept',
    next: changed
      ? 'Saved. The studio hub and every client’s hub show it on their next load, the sign-in pages within a minute. No deploy needed.'
      : 'This is the studio’s brand now. Change it with --name, --logo or --remove-logo.',
  };
}
