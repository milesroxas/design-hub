import type { IconName } from '@kit/Icon';
import { Button } from '@kit/ui';
import { useEffect, useRef, useState } from 'react';

/**
 * A setup step the hub cannot take itself, as a prompt Studio copies and
 * pastes to Claude: one button copies it, and says so. Where the clipboard
 * is out of reach (no secure context, or the browser refuses), the prompt
 * shows whole in a field, focused and selected, to copy by hand.
 */
export function AgentPrompt({
  prompt,
  label = 'Copy a prompt for Claude',
  kind = 'secondary',
  size = 'sm',
  icon,
  iconSize,
  hint,
  buttonClassName,
  fieldClassName,
}: {
  prompt: string;
  label?: string;
  kind?: 'primary' | 'secondary' | 'tertiary';
  size?: 'sm' | null;
  /** Leads the label; a check replaces it once copied. */
  icon?: IconName;
  iconSize?: number;
  /** What pressing does, read after the label, for a label that names the goal rather than the copy. */
  hint?: string;
  buttonClassName?: string;
  fieldClassName?: string;
}) {
  const [copied, setCopied] = useState<'no' | 'yes' | 'by hand'>('no');
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (copied !== 'by hand') return;
    field.current?.focus();
    field.current?.select();
  }, [copied]);
  // Through a promise, so a missing clipboard API lands in the same fallback as a refusal.
  const copy = () =>
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(prompt))
      .then(
        () => setCopied('yes'),
        () => setCopied('by hand'),
      );
  return (
    <div className="agent-prompt" aria-live="polite">
      {copied === 'by hand' ? (
        <>
          <p className="agent-prompt-note">Copy it from here, then paste it to Claude.</p>
          <textarea
            ref={field}
            className={['textarea agent-prompt-field', fieldClassName].filter(Boolean).join(' ')}
            readOnly
            rows={3}
            value={prompt}
            aria-label="Prompt for Claude"
            onFocus={(e) => e.currentTarget.select()}
          />
        </>
      ) : (
        <Button
          kind={kind}
          size={size}
          icon={icon && (copied === 'yes' ? 'check' : icon)}
          iconSize={iconSize}
          title={hint}
          aria-description={hint}
          className={buttonClassName}
          label={copied === 'yes' ? 'Copied. Paste it to Claude.' : label}
          onClick={copy}
        />
      )}
    </div>
  );
}
