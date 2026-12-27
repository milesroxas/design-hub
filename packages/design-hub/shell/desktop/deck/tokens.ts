// The project's design tokens as the page has them: the names a deck may use
// for its colors and fonts.
import { useEffect, useState } from 'react';
import type { Token } from '../../../core/desktop';
import { readTokens } from '../elements';

export type Tokens = { colors: Token[]; fonts: Token[] };

const isColor = ({ resolved }: Token) => CSS.supports('color', resolved);
const isFont = ({ name, resolved }: Token) =>
  name.startsWith('--font') && CSS.supports('font-family', resolved);

export function useTokens(): Tokens {
  const [tokens, setTokens] = useState<Tokens>({ colors: [], fonts: [] });
  useEffect(() => {
    const read = () =>
      readTokens().then((all) => setTokens({ colors: all.filter(isColor), fonts: all.filter(isFont) }));
    void read().catch(() => {});
    // Claude, or the person's own editor, changed the project's tokens.
    const again = () => void read().catch(() => {});
    import.meta.hot?.on('vite:afterUpdate', again);
    return () => import.meta.hot?.off('vite:afterUpdate', again);
  }, []);
  return tokens;
}
