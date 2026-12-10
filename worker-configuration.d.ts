/* eslint-disable */
// Project bindings for wrangler.json. Regenerate with wrangler types --config wrangler.json --include-runtime false --strict-vars false.
interface __BaseEnv_Env {
	DB: D1Database;
	AUTH_MODE: string;
	GOOGLE_CLIENT_ID: string;
	PUBLIC_APP_URL: string;
	INVITE_EMAIL_ENABLED: string;
	MEMBERSHIP_EMAIL_ENABLED: string;
	INVITE_EMAIL_FROM: string;
}
declare namespace Cloudflare {
	interface GlobalProps {
		mainModule: typeof import("./deployment/cloudflare/worker");
	}
	interface Env extends __BaseEnv_Env {}
}
interface Env extends __BaseEnv_Env {}
type StringifyValues<EnvType extends Record<string, unknown>> = {
	[Binding in keyof EnvType]: EnvType[Binding] extends string ? EnvType[Binding] : string;
};
declare namespace NodeJS {
	interface ProcessEnv extends StringifyValues<Pick<Cloudflare.Env, "AUTH_MODE" | "GOOGLE_CLIENT_ID" | "PUBLIC_APP_URL" | "INVITE_EMAIL_ENABLED" | "MEMBERSHIP_EMAIL_ENABLED" | "INVITE_EMAIL_FROM">> {}
}
