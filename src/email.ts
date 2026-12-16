import type { Env } from './env';

export type EmailStatus = 'sent' | 'not_configured' | 'failed';

export async function trySendSigningEmail(
  env: Env,
  input: { to: string; signerName: string; submissionName: string; url: string },
): Promise<EmailStatus> {
  if (!env.SEND_EMAIL || !env.EMAIL_FROM) return 'not_configured';
  try {
    await env.SEND_EMAIL.send({
      to: input.to,
      from: env.EMAIL_FROM,
      subject: `Please sign: ${input.submissionName}`,
      text: [
        `Hi ${input.signerName},`,
        '',
        `You have been asked to sign "${input.submissionName}".`,
        `Open your signing link: ${input.url}`,
        '',
        'If you were not expecting this request you can ignore this email.',
      ].join('\n'),
    });
    return 'sent';
  } catch (error) {
    console.error('Signing email failed to send', error instanceof Error ? error.message : 'unknown error');
    return 'failed';
  }
}
