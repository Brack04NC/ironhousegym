'use client';
import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {LockKeyhole,LoaderCircle,Eye,EyeOff,Copy,Check} from 'lucide-react';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';

const usernamePattern=String.raw`[a-zA-Z0-9][a-zA-Z0-9._\-]{2,31}`;

class PasswordRequestError extends Error {
 constructor(message:string,readonly field?:'username'){super(message);}
}

async function request(body:Record<string,unknown>){
 const response=await fetch('/api/auth/password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const result=await response.json() as {error?:string;field?:'username';url?:string;expiresAt?:string;verified?:boolean;queued?:boolean};
 if(!response.ok)throw new PasswordRequestError(result.error||'Operazione non riuscita. Riprova.',result.field);
 return result;
}

function usernameFeedback(input:HTMLInputElement){
 if(input.validity.valid)return '';
 if(/\s/.test(input.value))return 'Il nome utente non può contenere spazi. Prova nome.cognome.';
 if(input.value.length<3||input.value.length>32)return 'Il nome utente deve avere da 3 a 32 caratteri.';
 if(!/^[a-z0-9]/i.test(input.value))return 'Il nome utente deve iniziare con una lettera o un numero.';
 return 'Nel nome utente puoi usare solo lettere, numeri, punto, trattino e underscore.';
}

function UsernameField({value,onChange,serverError}:{value:string;onChange:(value:string)=>void;serverError:string}){
 const id=useId(),input=useRef<HTMLInputElement>(null);
 const [localError,setLocalError]=useState('');
 const error=localError||serverError;

 useEffect(()=>{
  if(serverError)input.current?.focus();
 },[serverError]);

 return <div className="field password-username">
  <label htmlFor={id}>Nome utente (facoltativo)</label>
  <input id={id} ref={input} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
   value={value} minLength={3} maxLength={32} pattern={usernamePattern} placeholder="es. nome.cognome"
   aria-invalid={error?true:undefined} aria-describedby={error?`${id}-error ${id}-hint`:`${id}-hint`}
   onChange={event=>{
    if(localError)setLocalError(usernameFeedback(event.currentTarget));
    onChange(event.currentTarget.value);
   }}
   onBlur={event=>setLocalError(usernameFeedback(event.currentTarget))}
   onInvalid={event=>{
    event.preventDefault();
    setLocalError(usernameFeedback(event.currentTarget));
    event.currentTarget.focus();
   }}/>
  {error&&<p className="password-field-error" id={`${id}-error`} role="alert">{error}</p>}
  <small id={`${id}-hint`}>Usa 3–32 caratteri tra lettere, numeri, punto, trattino e underscore, ad esempio nome.cognome. Puoi lasciare il campo vuoto e accedere con l’email.</small>
 </div>;
}

function PasswordField({label,value,onChange,newValue=false,required=true,name}:{label:string;value:string;onChange:(value:string)=>void;newValue?:boolean;required?:boolean;name?:string}){
 const [visible,setVisible]=useState(false);
 return <label className="field"><span>{label}</span><span className="password-input"><input aria-label={label} name={name??(newValue?'new-password':'password')} type={visible?'text':'password'} autoComplete={newValue?'new-password':'current-password'} value={value} onChange={e=>onChange(e.target.value)} required={required} minLength={newValue?15:undefined} maxLength={128}/><button type="button" className="icon-button" aria-label={visible?'Nascondi password':'Mostra password'} aria-pressed={visible} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={17}/>:<Eye size={17}/>}</button></span>{newValue&&<small>Da 15 a 128 caratteri. Puoi usare una frase con spazi.</small>}</label>;
}
export function PasswordLogin({activationToken=''}:{activationToken?:string}){
 const [identifier,setIdentifier]=useState(''),[password,setPassword]=useState(''),[confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[help,setHelp]=useState(false);
 const [usernameError,setUsernameError]=useState('');
 const activation=!!activationToken;
 async function submit(event:FormEvent){
  event.preventDefault();setError('');setUsernameError('');
  if(activation&&password!==confirm){setError('Le due password non coincidono.');return;}
  setBusy(true);
  try{await request(activation?{action:'activate',token:activationToken,username:identifier,password}:{action:'login',identifier,password});window.location.replace('/');}
  catch(e){
   if(e instanceof PasswordRequestError&&e.field==='username')setUsernameError(e.message);
   else setError((e as Error).message);
   setBusy(false);
  }
 }
 return <form className="password-form" onSubmit={submit}>
  {activation&&<p>Scegli la tua password. Il link può essere usato una sola volta.</p>}
  {activation?<UsernameField value={identifier} onChange={next=>{setIdentifier(next);setUsernameError('');}} serverError={usernameError}/>:<label className="field"><span>Nome utente o email</span><input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={identifier} onChange={e=>setIdentifier(e.target.value)} required maxLength={254} placeholder="Il tuo nome utente o la tua email"/></label>}
  <PasswordField label={activation?'Nuova password':'Password'} value={password} onChange={setPassword} newValue={activation}/>
  {activation&&<PasswordField label="Ripeti la nuova password" value={confirm} onChange={setConfirm} newValue/>}
  {error&&<p className="auth-error" role="alert">{error}</p>}
  <button className="btn btn-primary wide" disabled={busy}>{busy?<LoaderCircle size={17} className="spin"/>:<LockKeyhole size={17}/ >}{busy?'Attendi…':activation?'Attiva accesso':'Accedi'}</button>
  {!activation&&<><button type="button" className="text-button password-help" aria-expanded={help} onClick={()=>setHelp(v=>!v)}>Prima volta o password dimenticata?</button>{help&&<p className="settings-help">Per il primo accesso chiedi un invito alla palestra. Se hai dimenticato la password, accedi con Google se l’hai collegato e apri “Accesso e password”. La palestra può anche richiedere un’email di recupero quando hai già verificato il recapito e l’invio automatico è attivo.</p>}</>}
 </form>;
}
type RecoveryStatus={address:string;verified:boolean;available:boolean};
type Status={username:string;hasPassword:boolean;recentGoogle:boolean;recoveryEmail?:RecoveryStatus};

function RecoveryEmailSettings({status,needsPassword,needsGoogle}:{status:RecoveryStatus;needsPassword:boolean;needsGoogle:boolean}){
 const [verified,setVerified]=useState(status.verified);
 const [currentPassword,setCurrentPassword]=useState('');
 const [code,setCode]=useState('');
 const [checking,setChecking]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState('');
 const [error,setError]=useState('');

 async function send(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  setBusy(true);setError('');setNotice('');
  try{
   const result=await request({action:'request-recovery-email',currentPassword});
   if(result.verified)setVerified(true);
   else{
    setChecking(true);
    setNotice(result.queued?'Controlla la tua casella. Il codice dura 15 minuti.':'Invio non confermato. Controlla la casella e riprova se il codice non arriva.');
   }
   setCurrentPassword('');
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }

 async function verify(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  setBusy(true);setError('');setNotice('');
  try{
   await request({action:'verify-recovery-email',code});
   setVerified(true);setCode('');
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }

 return <section className="password-form" aria-label="Email di recupero">
  <h3>Email di recupero</h3>
  {verified?<p className="settings-help" role="status">{status.address} · Verificata</p>:<>
   <p className="settings-help">{status.address}{status.available?' · Da verificare':' · Verifica non disponibile'}</p>
   {status.available&&<>
    {needsGoogle?<p className="settings-help">Accedi nuovamente con Google per richiedere il codice.</p>:
     <form className="password-form" onSubmit={send}>
      {needsPassword&&<PasswordField name="recovery-verification-password" label="Password attuale per verificare l’email" value={currentPassword} onChange={setCurrentPassword}/>}
      <button className="btn btn-outline" disabled={busy}>{checking?'Invia un nuovo codice':'Invia codice di verifica'}</button>
     </form>}
    {checking?<form className="password-form" onSubmit={verify}>
     <label className="field"><span>Codice di 8 cifre</span><input name="recovery-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}" required maxLength={8} value={code} onChange={event=>setCode(event.target.value)} /></label>
     <button className="btn btn-outline" disabled={busy}>Verifica email</button>
    </form>:<button type="button" className="text-button" onClick={()=>setChecking(true)}>Ho già un codice</button>}
   </>}
  </>}
  {notice&&<p className="settings-help" role="status">{notice}</p>}
  {error&&<p className="auth-error" role="alert">{error}</p>}
 </section>;
}
export function MemberAccessConfirmation({provider}:{provider?:'google'|'password'|'chatgpt'}){
 const [status,setStatus]=useState<Status>(),[password,setPassword]=useState(''),[failed,setFailed]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  void fetch('/api/auth/password',{cache:'no-store',signal:controller.signal}).then(async response=>{
   if(!response.ok)throw new Error();
   const state:Status=await response.json();
   if(!controller.signal.aborted)setStatus(state);
  }).catch(()=>{if(!controller.signal.aborted)setFailed(true);});
  return()=>controller.abort();
 },[]);
 if(!status&&!failed)return <p className="settings-help" role="status">Verifica del metodo di conferma…</p>;
 const recent=provider==='google'&&status?.recentGoogle;
 return <>
  {recent?<p className="settings-help">Puoi confermare con l’accesso Google recente.</p>
   : status&&!status.hasPassword?<p className="settings-help">Accedi nuovamente con Google per confermare il cambio di ruolo o accesso.</p>
   : <p className="settings-help">Per confermare un cambio di ruolo o accesso, inserisci la tua password attuale.</p>}
  {(status?.hasPassword||failed)&&<PasswordField name="member-access-password" label="La tua password attuale"
   value={password} onChange={setPassword} required={!recent&&!failed}/>}
 </>;
}
type AccountDialogProps={open:boolean;onClose:()=>void;memberId?:string;memberName?:string};
export function PasswordAccountDialog(props:AccountDialogProps){return props.open?<PasswordAccountForm key={props.memberId||'self'} {...props}/>:null;}
function PasswordAccountForm({open,onClose,memberId,memberName}:AccountDialogProps){
 const [status,setStatus]=useState<Status|null>(null),[username,setUsername]=useState(''),[password,setPassword]=useState(''),[confirm,setConfirm]=useState(''),[current,setCurrent]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[link,setLink]=useState(''),[copied,setCopied]=useState(false);
 const [usernameError,setUsernameError]=useState('');
 const invitation=!!memberId;
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  void fetch('/api/auth/password',{cache:'no-store',signal:controller.signal}).then(async r=>{const body=await r.json() as Status&{error?:string};if(!r.ok)throw new Error(body.error||'Impossibile caricare le impostazioni.');if(!controller.signal.aborted){setStatus(body);setUsername(body.username);}}).catch(e=>{if(!controller.signal.aborted)setError((e as Error).message);});
  return()=>controller.abort();
 },[open,memberId]);
 async function submit(event:FormEvent){
  event.preventDefault();setError('');setUsernameError('');
  if(!invitation&&password!==confirm){setError('Le due password non coincidono.');return;}
  setBusy(true);
  try{
   const result=await request(invitation?{action:'invite',memberId,currentPassword:current}:{action:'save',username,password,currentPassword:current});
   setCurrent('');
   if(invitation)setLink(result.url||'');else window.location.replace('/');
  }catch(e){
   if(e instanceof PasswordRequestError&&e.field==='username')setUsernameError(e.message);
   else setError((e as Error).message);
  }finally{setBusy(false);}
 }
 const needsPassword=!!status?.hasPassword&&!status.recentGoogle;
 const needsGoogle=!!status&&!status.hasPassword&&!status.recentGoogle;
 return <Dialog open={open} onOpenChange={value=>{if(!value&&!busy)onClose();}}><DialogContent className="password-dialog"><DialogHeader><DialogTitle>{invitation?'Invita al primo accesso':'Accesso e password'}</DialogTitle><DialogDescription>{invitation?`Crea un link personale per ${memberName||'l’iscritto'}.`:'Imposta un nome utente e una password per accedere anche senza Google.'}</DialogDescription></DialogHeader>
  {!status&&!error&&<p className="password-loading"><LoaderCircle size={18} className="spin"/>Caricamento…</p>}
  {status&&!link&&<form className="password-form" onSubmit={submit}>
   {needsGoogle&&<p className="settings-help" role="status">Per confermare la tua identità, esci e accedi nuovamente con Google, poi riapri questa finestra.</p>}
   {!invitation&&<><UsernameField value={username} onChange={next=>{setUsername(next);setUsernameError('');}} serverError={usernameError}/><PasswordField label="Nuova password" value={password} onChange={setPassword} newValue/><PasswordField label="Ripeti la nuova password" value={confirm} onChange={setConfirm} newValue/></>}
   {needsPassword&&<PasswordField label={invitation?'La tua password amministratore':'Password attuale'} value={current} onChange={setCurrent}/>}
   {invitation&&<p className="settings-help">Il link scade dopo 24 ore e sostituisce gli inviti precedenti. Consegnalo direttamente all’iscritto per fargli scegliere la propria password.</p>}
   {!invitation&&<p className="settings-help">Il salvataggio chiude le altre sessioni del tuo account. L’accesso Google collegato resta disponibile.</p>}
   {error&&<p className="auth-error" role="alert">{error}</p>}
   <div className="dialog-actions"><button type="button" className="btn btn-quiet" onClick={onClose} disabled={busy}>Annulla</button><button className="btn btn-primary" disabled={busy||needsGoogle}>{busy?<LoaderCircle size={16} className="spin"/>:<LockKeyhole size={16}/ >}{busy?'Attendi…':invitation?'Genera link':'Salva accesso'}</button></div>
  </form>}
  {!invitation&&status?.recoveryEmail&&<RecoveryEmailSettings status={status.recoveryEmail} needsPassword={needsPassword} needsGoogle={needsGoogle}/>}
  {error&&!status&&<p className="auth-error" role="alert">{error}</p>}
  {link&&<div className="password-form"><p role="status">Link pronto. Condividilo soltanto con {memberName||'l’iscritto'}.</p><label className="field"><span>Link personale · valido 24 ore</span><textarea className="password-link" readOnly rows={4} value={link} onFocus={e=>e.target.select()}/></label><button className="btn btn-primary" onClick={()=>{void navigator.clipboard.writeText(link).then(()=>setCopied(true)).catch(()=>setError('Seleziona e copia il link dal campo qui sopra.'));}}>{copied?<Check size={16}/>:<Copy size={16}/ >}{copied?'Copiato':'Copia link'}</button>{error&&<p role="alert">{error}</p>}<button className="btn btn-quiet" onClick={onClose}>Chiudi</button></div>}
 </DialogContent></Dialog>;
}
