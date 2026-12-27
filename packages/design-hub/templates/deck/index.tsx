import { Deck } from '@kit/Deck';
import deck from './deck.json';

const media = import.meta.glob<string>('./media/*', { eager: true, query: '?url', import: 'default' });

export default function Prototype() {
  return <Deck deck={deck} media={media} />;
}
