'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { usePagedList } from '@/hooks/use-paged-list';
import { formatMemberExpiryDate, isMemberExpiryDate, romeDate } from '@/lib/member-expiry';
import { staffRoleLabels } from '@/lib/staff-roles';
import type { Member } from '@/lib/gym-types';

const endpoint='/api/gym/management';
async function request<T>(query:string,body?:Record<string,unknown>,signal?:AbortSignal):Promise<T> {
 const response=await fetch(endpoint+query,body?{
  method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(body),signal,
 }:{cache:'no-store',signal});
 const data=await response.json() as {error?:string};
 if(!response.ok)throw new Error(data.error||'Impossibile completare l’operazione.');
 return data as T;
}
const message=(error:unknown)=>error instanceof Error?error.message:'Operazione non riuscita. Riprova.';
const currency=new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'});
const day=(value?:string|null)=>value&&isMemberExpiryDate(value)?formatMemberExpiryDate(value):'Non indicata';
function useManagement<T>(query:string,enabled=true) {
 const [value,setValue]=useState<T>();
 const [error,setError]=useState('');
 const [revision,setRevision]=useState(0);
 const reload=useCallback(()=>setRevision(old=>old+1),[]);
 useEffect(()=>{
  if(!enabled)return;
  const controller=new AbortController();
  request<T>(query,undefined,controller.signal).then(result=>{
   if(!controller.signal.aborted){setValue(result);setError('');}
  }).catch(reason=>{if(!controller.signal.aborted)setError(message(reason));});
  return ()=>controller.abort();
 },[query,enabled,revision]);
 return {value,error,reload};
}

type Dashboard={
 members:null|{total:number;active:number;suspended:number;blocked:number;memberships_soon:number;memberships_expired:number;
  certificates_soon:number;certificates_expired:number};
 machines:null|{maintenance:number|null};
 workoutExpiries:null|{expired:number;soon:number};
};
export type DashboardFilter='active'|'blocked'|'membership-soon'|'membership-expired'|'certificate-soon'|'certificate-expired'|'workout-expired'|'workout-soon'|'maintenance';
export function ManagementDashboard({onSelect}:{onSelect:(filter:DashboardFilter)=>void}) {
 const {value,error,reload}=useManagement<Dashboard>('?view=dashboard');
 if(error)return <section className="panel settings-card"><p role="alert">{error}</p><button className="btn btn-quiet" onClick={reload}>Riprova</button></section>;
 if(!value)return <p role="status">Caricamento indicatori…</p>;
 const members=value.members;
 const cards: [number,string,DashboardFilter][] = members?[
  [members.active,'Iscritti attivi','active'],[members.blocked,'Accessi bloccati','blocked'],
  [members.memberships_soon,'Abbonamenti in scadenza','membership-soon'],[members.memberships_expired,'Abbonamenti scaduti','membership-expired'],
  [members.certificates_soon,'Certificati in scadenza','certificate-soon'],[members.certificates_expired,'Certificati scaduti','certificate-expired'],
 ]:[];
 if(value.workoutExpiries)cards.push([value.workoutExpiries.expired,'Schede scadute','workout-expired'],[value.workoutExpiries.soon,'Schede in scadenza','workout-soon']);
 if(value.machines)cards.push([value.machines.maintenance??0,'Macchinari fermi','maintenance']);
 return <section aria-label="Indicatori della palestra" className="stat-grid">
  {cards.map(([count,label,filter])=><button type="button" className="stat-card stat-card-action" key={filter} onClick={()=>onSelect(filter)}>
   <span className="stat-top">{label}</span><strong>{count}</strong>
  </button>)}
 </section>;
}

type AnnouncementCategory='info'|'news'|'maintenance'|'urgent'|'closure';
type Announcement={id:string;title:string;body:string;category:AnnouncementCategory;starts_on:string;ends_on:string|null;author:string|null;
 archived_at:string|null;read_at:string|null;pushed:number};
const announcementCategories:Record<AnnouncementCategory,string>={info:'Informazione',news:'Novità',maintenance:'Manutenzione',urgent:'Urgente',closure:'Chiusura'};
type AnnouncementDraft={id:string;title:string;body:string;category:AnnouncementCategory;startsOn:string;endsOn:string;push:boolean};
const announcementDraft=():AnnouncementDraft=>({id:crypto.randomUUID(),title:'',body:'',category:'info',startsOn:romeDate(),endsOn:'',push:false});
export function GymAnnouncements({manage=false,offline=false,today,revision}:{
 manage?:boolean;offline?:boolean;today:string;revision:number;
}) {
 const {items,error,reload,next,loadMore,loadingMore}=usePagedList<Announcement>(
  endpoint+'?view=announcements'+(manage?'&manage=1':''),'announcements',!offline,today+':'+revision,
 );
 useEffect(()=>{
  if(offline)return;
  let timer:number|undefined;
  function refresh(){
   if(document.visibilityState!=='visible'||!navigator.onLine)return;
   window.clearTimeout(timer);
   timer=window.setTimeout(reload,100);
  }
  window.addEventListener('focus',refresh);
  window.addEventListener('online',refresh);
  document.addEventListener('visibilitychange',refresh);
  return ()=>{
   window.clearTimeout(timer);
   window.removeEventListener('focus',refresh);
   window.removeEventListener('online',refresh);
   document.removeEventListener('visibilitychange',refresh);
  };
 },[offline,reload]);
 const [draft,setDraft]=useState<AnnouncementDraft>();
 const [preview,setPreview]=useState(false);
 const [saving,setSaving]=useState(false);
 const [status,setStatus]=useState('');
 const [issue,setIssue]=useState('');
 const [read,setRead]=useState<Set<string>>(new Set());
 async function save(action:Record<string,unknown>,success:string) {
  setIssue('');setStatus('');setSaving(true);
  try{
   await request('',action);
   if(action.action==='publish-announcement'){setDraft(undefined);setPreview(false);}
   if(action.action==='read-announcement')setRead(previous=>new Set([...previous,String(action.id)]));
   setStatus(success);
   reload();
  }catch(error){setIssue(message(error));}
  finally{setSaving(false);}
 }
 if(offline||(!manage&&!items?.length&&!error))return null;
 const announcements=items??[];
 const unread=announcements.filter(item=>!item.read_at&&!read.has(item.id)).length;
 return <section className="panel settings-card" aria-label="Comunicazioni della palestra">
  {!manage&&<h2>Comunicazioni della palestra{unread>0&&<small> · {unread} da leggere{next?' in elenco':''}</small>}</h2>}
  {manage&&!draft&&<div className="settings-actions"><button type="button" className="btn btn-primary" onClick={()=>setDraft(announcementDraft())}>Nuova comunicazione</button></div>}
  {draft&&manage&&!preview&&<form className="grid gap-3" onSubmit={event=>{event.preventDefault();setPreview(true);}}>
   <label className="field">Titolo<input required minLength={2} maxLength={100} value={draft.title}
    onChange={event=>setDraft({...draft,title:event.target.value})}/></label>
   <label className="field">Tipo<select value={draft.category} onChange={event=>setDraft({...draft,category:event.target.value as AnnouncementCategory})}>
    {Object.entries(announcementCategories).map(([category,label])=><option key={category} value={category}>{label}</option>)}
   </select></label>
   <label className="field">Testo<textarea required rows={4} maxLength={2000} value={draft.body}
    onChange={event=>setDraft({...draft,body:event.target.value})}/></label>
   <div className="form-grid">
    <label className="field">Pubblica dal<input type="date" required value={draft.startsOn}
     onChange={event=>setDraft({...draft,startsOn:event.target.value})}/></label>
    <label className="field">Visibile fino al<input type="date" min={draft.startsOn} value={draft.endsOn}
     onChange={event=>setDraft({...draft,endsOn:event.target.value})}/></label>
   </div>
   <label className="check-field"><input type="checkbox" checked={draft.push}
    onChange={event=>setDraft({...draft,push:event.target.checked})}/>Invia una notifica sul dispositivo a chi ha attivato gli avvisi</label>
   <div className="settings-actions"><button type="submit" className="btn btn-primary">Anteprima</button>
    <button type="button" className="btn btn-quiet" onClick={()=>setDraft(undefined)}>Annulla</button></div>
  </form>}
  {draft&&preview&&<section className="training-note">
   <div><p>{announcementCategories[draft.category]} · {day(draft.startsOn)}{draft.endsOn&&' – '+day(draft.endsOn)}</p>
    <h3>{draft.title}</h3><p className="whitespace-pre-wrap">{draft.body}</p>
    {draft.push&&<p>Notifica sui dispositivi abilitati.</p>}
    <div className="settings-actions"><button className="btn btn-primary" type="button" disabled={saving}
     onClick={()=>void save({action:'publish-announcement',...draft,endsOn:draft.endsOn||null},draft.startsOn>romeDate()?'Pubblicazione programmata.':'Comunicazione pubblicata.')}>
     {draft.startsOn>romeDate()?'Programma pubblicazione':'Pubblica'}</button>
     <button type="button" className="btn btn-quiet" disabled={saving} onClick={()=>setPreview(false)}>Torna alla modifica</button></div>
   </div>
  </section>}
  {announcements.map(item=><article key={item.id} className={item.category==='urgent'?'error-banner':'training-note'}>
   <div>
    <p>{announcementCategories[item.category]}{manage&&item.archived_at?' · Archiviata':manage&&item.starts_on>romeDate()?' · Programmata':''}</p>
    <h3>{item.title}</h3><p className="whitespace-pre-wrap">{item.body}</p>
    {manage&&<small>{day(item.starts_on)}{item.ends_on&&' – '+day(item.ends_on)}{item.author&&' · '+item.author}{item.pushed?' · Notifica richiesta':''}</small>}
    {manage&&!item.archived_at&&<button type="button" className="btn btn-quiet" disabled={saving} onClick={()=>void save({action:'archive-announcement',id:item.id},'Comunicazione archiviata.')}>Archivia</button>}
    {!manage&&!item.read_at&&!read.has(item.id)&&<button type="button" className="btn btn-quiet" disabled={saving}
     onClick={()=>void save({action:'read-announcement',id:item.id},'Comunicazione segnata come letta.')}>Segna come letta</button>}
   </div>
  </article>)}
  {next&&<button type="button" className="btn btn-quiet" onClick={loadMore} disabled={saving||loadingMore}>
   {loadingMore?'Caricamento…':'Mostra altre comunicazioni'}
  </button>}
  {manage&&items&&!announcements.length&&<p>Nessuna comunicazione.</p>}
  {manage&&!items&&!error&&<p role="status">Caricamento comunicazioni…</p>}
  {(issue||error)&&<p role="alert">{issue||error}{error&&<button type="button" className="btn btn-quiet" onClick={reload}>Riprova</button>}</p>}
  {status&&<p role="status">{status}</p>}
 </section>;
}

type Period={id:string;starts_on:string|null;ends_on:string|null;subscription_type:string|null;price_cents:number|null;corrects_id:string|null;
 note:string;operator:string|null;recorded_at:string;corrected:number};
type MembershipPage={periods:Period[];next:string|null;latestId:string|null};
function membershipQuery(memberId:string,before?:string) {
 return '?'+new URLSearchParams({view:'memberships',member:memberId,...(before?{before}:{})});
}
type PeriodDraft={id:string;subscriptionType:string;startsOn:string;endsOn:string;price:string;note:string;correctsId:string|null};
function periodDraft(member:Member,period?:Period):PeriodDraft {
 return {id:crypto.randomUUID(),subscriptionType:period?.subscription_type??member.subscription_type??'',startsOn:period?.starts_on??romeDate(),
  endsOn:period?.ends_on??'',price:period?.price_cents==null?'':(period.price_cents/100).toFixed(2),note:period?.note??'',correctsId:period?.id??null};
}
export function MembershipHistory({member,canEdit=false,onChanged}:{member:Member;canEdit?:boolean;onChanged?:()=>void}) {
 const {value,error,reload}=useManagement<MembershipPage>(membershipQuery(member.id));
 const [more,setMore]=useState<Period[]>([]);
 const [cursor,setCursor]=useState<string|null>();
 const [draft,setDraft]=useState<PeriodDraft>();
 const [status,setStatus]=useState('');
 const [issue,setIssue]=useState('');
 const [busy,setBusy]=useState(false);
 const next=cursor===undefined?value?.next:cursor;
 async function loadMore() {
  if(!next)return;
  setBusy(true);setIssue('');
  try{
   const page=await request<MembershipPage>(membershipQuery(member.id,next));
   setMore(previous=>[...previous,...page.periods]);setCursor(page.next);
  }catch(error){setIssue(message(error));}
  finally{setBusy(false);}
 }
 async function save(event:FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if(!draft||!value)return;
  setBusy(true);setIssue('');setStatus('');
  try{
   await request('',{action:'renew-membership',id:draft.id,memberId:member.id,subscriptionType:draft.subscriptionType,
    startsOn:draft.startsOn,endsOn:draft.endsOn,priceCents:draft.price?Math.round(Number(draft.price)*100):null,
    note:draft.note,correctsId:draft.correctsId,expectedLatestId:value.latestId});
   setDraft(undefined);setMore([]);setCursor(undefined);setStatus(draft.correctsId?'Rettifica registrata.':'Rinnovo registrato.');
   reload();onChanged?.();
  }catch(error){setIssue(message(error));}
  finally{setBusy(false);}
 }
 return <div className="grid gap-3">
  {canEdit&&!draft&&value&&<button type="button" className="btn btn-primary" onClick={()=>setDraft(periodDraft(member))}>Registra rinnovo</button>}
  {draft&&canEdit&&<form className="grid gap-3" onSubmit={event=>void save(event)}>
   <label className="field">Tipo di abbonamento<input required maxLength={80} value={draft.subscriptionType}
    onChange={event=>setDraft({...draft,subscriptionType:event.target.value})}/></label>
   <div className="form-grid"><label className="field">Dal<input required type="date" value={draft.startsOn}
    onChange={event=>setDraft({...draft,startsOn:event.target.value})}/></label>
    <label className="field">Al<input required type="date" min={draft.startsOn} value={draft.endsOn}
     onChange={event=>setDraft({...draft,endsOn:event.target.value})}/></label></div>
   <label className="field">Importo facoltativo (€)<input type="number" step="0.01" min="0" max="1000000" value={draft.price}
    onChange={event=>setDraft({...draft,price:event.target.value})}/></label>
   <label className="field">Note interne<textarea maxLength={500} value={draft.note} rows={2} onChange={event=>setDraft({...draft,note:event.target.value})}/></label>
   <div className="settings-actions"><button className="btn btn-primary" type="submit" disabled={busy}>{draft.correctsId?'Salva rettifica':'Salva rinnovo'}</button>
    <button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>setDraft(undefined)}>Annulla</button></div>
  </form>}
  {value&&!value.periods.length&&<p>Nessun periodo registrato.</p>}
  {!value&&!error&&<p role="status">Caricamento abbonamenti…</p>}
  {[...(value?.periods??[]),...more].map(period=><article className="training-note" key={period.id}><div>
   <strong>{period.subscription_type??'Abbonamento'}</strong>
   <p>{period.corrected?'Rettificato':period.corrects_id?'Rettifica':period.id.startsWith('initial:')?'Situazione iniziale':'Rinnovo'}</p>
   <p>Dal {day(period.starts_on)} · Al {day(period.ends_on)}{period.price_cents!==null&&' · '+currency.format(period.price_cents/100)}</p>
   {canEdit&&period.operator&&<small>Registrato da {period.operator} il {day(period.recorded_at.slice(0,10))}</small>}
   {canEdit&&period.note&&<p className="whitespace-pre-wrap">{period.note}</p>}
   {canEdit&&!period.corrected&&!draft&&<button className="btn btn-quiet" type="button" onClick={()=>setDraft(periodDraft(member,period))}>Rettifica</button>}
  </div></article>)}
  {next&&<button type="button" className="btn btn-outline" disabled={busy} onClick={()=>void loadMore()}>Carica altri</button>}
  {(error||issue)&&<p role="alert">{issue||error} <button type="button" className="btn btn-quiet" onClick={()=>{setIssue('');setMore([]);setCursor(undefined);reload();}}>Aggiorna storico</button></p>}
  {status&&<p role="status">{status}</p>}
 </div>;
}

type EditableRole='user'|'trainer'|'reception';
export function StaffManagement({onChanged}:{onChanged:()=>void}) {
 const [query,setQuery]=useState('');
 const [accounts,setAccounts]=useState<Member[]>([]);
 const [target,setTarget]=useState<Member>();
 const [role,setRole]=useState<EditableRole>('user');
 const [status,setStatus]=useState('');
 const [issue,setIssue]=useState('');
 const [busy,setBusy]=useState(false);
 const search=useRef<AbortController|null>(null);
 useEffect(()=>()=>search.current?.abort(),[]);
 const effectiveRole=(account:Member):EditableRole=>account.role==='user'?'user':account.staff_role==='reception'?'reception':'trainer';
 async function find(event:FormEvent<HTMLFormElement>) {
  event.preventDefault();setIssue('');setStatus('');setTarget(undefined);setAccounts([]);
  search.current?.abort();
  const controller=new AbortController();
  search.current=controller;
  try{
   const response=await fetch('/api/gym?'+new URLSearchParams({adminList:'members',query:query.trim()}),
    {cache:'no-store',signal:controller.signal});
   const result=await response.json() as {items?:Member[];error?:string};
   if(!response.ok)throw new Error(result.error||'Impossibile cercare gli iscritti.');
   if(!controller.signal.aborted){setAccounts(result.items??[]);if(!result.items?.length)setStatus('Nessun iscritto trovato.');}
  }catch(error){if(!controller.signal.aborted)setIssue(message(error));}
 }
 async function save(event:FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if(!target||target.staff_role==='owner')return;
  setIssue('');setStatus('');setBusy(true);
  const password=String(new FormData(event.currentTarget).get('staff-password')??'');
  try{
   await request('',{action:'staff-role',memberId:target.id,expectedRole:effectiveRole(target),role,currentPassword:password});
   setStatus('Permessi aggiornati.');setAccounts([]);setTarget(undefined);onChanged();
  }catch(error){setIssue(message(error));}
  finally{setBusy(false);}
 }
 return <section className="panel settings-card" aria-labelledby="staff-management">
  <h2 id="staff-management">Staff e ruoli</h2>
  <form className="grid gap-3" onSubmit={event=>void find(event)}>
   <label className="field">Cerca per nome o email<input maxLength={200} value={query} onChange={event=>setQuery(event.target.value)}/></label>
   <button className="btn btn-outline" type="submit" disabled={busy}>Cerca iscritto</button>
  </form>
  {accounts.length>0&&<label className="field">Iscritto<select value={target?.id??''} onChange={event=>{
   const account=accounts.find(value=>value.id===event.target.value);
   setTarget(account);setRole(account?effectiveRole(account):'user');
  }}><option value="">Seleziona iscritto</option>
   {accounts.map(account=><option key={account.id} value={account.id}>{account.name} · {account.email}</option>)}</select></label>}
  {target?.staff_role==='owner'&&<p>Proprietario della palestra</p>}
  {target&&target.staff_role!=='owner'&&<form className="grid gap-3" onSubmit={event=>void save(event)}>
   <label className="field">Ruolo<select value={role} onChange={event=>setRole(event.target.value as EditableRole)}>
    <option value="user">Atleta</option><option value="trainer">{staffRoleLabels.trainer}</option><option value="reception">{staffRoleLabels.reception}</option>
   </select></label>
   <label className="field">Password attuale<input name="staff-password" type="password" maxLength={128} autoComplete="current-password"/></label>
   <button type="submit" className="btn btn-primary" disabled={busy||role===effectiveRole(target)}>Salva ruolo</button>
  </form>}
  {issue&&<p role="alert">{issue}</p>}{status&&<p role="status">{status}</p>}
 </section>;
}
