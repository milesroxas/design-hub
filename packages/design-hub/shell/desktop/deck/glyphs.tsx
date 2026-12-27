// The editor's own few glyphs, for what the kit's icon set has none of: lining
// things up. Drawn on the same 24px grid and stroke.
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
