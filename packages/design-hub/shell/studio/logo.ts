// A logo file as the studio's store takes it (core/review/brand.ts): an SVG as
// it is, and any other picture redrawn as a PNG no larger than it needs, so
// a photo-sized export still fits the store's 40 KB.
import { LOGO_MAX_BYTES } from '../../core/review/brand';

/** The longest side a redrawn logo starts at: twice the largest it shows, for sharp screens. */
const START = 512;
/** The shortest it may shrink to before the logo is refused as too detailed. */
const FLOOR = 96;

/** Why a logo cannot be used, in the person's words. */
class LogoError extends Error {}

const base64Of = (blob: Blob) =>
  new Promise<string>((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => failed(new LogoError('That file could not be read.'));
    reader.readAsDataURL(blob);
  });

const pictureOf = (file: File) =>
  new Promise<HTMLImageElement>((done, failed) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      done(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      failed(new LogoError('That file is not a picture this browser can open. Use a PNG, JPEG or SVG.'));
    };
    img.src = url;
  });

/** The picture redrawn as a PNG whose longest side is `side`, never larger than it was. */
function redraw(img: HTMLImageElement, side: number): Promise<Blob | null> {
  const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob(done, 'image/png'));
}

/** The smallest redraw that fits, from START down to FLOOR. */
async function shrunk(file: File): Promise<Blob> {
  const img = await pictureOf(file);
  for (let side = START; side >= FLOOR; side = Math.floor(side * 0.75)) {
    const blob = await redraw(img, side);
    if (blob && blob.size <= LOGO_MAX_BYTES) return blob;
  }
  throw new LogoError('That picture is too detailed to keep as a logo. Use a simpler PNG or an SVG.');
}

/** What `studio.brand` takes as `logo`: `{ type, data }`. */
export async function logoUpload(file: File): Promise<{ type: string; data: string }> {
  if (file.type === 'image/svg+xml') {
    if (file.size > LOGO_MAX_BYTES)
      throw new LogoError('That SVG is over 40 KB. Use a simpler one, or a PNG.');
    return { type: file.type, data: await base64Of(file) };
  }
  // A small PNG or JPEG goes as it is, so nothing is lost; anything else is redrawn.
  const small = (file.type === 'image/png' || file.type === 'image/jpeg') && file.size <= LOGO_MAX_BYTES;
  const blob = small ? file : await shrunk(file);
  return { type: blob.type, data: await base64Of(blob) };
}
