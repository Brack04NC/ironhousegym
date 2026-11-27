import { env } from 'cloudflare:workers';
export function database():D1Database{const db=(env as unknown as {DB?:D1Database}).DB;if(!db)throw new Error('Database non disponibile');return db;}
export async function rows<T>(db:D1Database,sql:string,...params:(string|number|null)[]):Promise<T[]>{const r=await db.prepare(sql).bind(...params).all<T>();if(!r.success)throw new Error(r.error??'Errore database');return r.results;}
export async function first<T>(db:D1Database,sql:string,...params:(string|number|null)[]):Promise<T|null>{return db.prepare(sql).bind(...params).first<T>();}
