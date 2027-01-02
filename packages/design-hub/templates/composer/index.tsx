import { Composer } from '@kit/Composer';
import { canvas } from './composer.json';

export default function Prototype() {
  return <Composer prototype="{{slug}}" canvas={canvas} />;
}
