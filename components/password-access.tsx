'use client';
import {useEffect,useState,type FormEvent} from 'react';
import {LockKeyhole,LoaderCircle,Eye,EyeOff,Copy,Check} from 'lucide-react';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';

async function request(body:Record<string,unknown>){
 const response=await fetch('/api/auth/password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const result=await response.json() as {error?:string;url?:string;expiresAt?:string};
 if(!response.ok)throw new Error(result.error||'Operazione non riuscita. Riprova.');
 return result;
}
function PasswordField({label,value,onChange,newValue=false,required=true}:{label:string;value:string;onChange:(value:string)=>void;newValue?:boolean;required?:boolean}){
 const [visible,setVisible]=useState(false);
 return <label className="field"><span>{label}</span><span className="password-input"><input aria-label={label} name={newValue?'new-password':'password'} type={visible?'text':'password'} autoComplete={newValue?'new-password':'current-password'} value={value} onChange={e=>onChange(e.target.value)} required={required} minLength={newValue?15:undefined} maxLength={128}/><button type="button" className="icon-button" aria-label={visible?'Nascondi password':'Mostra password'} aria-pressed={visible} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={17}/>:<Eye size={17}/>}</button></span>{newValue&&<small>Da 15 a 128 caratteri. Puoi usare una frase con spazi.</small>}</label>;
}
export function PasswordLogin({activationToken=''}:{activationToken?:string}){
 const [identifier,setIdentifier]=useState(''),[password,setPassword]=useState(''),[confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[help,setHelp]=useState(false);
 const activation=!!activationToken;
 async function submit(event:FormEvent){
  event.preventDefault();setError('');
  if(activation&&password!==confirm){setError('Le due password non coincidono.');return;}
  setBusy(true);
  try{await request(activation?{action:'activate',token:activationToken,username:identifier,password}:{action:'login',identifier,password});window.location.replace('/');}
  catch(e){setError((e as Error).message);setBusy(false);}
 }
 return <form className="password-form" onSubmit={submit}>
  {activation&&<p>Scegli la tua password. Il link può essere usato una sola volta.</p>}
  <label className="field"><span>{activation?'Nome utente (facoltativo)':'Nome utente o email'}</span><input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={identifier} onChange={e=>setIdentifier(e.target.value)} required={!activation} maxLength={activation?32:254} minLength={activation?3:undefined} pattern={activation?'[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}':undefined} placeholder={activation?'es. nicola.braconi':'Il tuo nome utente o la tua email'}/>{activation&&<small>Puoi sempre accedere anche con l’email abilitata dalla palestra.</small>}</label>
  <PasswordField label={activation?'Nuova password':'Password'} value={password} onChange={setPassword} newValue={activation}/>
  {activation&&<PasswordField label="Ripeti la nuova password" value={confirm} onChange={setConfirm} newValue/>}
  {error&&<p className="auth-error" role="alert">{error}</p>}
  <button className="btn btn-primary wide" disabled={busy}>{busy?<LoaderCircle size={17} className="spin"/>:<LockKeyhole size={17}/ >}{busy?'Attendi…':activation?'Attiva accesso':'Accedi'}</button>
  {!activation&&<><button type="button" className="text-button password-help" aria-expanded={help} onClick={()=>setHelp(v=>!v)}>Prima volta o password dimenticata?</button>{help&&<p className="settings-help">Se hai collegato Google, accedi con Google e apri “Accesso e password”. In alternativa chiedi alla palestra un link di attivazione o ripristino. Il tuo account deve essere già presente tra gli iscritti.</p>}</>}
 </form>;
}
type Status={username:string;hasPassword:boolean;recentGoogle:boolean};
type AccountDialogProps={open:boolean;onClose:()=>void;memberId?:string;memberName?:string};
export function PasswordAccountDialog(props:AccountDialogProps){return props.open?<PasswordAccountForm key={props.memberId||'self'} {...props}/>:null;}
function PasswordAccountForm({open,onClose,memberId,memberName}:AccountDialogProps){
 const [status,setStatus]=useState<Status|null>(null),[username,setUsername]=useState(''),[password,setPassword]=useState(''),[confirm,setConfirm]=useState(''),[current,setCurrent]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[link,setLink]=useState(''),[copied,setCopied]=useState(false);
 const invitation=!!memberId;
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  void fetch('/api/auth/password',{cache:'no-store',signal:controller.signal}).then(async r=>{const body=await r.json() as Status&{error?:string};if(!r.ok)throw new Error(body.error||'Impossibile caricare le impostazioni.');if(!controller.signal.aborted){setStatus(body);setUsername(body.username);}}).catch(e=>{if(!controller.signal.aborted)setError((e as Error).message);});
  return()=>controller.abort();
 },[open,memberId]);
 async function submit(event:FormEvent){
  event.preventDefault();setError('');
  if(!invitation&&password!==confirm){setError('Le due password non coincidono.');return;}
  setBusy(true);
  try{
   const result=await request(invitation?{action:'invite',memberId,currentPassword:current}:{action:'save',username,password,currentPassword:current});
   setCurrent('');
   if(invitation)setLink(result.url||'');else window.location.replace('/');
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 const needsPassword=!!status?.hasPassword&&!status.recentGoogle;
 const needsGoogle=!!status&&!status.hasPassword&&!status.recentGoogle;
 return <Dialog open={open} onOpenChange={value=>{if(!value&&!busy)onClose();}}><DialogContent className="password-dialog"><DialogHeader><DialogTitle>{invitation?'Attiva o ripristina accesso':'Accesso e password'}</DialogTitle><DialogDescription>{invitation?`Crea un link personale per ${memberName||'l’iscritto'}.`:'Imposta un nome utente e una password per accedere anche senza Google.'}</DialogDescription></DialogHeader>
  {!status&&!error&&<p className="password-loading"><LoaderCircle size={18} className="spin"/>Caricamento…</p>}
  {status&&!link&&<form className="password-form" onSubmit={submit}>
   {needsGoogle&&<p className="settings-help" role="status">Per confermare la tua identità, esci e accedi nuovamente con Google, poi riapri questa finestra.</p>}
   {!invitation&&<><label className="field"><span>Nome utente (facoltativo)</span><input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={e=>setUsername(e.target.value)} minLength={3} maxLength={32} pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}"/><small>3–32 caratteri: lettere, numeri, punto, trattino o underscore. Puoi accedere anche con la tua email.</small></label><PasswordField label="Nuova password" value={password} onChange={setPassword} newValue/><PasswordField label="Ripeti la nuova password" value={confirm} onChange={setConfirm} newValue/></>}
   {needsPassword&&<PasswordField label={invitation?'La tua password amministratore':'Password attuale'} value={current} onChange={setCurrent}/>}
   {invitation&&<p className="settings-help">Il link scade dopo 24 ore e sostituisce eventuali link precedenti. Consegnalo direttamente all’iscritto: sceglierà la propria password. La password attuale resta valida fino all’utilizzo del link.</p>}
   {!invitation&&<p className="settings-help">Il salvataggio chiude le altre sessioni del tuo account. L’accesso Google collegato resta disponibile.</p>}
   {error&&<p className="auth-error" role="alert">{error}</p>}
   <div className="dialog-actions"><button type="button" className="btn btn-quiet" onClick={onClose} disabled={busy}>Annulla</button><button className="btn btn-primary" disabled={busy||needsGoogle}>{busy?<LoaderCircle size={16} className="spin"/>:<LockKeyhole size={16}/ >}{busy?'Attendi…':invitation?'Genera link':'Salva accesso'}</button></div>
  </form>}
  {error&&!status&&<p className="auth-error" role="alert">{error}</p>}
  {link&&<div className="password-form"><p role="status">Link pronto. Condividilo soltanto con {memberName||'l’iscritto'}.</p><label className="field"><span>Link personale · valido 24 ore</span><textarea className="password-link" readOnly rows={4} value={link} onFocus={e=>e.target.select()}/></label><button className="btn btn-primary" onClick={()=>{void navigator.clipboard.writeText(link).then(()=>setCopied(true)).catch(()=>setError('Seleziona e copia il link dal campo qui sopra.'));}}>{copied?<Check size={16}/>:<Copy size={16}/ >}{copied?'Copiato':'Copia link'}</button>{error&&<p role="alert">{error}</p>}<button className="btn btn-quiet" onClick={onClose}>Chiudi</button></div>}
 </DialogContent></Dialog>;
}
