/**
 * Development EmailSender: writes each message to the console (or any `write`), sends nothing. It prints the
 * subject and the body (the link), never the recipient address (0235 D16).
 */
import type { EmailSender } from '../types';

export function consoleEmailSender(write: (line: string) => void = (l) => console.log(l)): EmailSender {
  return {
    send(m): Promise<void> {
      write(`[sync-server email] subject: ${m.subject}\n${m.text}`);
      return Promise.resolve();
    },
  };
}
