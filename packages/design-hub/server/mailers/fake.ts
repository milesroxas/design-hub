// A mailer for tests: it keeps every mail it is given and answers what the
// test sets, or never answers at all (a provider that hangs). Nothing leaves
// the process.
import type { Mail, Mailer, Sent } from '../mailer.ts';

export type FakeMailer = Mailer & {
  /** Every mail sent, in order. */
  sent: Mail[];
  /** What the next sends answer; `hang` never answers. */
  answer: Sent | 'hang' | 'throw';
};

export function fakeMailer(name = 'Test Studio'): FakeMailer {
  const mailer: FakeMailer = {
    name,
    sent: [],
    answer: 'sent',
    send(mail) {
      mailer.sent.push(mail);
      if (mailer.answer === 'hang') return new Promise<Sent>(() => {});
      if (mailer.answer === 'throw') return Promise.reject(new Error('fake mailer failed'));
      return Promise.resolve(mailer.answer);
    },
  };
  return mailer;
}
