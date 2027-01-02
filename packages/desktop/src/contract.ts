// The package's side of the bridge, by its source: the messages, the records and the edits
// (`packages/design-hub/core/desktop.ts`). The app speaks the number a project answers.

export { type Ask as Request, askText, checkAsk, readAskLink } from '../../design-hub/core/asks.ts';
export type { Row } from '../../design-hub/core/cascade.ts';
export { STATUSES } from '../../design-hub/core/catalog.ts';
export { CONCEPTS_DIR, conceptFolder, conceptIn, conceptName } from '../../design-hub/core/concepts.ts';
export {
  type Ask,
  type Box,
  CONCEPTS_PATH,
  type Concept,
  type ConceptDo,
  type ConceptDone,
  DECK_PATH,
  type DeckDo,
  type DeckDone,
  type Dial,
  type DialPanel,
  type Edit,
  type EditorAsk,
  isSealed,
  type Moved,
  type PageState,
  type Picked,
  type Place,
  type Preview,
  type PrototypeDo,
  seal,
  type Tell,
  type Token,
} from '../../design-hub/core/desktop.ts';
export { featureTitle } from '../../design-hub/core/feature.ts';
export type { DeckFor } from '../../design-hub/core/review/decks.ts';
export { emailOf, INTERNAL_SPACE, isStudioClient } from '../../design-hub/core/review/model.ts';
export { slugOf } from '../../design-hub/core/review/requests.ts';
export {
  byOrder,
  dateOf,
  type Item as Listing,
  milestonesOf,
  statusLabel,
  waits,
} from '../../design-hub/shell/milestones.ts';
export { isBehind } from '../../design-hub/shell/release.ts';
