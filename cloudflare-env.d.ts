declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    GOOGLE_CLIENT_ID?: string;
    PRIVACY_CONTROLLER_NAME?: string;
    PRIVACY_CONTROLLER_EMAIL?: string;
    PRIVACY_LEGAL_BASES?: string;
    PRIVACY_RETENTION_SUMMARY?: string;
    INVITE_REQUEST_RETENTION_DAYS?: string;
    CSP_MODE?: string;
    BUCKET?: R2Bucket;
    WEB_PUSH_PUBLIC_KEY?: string;
    WEB_PUSH_PRIVATE_KEY?: string;
    WEB_PUSH_SUBJECT?: string;
  }
}
