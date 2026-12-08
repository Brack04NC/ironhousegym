import {env} from 'cloudflare:workers';

export function invitationEmailStatus(){
 const enabled=Reflect.get(env,'INVITE_EMAIL_ENABLED')==='true';
 const sender=Reflect.get(env,'INVITE_EMAIL_FROM');
 const binding=Reflect.get(env,'EMAIL') as SendEmail|undefined;
 const ready=enabled&&typeof sender==='string'&&/^[^@\s\r\n]+@[^@\s\r\n]+\.[^@\s\r\n]+$/.test(sender)&&typeof binding?.send==='function';
 return {ready,description:ready?'Invio email automatico configurato. L’esito viene mostrato dopo la richiesta.':'Invio automatico non attivo. Per un primo invito puoi preparare l’email e inviarla dal tuo programma di posta.'};
}
const escapeHtml=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function buildInvitationEmail(input:{name:string;email:string;url:string;expiresAt:string;purpose:string}){
 const reset=input.purpose==='reset';
 const subject=reset?'Reimposta la tua password · Iron House Gym Osimo':'Il tuo invito · Iron House Gym Osimo';
 const expiry=new Intl.DateTimeFormat('it-IT',{timeZone:'Europe/Rome',dateStyle:'long',timeStyle:'short'}).format(new Date(input.expiresAt));
 const action=reset?'Reimposta la password':'Attiva il tuo accesso';
 const intro=reset?'La palestra ha preparato un link per reimpostare la tua password.':'La palestra ha creato il tuo profilo per accedere alle schede di allenamento e registrare i tuoi progressi.';
 const privacyUrl=new URL('/privacy',input.url).href;
 const text=`Ciao ${input.name},\n\n${intro}\n\n${action}:\n${input.url}\n\nEmail del tuo profilo: ${input.email}\n\nScegli un nome utente facoltativo e una password di almeno 15 caratteri. Dopo l’attivazione potrai accedere con nome utente oppure email e password.\n\nIl link è personale, utilizzabile una sola volta e valido fino al ${expiry} (ora italiana). Se è scaduto, chiedi un nuovo invito alla palestra.\n\nSe non riconosci questo invito, non usare il link e contatta la palestra.\n\nPrivacy e dati dell’app: ${privacyUrl}\n\nIron House Gym Osimo`;
 const html=`<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:#f2f3f5;font-family:Arial,sans-serif;color:#202126"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 16px"><table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border-radius:12px"><tr><td style="padding:28px;background:#17181d;color:#fff;border-radius:12px 12px 0 0;font-weight:bold;font-size:22px">IRON HOUSE <span style="color:#ed4444">GYM OSIMO</span></td></tr><tr><td style="padding:28px;font-size:16px;line-height:1.6"><h1 style="font-size:24px;margin-top:0">${action}</h1><p>Ciao ${escapeHtml(input.name)},</p><p>${escapeHtml(intro)}</p><p style="margin:28px 0"><a href="${escapeHtml(input.url)}" style="display:inline-block;padding:13px 20px;border-radius:6px;background:#d83030;color:#fff;text-decoration:none;font-weight:bold">${action}</a></p><p>Email del profilo: <strong>${escapeHtml(input.email)}</strong></p><p>Scegli un nome utente facoltativo e una password di almeno 15 caratteri.</p><p>Il link è personale, monouso e valido fino al <strong>${escapeHtml(expiry)}</strong> (ora italiana).</p><p style="font-size:14px;color:#5d606b">Se il pulsante non funziona, copia questo indirizzo nel browser:<br><a href="${escapeHtml(input.url)}" style="color:#b82020;word-break:break-all">${escapeHtml(input.url)}</a></p><p style="font-size:14px"><a href="${escapeHtml(privacyUrl)}" style="color:#b82023">Privacy e dati dell’app</a></p><p style="font-size:14px;color:#5d606b">Se non riconosci l’invito, non usare il link e contatta la palestra.</p></td></tr></table></td></tr></table></body></html>`;
 return {to:input.email,subject,text,html,mailto:`mailto:${encodeURIComponent(input.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`};
}
export async function deliverRecoveryEmailVerification(email:string,code:string):Promise<void>{
 await deliverInvitationEmail({
  to:email,
  subject:'Verifica l’email di recupero · Iron House Gym Osimo',
  text:`Il tuo codice di verifica è ${code}. Inseriscilo in Accesso e password entro 15 minuti. Se non hai chiesto questo codice, ignora il messaggio.`,
 });
}
export async function deliverInvitationEmail(message:{to:string;subject:string;text:string;html?:string}):Promise<string>{
 if(!invitationEmailStatus().ready)throw new Error('Email service not configured');
 const sender=Reflect.get(env,'INVITE_EMAIL_FROM') as string,binding=Reflect.get(env,'EMAIL') as SendEmail;
 const result=await binding.send({from:{email:sender,name:'Iron House Gym Osimo'},to:message.to,subject:message.subject,text:message.text,html:message.html});
 return result.messageId;
}
