import type { IconName } from '@kit/Icon';
import { Button } from '@kit/ui';
import { useEffect, useRef, useState } from 'react';

/**
 * Copying a prompt: not yet, copied, or by hand where the clipboard is out of reach. With `revert`, copied goes
 * back to not yet after that many ms, for a control that can be pressed again.
 */
export function usePromptCopy(prompt: string, revert?: number): ['no' | 'yes' | 'by hand', () => void] {
  const [copied, setCopied] = useState<'no' | 'yes' | 'by hand'>('no');
  useEffect(() => {
    if (copied !== 'yes' || !revert) return;
    const t = setTimeout(() => setCopied('no'), revert);
    return () => clearTimeout(t);
  }, [copied, revert]);
  // Through a promise, so a missing clipboard API lands in the same fallback as a refusal.
  const copy = () =>
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(prompt))
      .then(
        () => setCopied('yes'),
        () => setCopied('by hand'),
      );
  return [copied, copy];
}

/**
 * A setup step the hub cannot take itself, as a prompt Studio copies and
 * pastes to Claude: one button copies it, and says so. Where the clipboard
 * is out of reach (no secure context, or the browser refuses), the prompt
 * shows whole in a field, focused and selected, to copy by hand.
 */
export function AgentPrompt({
  prompt,
  label = 'Copy a prompt for Claude',
  copiedLabel = 'Copied. Paste it to Claude.',
  kind = 'secondary',
  size = 'sm',
  icon,
  iconSize,
  hint,
  about,
  buttonClassName,
  fieldClassName,
}: {
  prompt: string;
  label?: string;
  /** What the button says once copied: shorter where the button must keep its width, as in a row. */
  copiedLabel?: string;
  kind?: 'primary' | 'secondary' | 'tertiary';
  size?: 'sm' | null;
  /** Leads the label; a check replaces it once copied. */
  icon?: IconName;
  iconSize?: number;
  /** What pressing does, read after the label, for a label that names the goal rather than the copy. */
  hint?: string;
  /** What a label shared by many buttons is about, for its accessible name: a project's name on its Work on this. */
  about?: string;
  buttonClassName?: string;
  fieldClassName?: string;
}) {
  const [copied, copy] = usePromptCopy(prompt);
  const done = copied === 'yes';
  if (copied === 'by hand')
    return (
      <div className="agent-prompt" aria-live="polite">
        <ByHand prompt={prompt} className={fieldClassName} />
      </div>
    );
  const said = done ? { label: copiedLabel, icon: icon && ('check' as const) } : { label, icon };
  return (
    <div className="agent-prompt" aria-live="polite">
      <Button
        kind={kind}
        size={size}
        icon={said.icon}
        iconSize={iconSize}
        title={hint}
        aria-label={nameOf(label, about, done)}
        aria-description={hint}
        className={buttonClassName}
        label={said.label}
        onClick={copy}
      />
    </div>
  );
}

/** The button's accessible name where its label is shared by many: the label and what it is about, until it says Copied. */
const nameOf = (label: string, about: string | undefined, done: boolean) =>
  about && !done ? `${label}: ${about}` : undefined;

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
