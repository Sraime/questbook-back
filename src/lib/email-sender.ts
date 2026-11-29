import type { FastifyBaseLogger } from 'fastify';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/// Abstracted for the same reason as `GoogleVerifier`: tests must be able to
/// assert on what would have been sent without reaching the network.
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

/// Resend's REST API is called directly rather than through their SDK: one
/// `fetch` against a documented endpoint is less to carry than a dependency,
/// and this codebase deliberately keeps its dependency list short.
///
/// `replyTo` matters to filters as much as to people: a message nobody can
/// answer is one of the marks of phishing. Empty means no header at all,
/// rather than one pointing at a mailbox that does not exist.
export function createResendEmailSender(options: {
  apiKey: string;
  from: string;
  replyTo: string;
  logger: FastifyBaseLogger;
}): EmailSender {
  return {
    async send(message) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: options.from,
          ...(options.replyTo ? { reply_to: options.replyTo } : {}),
          to: [message.to],
          subject: message.subject,
          html: message.html,
          text: message.text,
        }),
      });

      if (!response.ok) {
        // Resend's error body can echo the recipient address. Status is
        // enough to diagnose an unverified domain without logging PII.
        throw new Error(`Resend refused the message (${response.status})`);
      }
    },
  };
}

/// Used whenever `RESEND_API_KEY` is unset, so a developer can exercise the
/// whole invitation flow — link included — without an email account.
export function createLoggingEmailSender(logger: FastifyBaseLogger): EmailSender {
  return {
    async send(message) {
      // Le corps en clair, sans quoi la promesse ci-dessus n'en est pas une :
      // c'est la seule copie du lien d'invitation, dont seul le hash est en
      // base. Ce sender ne tourne qu'en l'absence de cle d'API.
      logger.info(
        { subject: message.subject, to: message.to, text: message.text },
        'Email not sent: no RESEND_API_KEY configured',
      );
    },
  };
}
