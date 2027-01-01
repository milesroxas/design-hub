// Why a project did not open, and what to do about it.

import type { OpenError } from './api.ts';
import { Alert } from './icons.tsx';

export type Refusal = { to: { folder: string }; why: OpenError };

function wordsOf({ to: { folder }, why }: Refusal) {
  const name = folder.split('/').pop();
  if (why.why === 'update-design-hub')
    return {
      title: 'Update Design Hub first',
      body: `${name} is on Design Hub ${why.version ?? 'from before the app'}, which the app cannot open. Updating changes the project's package.json and lockfile.`,
      action: 'Update and open',
    };
  if (why.why === 'update-app')
    return {
      title: 'Update the app first',
      body: `${name} is on Design Hub ${why.version}, which is newer than this app knows. The app updates itself: quit and open it again.`,
      action: null,
    };
  if (why.why === 'not-a-project')
    return {
      title: `${name} is not a Design Hub project`,
      body: 'A project has Design Hub in its package.json and a prototypes folder. Choose its own folder, or make a new project with Add.',
      action: 'Choose another folder',
    };
  return { title: `${name} did not open`, body: why.message, action: 'Try again' };
}

export function Refused({
  refused,
  onAgain,
  onUpgrade,
}: {
  refused: Refusal;
  onAgain: () => void;
  onUpgrade: () => void;
}) {
  const { title, body, action } = wordsOf(refused);
  return (
    <div className="refused" role="alert">
      <span className="refused__icon">
        <Alert />
      </span>
      <div className="refused__words">
        <h2>{title}</h2>
        <p>{body}</p>
      </div>
      {action && (
        <div className="refused__actions">
          <button
            type="button"
            className="button button--primary"
            onClick={refused.why.why === 'update-design-hub' ? onUpgrade : onAgain}
          >
            {action}
          </button>
        </div>
      )}
    </div>
  );
}
