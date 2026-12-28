// The one port mail goes through (email.md, E12): a studio site sends when it
// has a mail key and a sender, and never otherwise. Resend is its first
// adapter (server/mailers/resend.ts). A send never throws and answers sent,
// refused or down; whoever sends records the answer for Studio (recordMail),
// and a person is never shown it (E7).
import { escapeHtml } from '../core/html.ts';
import { CODE, type Person } from '../core/review/model.ts';
import type { Review, Sent } from '../core/review/service.ts';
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

/** What a Studio person gets, said under the invite's headline. */
export const STUDIO_SEES = 'You will see every client’s projects.';

/** The invite's headline, the mail's and the link page's: what the person is invited to. */
export const inviteHeadline = (person: Pick<Person, 'kind' | 'team'>) =>
  person.kind === 'studio' ? 'Join the studio' : `Review prototypes for ${person.team}`;

/** Surface's look (shell/surface.css) as a mail can carry it: hex, since mail clients drop oklch and variables. Yellow is the one button. */
const LOOK = {
  page: '#f9f8f5',
  ink: '#0a1020',
  quiet: '#5b605a',
  next: '#f1d85b',
  font: 'font-family:Geist,-apple-system,BlinkMacSystemFont,&quot;Segoe UI&quot;,Helvetica,Arial,sans-serif',
};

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
  const lasts = `It works once and lasts ${CODE.minutes} minutes.`;
  const ignore = 'If you did not ask for it, ignore this email.';
  const text = `Your sign-in code for ${studio}:\n\n${spaced}\n\n${lasts}\n\n${ignore}\n`;
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:32px 16px;background:${LOOK.page};color:${LOOK.ink};${LOOK.font};font-size:14px;line-height:20px">
<div style="max-width:360px;margin:0 auto">
<p style="margin:0 0 16px">Your sign-in code for ${escapeHtml(studio)}:</p>
<p style="margin:0 0 16px;font-size:28px;line-height:36px;font-weight:600;letter-spacing:.08em;font-variant-numeric:tabular-nums">${spaced}</p>
<p style="margin:0 0 8px;color:${LOOK.quiet}">${lasts}</p>
<p style="margin:0;color:${LOOK.quiet}">${ignore}</p>
</div>
</body>
</html>
`;
  return { to, subject, text, html, key: `code-${key}` };
}

/**
 * The invite (email.md, E10): what they are invited to, by whom and as whom,
 * their one-time link as one button and as plain text, that it works once
 * on one device, and the address to sign in at with this email from then
 * on: their client's own host, or the studio's for a Studio person, never
 * another's. A Client reviews their team's prototypes; a Studio person
 * joins the studio and sees every client. Its headline is the link page's
 * (inviteHeadline). No tracking, no image. `key` is the person's id: one
 * add, one mail.
 */
export function inviteMail(
  studio: string,
  person: Pick<Person, 'id' | 'name' | 'kind' | 'team'> & { email: string },
  link: string,
  address: string,
): Mail {
  const studioPerson = person.kind === 'studio';
  const subject = studioPerson ? `Join the ${studio} studio` : inviteHeadline(person);
  const title = inviteHeadline(person);
  const sees = studioPerson ? ` ${STUDIO_SEES}` : '';
  const lead = `${studio} invited you as ${person.name}.${sees} This link works once, on one device.`;
  const home = `https://${address}`;
  const text = `${title}\n\n${lead}\n\n${link}\n\nNext time, sign in with your email at ${home}\n`;
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:32px 16px;background:${LOOK.page};color:${LOOK.ink};${LOOK.font};font-size:14px;line-height:20px">
<div style="max-width:360px;margin:0 auto">
<p style="margin:0 0 12px;color:${LOOK.quiet}">${escapeHtml(studio)}</p>
<p style="margin:0 0 8px;font-size:22px;line-height:30px;font-weight:600;overflow-wrap:anywhere">${escapeHtml(title)}</p>
<p style="margin:0 0 20px">${escapeHtml(lead)}</p>
<p style="margin:0 0 20px"><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;line-height:20px;border-radius:4px;background:${LOOK.next};color:${LOOK.ink};font-weight:500;text-decoration:none">Sign in</a></p>
<p style="margin:0 0 20px">Next time, sign in with your email at <a href="${escapeHtml(home)}" style="color:${LOOK.ink}">${escapeHtml(address)}</a>.</p>
<p style="margin:0 0 4px;font-size:13px;line-height:20px;color:${LOOK.quiet}">If the button does not open, paste this link into your browser:</p>
<p style="margin:0;font-size:13px;line-height:20px;color:${LOOK.quiet};word-break:break-all">${escapeHtml(link)}</p>
</div>
</body>
</html>
`;
  return { to: person.email, subject, text, html, key: `invite-${person.id}` };
}

/** What an add says of the invite: what the mailer answered, or off when none was sent. */
export type Mailed = Sent | 'off';

/**
 * Sends one mail and records the answer for Studio (recordMail, email.md,
 * "When mail breaks"): the one way the studio's mail goes out, a code's or an
 * invite's. Never rejects: a mailer that throws is down, and a record that
 * fails is logged, so the answer stands whatever the store does.
 */
export async function sendAndRecord(
  mailer: Mailer,
  review: Pick<Review, 'recordMail'>,
  mail: Mail,
): Promise<Sent> {
  const answer = await mailer.send(mail).catch(() => 'down' as const);
  await review.recordMail(answer).catch((error: unknown) => console.error('[mail] not recorded:', error));
  return answer;
}

/**
 * Mails a new person their invite, with their link on `home`, the host they
 * sign in on, and records the answer as a code's is (sendAndRecord). Waits
 * for the send, since whoever adds is Studio (E7 is about the person signing
 * in). Never throws: the person and their link stand whatever happens.
 */
export const sendInvite = (
  mailer: Mailer,
  review: Pick<Review, 'recordMail'>,
  person: Person & { email: string },
  token: string,
  home: string,
): Promise<Sent> =>
  sendAndRecord(mailer, review, inviteMail(mailer.name, person, `https://${home}/invite/${token}`, home));
