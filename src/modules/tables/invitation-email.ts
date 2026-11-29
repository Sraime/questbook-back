import type { EmailMessage } from '../../lib/email-sender.js';

export interface InvitationEmailInput {
  to: string;
  tableTitle: string;
  inviterName: string;
  acceptUrl: string;
  /// How long the link lives, which the footer promises.
  ttlDays: number;
  privacyUrl: string;
  /// Empty when nobody reads the answers: the footer then does not ask for one.
  contactEmail: string;
}

/// Escapes the values interpolated into the HTML body. A table title is
/// free text chosen by another user, so it reaches this template untrusted.
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/// One message whoever receives it: the link no longer cares which account
/// opens it, so there is nothing to tell an unknown mailbox that a known one
/// would not need too.
///
/// The footer is there for spam filters as much as for people. A stranger
/// writing to someone who asked for nothing, with a single button towards a
/// tokened link, is the very shape of phishing: saying who sends it, why, and
/// what to do if it was not expected is what a legitimate message does.
export function renderInvitationEmail(input: InvitationEmailInput): EmailMessage {
  const title = escapeHtml(input.tableTitle);
  const inviter = escapeHtml(input.inviterName);
  const url = escapeHtml(input.acceptUrl);
  const privacyUrl = escapeHtml(input.privacyUrl);
  const contact = escapeHtml(input.contactEmail);

  const why = `Tu reçois ce message parce que ${input.inviterName} a saisi ton adresse e-mail dans Questbook, une application de jeu de rôle sur table éditée par NextUs, pour t’inviter à sa table.`;
  const unexpected = `Tu ne t’y attendais pas ? Ignore-le : aucun compte n’est créé, l’invitation expire d’elle-même dans ${input.ttlDays} jours, et ton adresse est alors effacée.`;
  const answer = input.contactEmail
    ? `Une question, un abus ? Réponds à ce message ou écris à ${input.contactEmail}.`
    : null;

  return {
    to: input.to,
    subject: `${input.inviterName} t'invite à rejoindre « ${input.tableTitle} »`,
    text: [
      `${input.inviterName} t'invite à rejoindre sa table « ${input.tableTitle} » sur Questbook.`,
      '',
      `Ouvre ce lien depuis ton téléphone : ${input.acceptUrl}`,
      '',
      'Il t’emmène dans Questbook, ou vers le store pour l’installer si tu ne l’as pas encore.',
      'Ce lien est personnel et ne sert qu’une fois : une fois la table rejointe, il ne fonctionne plus.',
      '',
      '--',
      why,
      unexpected,
      ...(answer ? [answer] : []),
      `Politique de confidentialité : ${input.privacyUrl}`,
    ].join('\n'),
    html: `<!doctype html>
<html lang="fr">
  <body style="margin:0;padding:24px;background:#f4ecd8;font-family:Georgia,serif;color:#2b2118">
    <div style="max-width:520px;margin:0 auto;background:#fbf6ea;border:3px solid #6b4f2a;border-radius:10px;padding:28px">
      <h1 style="margin:0 0 16px;font-size:20px">Une table t'attend sur Questbook</h1>
      <p style="margin:0 0 16px;line-height:1.5">
        <strong>${inviter}</strong> t'invite à rejoindre sa table
        <strong>« ${title} »</strong>.
      </p>
      <p style="margin:0 0 24px">
        <a href="${url}" style="display:inline-block;background:#c8912f;color:#2b2118;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:bold">
          Rejoindre la table
        </a>
      </p>
      <p style="margin:0 0 8px;font-size:13px;color:#6b5c48;line-height:1.5">
        Ouvre ce lien depuis ton téléphone : il t'emmène dans Questbook, ou
        vers le store pour l'installer si tu ne l'as pas encore.
      </p>
      <p style="margin:0;font-size:13px;color:#6b5c48;line-height:1.5">
        Ce lien est personnel et ne sert qu'une fois.
      </p>
    </div>
    <div style="max-width:520px;margin:16px auto 0;font-size:12px;color:#6b5c48;line-height:1.5">
      <p style="margin:0 0 8px">
        Tu reçois ce message parce que <strong>${inviter}</strong> a saisi ton
        adresse e-mail dans Questbook, une application de jeu de rôle sur table
        éditée par NextUs, pour t'inviter à sa table.
      </p>
      <p style="margin:0 0 8px">
        Tu ne t'y attendais pas ? Ignore-le : aucun compte n'est créé,
        l'invitation expire d'elle-même dans ${input.ttlDays} jours, et ton
        adresse est alors effacée.
      </p>${
        answer
          ? `
      <p style="margin:0 0 8px">
        Une question, un abus ? Réponds à ce message ou écris à
        <a href="mailto:${contact}" style="color:#6b5c48">${contact}</a>.
      </p>`
          : ''
      }
      <p style="margin:0">
        <a href="${privacyUrl}" style="color:#6b5c48">Politique de confidentialité</a>
      </p>
    </div>
  </body>
</html>`,
  };
}
