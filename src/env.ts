export interface SendEmailBinding {
  send(message: {
    to: string;
    from: string;
    subject: string;
    text: string;
  }): Promise<void>;
}

export interface Env {
  DB: D1Database;
  DOCS: R2Bucket;
  ASSETS: Fetcher;
  /** Optional Cloudflare Email Sending binding. When absent, signing links are shown for manual sharing. */
  SEND_EMAIL?: SendEmailBinding;
  /** Verified sender address for the SEND_EMAIL binding. */
  EMAIL_FROM?: string;
}
