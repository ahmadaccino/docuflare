export interface SendEmailBinding {
  send(message: {
    from: string;
    to: string | string[];
    subject: string;
    text?: string;
    html?: string;
  }): Promise<{ messageId?: string }>;
}

export interface Env {
  DB: D1Database;
  DOCS: R2Bucket;
  ASSETS: Fetcher;
  /** Optional Cloudflare Email Sending binding. When absent, signing links are shown for manual sharing. */
  SEND_EMAIL?: SendEmailBinding;
  /** Verified sender address for the SEND_EMAIL binding. */
  EMAIL_FROM?: string;
  /** Optional public origin for links created without a triggering request. */
  APP_URL?: string;
  /** Optional secret used to encrypt stored email provider credentials at rest (AES-GCM). */
  APP_SECRET?: string;
}
