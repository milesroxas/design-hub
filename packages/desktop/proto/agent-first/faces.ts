// PROTOTYPE. A picture of each prototype, as its page looked when it was last open.
const all = import.meta.glob<string>('./faces/*.jpg', { eager: true, query: '?url', import: 'default' });
export const faceOf = (slug: string | null) => (slug ? all[`./faces/${slug}.jpg`] : undefined);
