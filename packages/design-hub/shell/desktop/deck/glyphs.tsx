// The editor's own few glyphs, for what the kit's icon set has none of: lining
// things up, undo and redo, and play. Drawn on the same 24px grid and stroke.
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Edge } from '../../../core/deck-edit';

const LINES: Record<Edge, string> = {
  left: 'M4 3v18M8 8h12M8 16h7',
  center: 'M12 3v18M6 8h12M8.5 16h7',
  right: 'M20 3v18M4 8h12M9 16h7',
  top: 'M3 4h18M8 8v12M16 8v7',
  middle: 'M3 12h18M8 6v12M16 8.5v7',
  bottom: 'M3 20h18M8 4v12M16 9v7',
};

export const AlignGlyph = ({ edge }: { edge: Edge }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d={LINES[edge]} stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

const TURNS = {
  back: 'M4 9h10a6 6 0 0 1 0 12h-4M4 9l5-5M4 9l5 5',
  on: 'M20 9H10a6 6 0 0 0 0 12h4M20 9l-5-5M20 9l-5 5',
};

export const TurnGlyph = ({ to }: { to: keyof typeof TURNS }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d={TURNS[to]} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const PlayGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M7 4.5v15a1 1 0 0 0 1.53.85l12-7.5a1 1 0 0 0 0-1.7l-12-7.5A1 1 0 0 0 7 4.5Z" />
  </svg>
);

type GlyphButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  kind?: 'primary' | 'tertiary';
  children: ReactNode;
};

/** The kit's icon button, for a glyph of the editor's own. */
export const GlyphButton = ({ label, kind = 'tertiary', ...rest }: GlyphButtonProps) => (
  <button
    type="button"
    className={`btn btn-${kind} btn-sm btn-icon`}
    aria-label={label}
    title={label}
    {...rest}
  />
);
