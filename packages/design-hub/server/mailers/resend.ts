// The Resend adapter of the mailer port (server/mailer.ts), by fetch, no SDK
// (email.md, E12). What each answer means is from the learning test
// (email-findings.md, d): a 200 with an `id` is a mail Resend took; every
// other status, 4xx, 429 and 5xx alike, is refused, read by the status since
// two of its errors carry no `name`; no answer in 5 seconds, or a network
// error, is down. It never throws, and nothing it logs or answers repeats
// the key.
import type { Sent } from '../../core/review/service.ts';

const ENDPOINT = 'https://api.resend.com/emails';
const TIMEOUT_MS = 5_000;

type Mail = { to: string; subject: string; text: string; html: string; key: string };

export type ResendOptions = {
  /** The send-only key (RESEND_API_KEY). */
  key: string;
  /** The sender, `Name <address>` (MAIL_FROM). */
  from: string;
  fetcher?: typeof fetch;
  /** How long a send may take before it is down; tests shorten it. */
  timeoutMs?: number;
};

/** A 200 whose body names the mail Resend made. */
async function made(response: Response): Promise<boolean> {
  const body = (await response.json().catch(() => null)) as { id?: unknown } | null;
  return typeof body?.id === 'string' && body.id !== '';
}

export function resendMailer({ key, from, fetcher = fetch, timeoutMs = TIMEOUT_MS }: ResendOptions) {
  async function post(mail: Mail, signal: AbortSignal): Promise<Sent> {
    const response = await fetcher(ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        // Held 24 hours by Resend: the same mail sent twice is one mail.
        'idempotency-key': mail.key,
      },
      body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
      signal,
    });
    if (response.status === 200 && (await made(response))) return 'sent';
    console.error('[mail] Resend refused a send:', response.status);
    return 'refused';
  }
  return {
    async send(mail: Mail): Promise<Sent> {
      const abort = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      // A fetch that ignores its signal still ends here: the timer answers down.
      const late = new Promise<Sent>((resolve) => {
        timer = setTimeout(() => {
          abort.abort();
          resolve('down');
        }, timeoutMs);
      });
      try {
        return await Promise.race([post(mail, abort.signal), late]);
      } catch {
        console.error('[mail] Resend did not answer.');
        return 'down';
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
