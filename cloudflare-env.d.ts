declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    GOOGLE_CLIENT_ID?: string;
    BUCKET?: R2Bucket;
    WEB_PUSH_PUBLIC_KEY?: string;
    WEB_PUSH_PRIVATE_KEY?: string;
    WEB_PUSH_SUBJECT?: string;
  }
}
