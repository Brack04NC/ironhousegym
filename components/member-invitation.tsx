'use client';
import {useEffect,useState,type FormEvent} from 'react';
import {INVITATION_STATUS_LABELS,type InvitationStatus} from '@/lib/gym-types';
import {Mail,Copy,Link as LinkIcon,LoaderCircle,Check,RotateCcw,X} from 'lucide-react';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';

type History={id:string;email:string;purpose:string;delivery:string;created_at:string;expires_at:number;accepted_at:string|null;revoked_at:string|null;status:InvitationStatus};
type Overview={member:{id:string;name:string;email:string;status:string;has_password:number};emailService:{ready:boolean;description:string};history:History[]};
type Result={invitationId:string;url:string;expiresAt:string;delivery:string;deliveryError?:string;email:{to:string;subject:string;text:string;mailto:string}};
type Credentials={hasPassword:boolean;recentGoogle:boolean};
const date=(value:string|number)=>new Date(typeof value==='number'?value*1000:value).toLocaleString('it-IT',{timeZone:'Europe/Rome',dateStyle:'short',timeStyle:'short'});
const deliveryLabel:Record<string,string>={link:'Link creato',draft_ready:'Email preparata · invio manuale',queued:'Email accettata dal servizio',unconfirmed:'Invio da verificare',failed:'Invio email non confermato'};
export function MemberInvitationDialog({memberId,onClose,onCreated,onChanged}:{memberId:string;onClose:()=>void;onCreated?:()=>void;onChanged?:()=>void}){
 const [overview,setOverview]=useState<Overview|null>(null),[credentials,setCredentials]=useState<Credentials|null>(null),[currentPassword,setCurrentPassword]=useState(''),[result,setResult]=useState<Result|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[copied,setCopied]=useState(''),[cancelId,setCancelId]=useState('');
 const [retry,setRetry]=useState(0),[historyError,setHistoryError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  void Promise.all([fetch('/api/admin/invitations?member='+encodeURIComponent(memberId),{cache:'no-store',signal:controller.signal}),fetch('/api/auth/password',{cache:'no-store',signal:controller.signal})]).then(async([a,b])=>{
   const info=await a.json() as Overview&{error?:string},auth=await b.json() as Credentials&{error?:string};
   if(!a.ok||!b.ok)throw new Error(info.error||auth.error||'Impossibile caricare l’invito.');
   if(!controller.signal.aborted){setOverview(info);setCredentials(auth);}
  }).catch(e=>{if(!controller.signal.aborted)setError((e as Error).message);});
  return()=>controller.abort();
 },[memberId,retry]);
 async function reload(){
  try{
   const response=await fetch('/api/admin/invitations?member='+encodeURIComponent(memberId),{cache:'no-store'});
   if(!response.ok)throw new Error();
   setOverview(await response.json() as Overview);
   setHistoryError('');
  }catch{
   setHistoryError('Lo storico non è stato aggiornato. I dati mostrati risalgono all’ultima lettura. Riprova con Aggiorna stato.');
  }
 }
 async function refreshHistory(){
  setBusy(true);
  try{await reload();}finally{setBusy(false);}
 }
 async function action(body:Record<string,unknown>){
  let response:Response, result:Result&{error?:string};
  try{
   response=await fetch('/api/admin/invitations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,memberId,currentPassword})});
   result=await response.json();
  }catch{
   throw new Error('Esito sconosciuto. Aggiorna lo storico prima di ripetere l’operazione.');
  }
  if(!response.ok)throw new Error(result.error||'Operazione non riuscita.');
  return result;
 }
 async function create(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!overview)return;
  const button=(event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null,delivery=button?.value||'draft';
  setBusy(true);setError('');setNotice('');setCopied('');setCancelId('');setResult(null);
  try{const created=await action({action:'create',expectedEmail:overview.member.email,delivery});setResult(created);setCurrentPassword('');onChanged?.();onCreated?.();await reload();}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 async function revoke(){
  setBusy(true);setError('');
  try{await action({action:'revoke',invitationId:cancelId});if(result?.invitationId===cancelId)setResult(null);setCancelId('');setCurrentPassword('');setNotice('Invito annullato. Il link non può più essere utilizzato.');onChanged?.();await reload();}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 function copy(key:string,value:string){void navigator.clipboard.writeText(value).then(()=>{setCopied(key);setError('');}).catch(()=>setError('Seleziona il testo nel campo e copialo manualmente.'));}
 const needsPassword=!!credentials?.hasPassword&&!credentials.recentGoogle,needsGoogle=!!credentials&&!credentials.hasPassword&&!credentials.recentGoogle;
 return <Dialog open onOpenChange={open=>{if(!open&&!busy)onClose();}}><DialogContent className="invitation-dialog"><DialogHeader><DialogTitle>Invito e accesso</DialogTitle><DialogDescription>{overview?`Gestisci l’accesso di ${overview.member.name}.`:'Caricamento del profilo…'}</DialogDescription></DialogHeader>
  {!overview&&!error&&<p className="password-loading"><LoaderCircle size={18} className="spin"/>Caricamento…</p>}
  {overview&&<><div className="invitation-recipient"><Mail size={20}/><div><strong>{overview.member.name}</strong><span>{overview.member.email}</span><small>{overview.member.has_password?'Password già impostata: il nuovo link permette di reimpostarla.':'Il profilo è pronto: l’iscritto deve scegliere la password.'}</small></div></div>
  {overview.member.status!=='active'&&<p className="auth-error">L’iscritto è sospeso. Riattiva l’accesso dal suo profilo prima di creare un invito.</p>}
  <p className="settings-help">{overview.emailService.description}</p>
  {needsGoogle&&<p className="auth-error">Esci e accedi nuovamente con Google per confermare la tua identità, poi riapri questa finestra.</p>}
  <form className="password-form" onSubmit={create}>
   {needsPassword&&<label className="field"><span>La tua password amministratore</span><input type="password" name="current-password" autoComplete="current-password" required maxLength={128} value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)}/></label>}
   <p className="settings-help">Controlla il destinatario prima di procedere. Ogni nuovo invito sostituisce i link precedenti e dura 24 ore. Il link non cambia la password finché non viene utilizzato.</p>
   <div className="invitation-actions"><button className="btn btn-primary" value="draft" disabled={busy||needsGoogle||overview.member.status!=='active'}><Mail size={16}/>{busy?'Attendi…':'Prepara email'}</button><button className="btn btn-outline" value="link" disabled={busy||needsGoogle||overview.member.status!=='active'}><LinkIcon size={16}/>Solo link</button>{overview.emailService.ready&&<button className="btn btn-outline" value="email" disabled={busy||needsGoogle||overview.member.status!=='active'}><Mail size={16}/>Invia email dal sito</button>}</div>
  </form>
  {result&&<section className="invitation-result"><h3>{result.delivery==='queued'?'Email accettata dal servizio':result.delivery==='unconfirmed'?'Link creato · invio da verificare':result.delivery==='failed'?'Link creato · invio non confermato':result.delivery==='link'?'Link pronto':'Email pronta da inviare'}</h3><p role="status">{result.deliveryError||(result.delivery==='queued'?'La consegna alla casella dipende dal servizio di posta.':result.delivery==='unconfirmed'?'Controlla lo stato presso il servizio di posta prima di ripetere l’invio.':result.delivery==='link'?'Condividi il link soltanto con l’iscritto.':'Apri il tuo programma di posta e conferma l’invio. La preparazione dell’email non la invia automaticamente.')}</p><p>Valido fino al {date(result.expiresAt)}.</p>
   <label className="field"><span>Destinatario</span><input readOnly value={result.email.to}/></label><label className="field"><span>Oggetto</span><input readOnly value={result.email.subject} onFocus={e=>e.target.select()}/></label><label className="field"><span>Testo dell’email</span><textarea rows={9} readOnly value={result.email.text} onFocus={e=>e.target.select()}/></label>
   <div className="invitation-actions"><a className="btn btn-primary" href={result.email.mailto}><Mail size={16}/>Apri email</a><button className="btn btn-outline" onClick={()=>copy('text',result.email.text)}>{copied==='text'?<Check size={16}/>:<Copy size={16}/>}Copia testo</button><button className="btn btn-quiet" onClick={()=>copy('subject',result.email.subject)}>{copied==='subject'?<Check size={16}/>:<Copy size={16}/>}Copia oggetto</button><button className="btn btn-quiet" onClick={()=>copy('link',result.url)}>{copied==='link'?<Check size={16}/>:<Copy size={16}/>}Copia link</button></div>
  </section>}
  <section className="invitation-history"><h3>Ultimi inviti</h3>{!overview.history.length?<p>Nessun invito ancora creato.</p>:overview.history.map(row=><div className="invitation-history-row" key={row.id}><div><strong>{INVITATION_STATUS_LABELS[row.status]}</strong><span>{deliveryLabel[row.delivery]||'Stato invio sconosciuto'}</span>{row.delivery==='unconfirmed'&&<small>Verifica presso il servizio di posta prima di inviare di nuovo.</small>}<small>{row.email} · {date(row.created_at)}</small><small>Scadenza: {date(row.expires_at)}</small></div>{row.status==='pending'&&<button className="btn btn-quiet" disabled={busy} onClick={()=>setCancelId(row.id)}><X size={15}/>Annulla invito</button>}</div>)}{cancelId&&<div className="invitation-cancel"><p>Questo link non potrà più essere usato. Potrai crearne uno nuovo.</p>{needsPassword&&<p>Inserisci la tua password amministratore nel campo qui sopra.</p>}<button className="btn btn-outline" disabled={busy||(needsPassword&&!currentPassword)} onClick={()=>{void revoke();}}>Conferma annullamento</button><button className="btn btn-quiet" onClick={()=>setCancelId('')}>Torna indietro</button></div>}</section>
  <button className="btn btn-quiet" disabled={busy} onClick={()=>{void refreshHistory();}}><RotateCcw size={15}/>Aggiorna stato</button></>}
  {historyError&&<p role="alert" className="auth-error">{historyError}</p>}
  {!overview&&error&&<button className="btn btn-quiet" onClick={()=>{setError('');setRetry(n=>n+1);}}>Riprova caricamento</button>}
  {notice&&<p role="status" className="invitation-notice">{notice}</p>}{error&&<p role="alert" className="auth-error">{error}</p>}<div className="dialog-actions"><button className="btn btn-quiet" disabled={busy} onClick={onClose}>Chiudi</button></div>
 </DialogContent></Dialog>;
}
