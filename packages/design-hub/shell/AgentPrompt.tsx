import type { IconName } from '@kit/Icon';
import { Button } from '@kit/ui';
import { useEffect, useRef } from 'react';
import type { Ask } from '../core/asks';
import { type Asked, useAsk } from './ask';

/** What the button says once pressed. */
const SAID: Partial<Record<Asked, string>> = {
  opening: 'Opening the app',
  copied: 'Copied. Paste it to Claude.',
};

/**
 * A step the hub cannot take itself, as one button that asks Claude for it:
 * in the desktop app, or by a prompt it copies (ask.ts), and says which.
 * Where the clipboard is out of reach (no secure context, or the browser
 * refuses), the prompt shows whole in a field, focused and selected, to copy
 * by hand.
 */
export function AgentPrompt({
  ask,
  label = 'Ask Claude',
  short,
  kind = 'secondary',
  size = 'sm',
  icon,
  iconSize,
  about,
  buttonClassName,
  fieldClassName,
}: {
  ask: Ask;
  label?: string;
  /** Say it in one word once pressed, where the button must keep its width, as in a row. */
  short?: boolean;
  kind?: 'primary' | 'secondary' | 'tertiary';
  size?: 'sm' | null;
  /** Leads the label; a check replaces it once pressed. */
  icon?: IconName;
  iconSize?: number;
  /** What a label shared by many buttons is about, for its accessible name: a project's name on its Work on this. */
  about?: string;
  buttonClassName?: string;
  fieldClassName?: string;
}) {
  const { asked, press, prompt, hint } = useAsk(ask);
  if (asked === 'by hand')
    return (
      <div className="agent-prompt" aria-live="polite">
        <ByHand prompt={prompt} className={fieldClassName} />
      </div>
    );
  const said = SAID[asked];
  return (
    <div className="agent-prompt" aria-live="polite">
      <Button
        kind={kind}
        size={size}
        icon={said ? icon && 'check' : icon}
        iconSize={iconSize}
        title={hint}
        aria-label={about && !said ? `${label}: ${about}` : undefined}
        aria-description={hint}
        className={buttonClassName}
        label={(short ? said?.split(/[ .]/)[0] : said) ?? label}
        onClick={press}
      />
    </div>
  );
}

/** The prompt whole, in a field that takes focus with its text selected, to copy by hand. */
export function ByHand({ prompt, className }: { prompt: string; className?: string }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <>
      <p className="agent-prompt-note">Copy it from here, then paste it to Claude.</p>
      <textarea
        ref={field}
        className={['textarea agent-prompt-field', className].filter(Boolean).join(' ')}
        readOnly
        rows={3}
        value={prompt}
        aria-label="Prompt for Claude"
        onFocus={(e) => e.currentTarget.select()}
      />
    </>
  );
}
