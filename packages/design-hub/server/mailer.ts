// The one port mail goes through (email.md, E12): a studio site sends when it
// has a mail key and a sender, and never otherwise. Resend is its first
// adapter (server/mailers/resend.ts). A send never throws and answers sent,
// refused or down; whoever sends records the answer for Studio (recordMail),
// and a person is never shown it (E7).
import { escapeHtml } from '../core/html.ts';
import { CODE } from '../core/review/model.ts';
import type { Sent } from '../core/review/service.ts';
import { resendMailer } from './mailers/resend.ts';

export type { Sent };

/** One mail. `key` is its idempotency key: the same key twice is one mail. */
export type Mail = { to: string; subject: string; text: string; html: string; key: string };

export interface Mailer {
  /** Who the mail is from, as the studio names itself: the name in MAIL_FROM. */
  readonly name: string;
  /** Never throws: an answer the adapter does not know is refused; none in 5 seconds, or a network error, is down. */
  send(mail: Mail): Promise<Sent>;
}

/** The name in a sender (`Suits & Sandals <signin@mail.example.com>`), or its address when it has none. */
export function senderName(from: string): string {
  const named = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return (named?.[1] || named?.[2] || from).trim();
}

/** The studio's mailer: null unless both RESEND_API_KEY and MAIL_FROM are set, so a studio that wants only links sets up nothing. */
export function chooseMailer(env: Record<string, string | undefined>, fetcher?: typeof fetch): Mailer | null {
  const key = env.RESEND_API_KEY?.trim();
  const from = env.MAIL_FROM?.trim();
  if (!key || !from) return null;
  return { name: senderName(from), ...resendMailer({ key, from, ...(fetcher ? { fetcher } : {}) }) };
}

/** A code as it is read aloud: two groups of four. */
const spacedCode = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;

/**
 * The code mail (email.md, section 3): the studio's name, the code in two
 * groups of four, how long it lasts, and one line to ignore it. No link, no
 * tracking, no image. The subject starts with the code, so it reads from a
 * notification. `key` is the person and the code's hash, so each new code is
 * a new mail and a second send of one code is not.
 */
export function codeMail(studio: string, to: string, code: string, key: string): Mail {
  const spaced = spacedCode(code);
  const subject = `${spaced} is your sign-in code for ${studio}`;
  const lasts = `It works once, for ${CODE.minutes} minutes.`;
  const ignore = 'If you did not ask for it, you can ignore this email.';
  const text = `Your sign-in code for ${studio}:\n\n${spaced}\n\n${lasts}\n\n${ignore}\n`;
  const font = 'font-family:-apple-system,BlinkMacSystemFont,&quot;Segoe UI&quot;,Helvetica,Arial,sans-serif';
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:32px 16px;background:#ffffff;color:#171717;${font};font-size:14px;line-height:20px">
<div style="max-width:360px;margin:0 auto">
<p style="margin:0 0 16px">Your sign-in code for ${escapeHtml(studio)}:</p>
<p style="margin:0 0 16px;font-size:28px;line-height:36px;font-weight:600;letter-spacing:.08em;font-variant-numeric:tabular-nums">${spaced}</p>
<p style="margin:0 0 8px;color:#585858">${lasts}</p>
<p style="margin:0;color:#585858">${ignore}</p>
</div>
</body>
</html>
`;
  return { to, subject, text, html, key: `code-${key}` };
}
