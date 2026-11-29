import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyBaseLogger } from 'fastify';
import { createResendEmailSender } from '../src/lib/email-sender.js';
import { renderInvitationEmail } from '../src/modules/tables/invitation-email.js';

const base = {
  to: 'ami@example.com',
  tableTitle: 'Les Inspecteurs <Chavillois>',
  inviterName: 'Robin',
  acceptUrl: 'https://questbook.example.com/invitations/abc',
  ttlDays: 14,
  privacyUrl: 'https://questbook.example.com/confidentialite',
};

describe('renderInvitationEmail', () => {
  it('does not ask for an answer nobody would read', () => {
    const message = renderInvitationEmail({ ...base, contactEmail: '' });

    expect(message.text).not.toContain('Réponds');
    expect(message.html).not.toContain('Réponds');
    expect(message.html).not.toContain('mailto:');
    // Le reste du pied de page tient sans elle.
    expect(message.text).toContain('Tu ne t’y attendais pas ?');
    expect(message.html).toContain('Politique de confidentialité');
  });

  it('escapes the free text it is given in the footer too', () => {
    const message = renderInvitationEmail({
      ...base,
      inviterName: '<b>Robin</b>',
      contactEmail: 'support@example.com',
    });

    expect(message.html).not.toContain('<b>Robin</b>');
    expect(message.html).toContain('&lt;b&gt;Robin&lt;/b&gt;');
  });
});

describe('createResendEmailSender', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const sendWith = async (replyTo: string): Promise<Record<string, unknown>> => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const sender = createResendEmailSender({
      apiKey: 're_test',
      from: 'Questbook <invitations@example.com>',
      replyTo,
      logger: {} as FastifyBaseLogger,
    });
    await sender.send({ to: 'ami@example.com', subject: 's', html: 'h', text: 't' });

    return JSON.parse(fetchMock.mock.calls[0][1].body as string);
  };

  it('gives Resend the address answers go to', async () => {
    expect((await sendWith('support@example.com')).reply_to).toBe('support@example.com');
  });

  it('sends no reply_to at all rather than an empty one', async () => {
    expect(await sendWith('')).not.toHaveProperty('reply_to');
  });
});
