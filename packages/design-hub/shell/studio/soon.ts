// What the studio page shows before slice 4 of docs/plans/studio-members.md
// builds the work behind it: Remove from studio's GitHub line, and the page
// as a member sees it on a first visit. `SOON` is true in `design-hub dev`
// only, where Vite sets DEV; a built studio drops every branch behind it, so
// none of this reaches a deployed studio. Slice 4 replaces each sample here
// with the studio's own answer and deletes the file.
import type { Role } from '../../core/review/model';

export const SOON: boolean = import.meta.env.DEV;

const asked = (name: string) => (SOON ? new URLSearchParams(location.search).get(name) : null);

/** `?as=member` in dev shows the page as a member on their first visit sees it: no owner controls, no Mac yet. */
export const previewRole = (role: Role | null): Role | null => (asked('as') === 'member' ? 'member' : role);
export const firstVisit = (): boolean => asked('as') === 'member';
