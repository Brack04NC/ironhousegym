import { scrypt, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';

// OWASP's memory/CPU trade-off for Workers: 16 MiB, N=2^14, r=8, p=5.
// Argon2 is not provided by Workers' node:crypto implementation.
const COST = {N:16384,r:8,p:5,maxmem:32*1024*1024};
const PREFIX = 'scrypt$16384$8$5';
function derive(password:string,salt:string):Promise<Buffer>{
 return new Promise((resolve,reject)=>scrypt(password,salt,32,COST,(error,key)=>error?reject(error):resolve(key)));
}
export async function passwordHash(password:string):Promise<string>{
 const salt=Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex');
 return `${PREFIX}$${salt}$${(await derive(password,salt)).toString('hex')}`;
}
// Fixed, non-secret dummy verifier keeps unknown users on the same costly path.
const DUMMY=`${PREFIX}$00000000000000000000000000000000$${'00'.repeat(32)}`;
export async function passwordMatches(password:string,stored:string|null|undefined):Promise<boolean>{
 const value=stored??DUMMY;
 const parts=value.split('$');
 if(parts.length!==6||parts.slice(0,4).join('$')!==PREFIX||!(/^[a-f0-9]{32}$/.test(parts[4]))||!(/^[a-f0-9]{64}$/.test(parts[5])))return false;
 const actual=await derive(password,parts[4]);
 return timingSafeEqual(actual,Buffer.from(parts[5],'hex'))&&!!stored;
}
