'use client';
import {useState,useEffect,useRef,type ReactNode} from 'react';
import {Plus,Trash2,Settings2,Check,LoaderCircle,RotateCcw} from 'lucide-react';
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '@/components/ui/select';
import type {Machine,MachineField,MachineSettings} from '@/lib/gym-types';
import {FIELD_TYPES,mergeMachineSettings,personalMachineFieldLimit,validFieldValue} from '@/lib/machine-settings';

function Field({label,children,hint}:{label:string;children:ReactNode;hint?:string}){return <label className="field"><span>{label}</span>{children}{hint&&<small>{hint}</small>}</label>;}
function Choice({value,onChange,options,disabled=false}:{value:string;onChange:(v:string)=>void;options:{value:string;label:string}[];disabled?:boolean}){
 return <Select value={value} onValueChange={onChange} disabled={disabled}><SelectTrigger className="pick"><SelectValue/></SelectTrigger><SelectContent>{options.map(o=><SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent></Select>;
}
function ValueInput({field,onChange,disabled,onCommit}:{field:MachineField;onChange:(v:string)=>void;disabled?:boolean;onCommit?:()=>void}){
 if(field.type==='boolean')return <Choice value={field.value||'unset'} onChange={v=>onChange(v==='unset'?'':v)} disabled={disabled} options={[{value:'unset',label:'Non impostato'},{value:'yes',label:'Sì'},{value:'no',label:'No'}]}/>;
 return <input aria-label={field.label||'Valore del parametro'} type={field.type==='number'?'number':'text'} step={field.type==='number'?'any':undefined} min={field.type==='number'?-10000:undefined} max={field.type==='number'?10000:undefined} maxLength={200} placeholder="Facoltativo" value={field.value} onChange={e=>onChange(e.target.value)} readOnly={disabled} onBlur={onCommit} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();onCommit?.();}}}/>;
}

export function MachineTemplateEditor({fields,onChange}:{fields:MachineField[];onChange:(f:MachineField[])=>void}){
 const update=(id:string,patch:Partial<MachineField>)=>onChange(fields.map(f=>f.id===id?{...f,...patch}:f));
 return <section className="machine-template"><div className="settings-heading"><h3><Settings2 size={18}/>Parametri del macchinario</h3><span>{fields.length} / 24</span></div><p className="settings-help">Definisci i campi per gli iscritti. Ogni valore di base è facoltativo e potrà essere personalizzato dall’utente.</p>{fields.map(f=><div className="template-field" key={f.id}><Field label="Nome parametro"><input required maxLength={60} placeholder="Es. Seduta, Appoggio" value={f.label} onChange={e=>update(f.id,{label:e.target.value})}/></Field><Field label="Tipo"><Choice value={f.type} onChange={v=>update(f.id,{type:v as MachineField['type'],value:''})} options={FIELD_TYPES}/></Field><Field label="Valore di base"><ValueInput field={f} onChange={v=>update(f.id,{value:v})}/></Field><button type="button" className="icon-button" aria-label={'Rimuovi parametro '+f.label} onClick={()=>onChange(fields.filter(x=>x.id!==f.id))}><Trash2 size={16}/></button></div>)}<button type="button" className="btn btn-quiet" disabled={fields.length>=24} onClick={()=>onChange([...fields,{id:'field-'+crypto.randomUUID(),label:'',type:'number',value:''}])}><Plus size={16}/>Aggiungi parametro</button></section>;
}

type SaveSettings=(machineId:string,fields:MachineField[],version:number,template:MachineField[])=>Promise<MachineSettings>;
export function MachineSettingsPanel({machine,settings,editable,onSave,onRefresh}:{machine:Machine;settings?:MachineSettings;editable:boolean;onSave:SaveSettings;onRefresh:()=>Promise<MachineSettings|undefined>}){
 const [draft,setFields]=useState<MachineField[]|null>(null),[status,setStatus]=useState(''),[saving,setSaving]=useState(false),[failed,setFailed]=useState('');
 const fields=draft??mergeMachineSettings(machine.settings,settings?.fields);
 const latest=useRef(fields),dirty=useRef(false),inFlight=useRef(false),version=useRef(settings?.version??0),saveRef=useRef(onSave),machineRef=useRef(machine),mounted=useRef(true);
 const draftTemplate=useRef(machine.settings);
 useEffect(()=>{saveRef.current=onSave;machineRef.current=machine;},[onSave,machine]);
 useEffect(()=>{if(!dirty.current&&!inFlight.current){const merged=mergeMachineSettings(machine.settings,settings?.fields);latest.current=merged;version.current=settings?.version??0;}},[machine.settings,settings?.fields,settings?.version]);
 const persistRef=useRef<()=>Promise<void>>(async()=>{});
 useEffect(()=>{persistRef.current=async()=>{
  if(!editable||!dirty.current||inFlight.current)return;
  const snapshot=latest.current.map(f=>({...f})),labels=snapshot.map(f=>f.label.trim().normalize('NFKC').toLocaleLowerCase('it-IT'));
  if(snapshot.some(f=>!f.label.trim()||!validFieldValue(f))||new Set(labels).size!==labels.length){setStatus('Completa i nomi e i valori dei parametri.');return;}
  const key=JSON.stringify(snapshot);inFlight.current=true;if(mounted.current){setSaving(true);setFailed('');setStatus('Salvataggio…');}let success=false;
  try{const result=await saveRef.current(machine.id,snapshot,version.current,draftTemplate.current);version.current=result.version;success=true;
   if(JSON.stringify(latest.current)===key){dirty.current=false;const merged=mergeMachineSettings(machineRef.current.settings,result.fields);latest.current=merged;if(mounted.current){setFields(null);setStatus('Settaggi salvati');}}
  }catch(e){if(mounted.current){setFailed((e as Error).message);setStatus('Salvataggio non riuscito');}}
  finally{inFlight.current=false;if(mounted.current)setSaving(false);if(success&&dirty.current)void persistRef.current();}
 };},[editable,machine.id]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;void persistRef.current();};},[]);
 useEffect(()=>{if(!dirty.current||!editable)return;const timer=setTimeout(()=>{void persistRef.current();},650);return()=>clearTimeout(timer);},[draft,editable]);
 const change=(next:MachineField[])=>{if(!dirty.current)draftTemplate.current=machine.settings;latest.current=next;dirty.current=true;setFields(next);setStatus('Modifiche da salvare');setFailed('');};
 const update=(id:string,patch:Partial<MachineField>)=>change(latest.current.map(f=>f.id===id?{...f,...patch}:f));
 const templateIds=new Set(machine.settings.map(f=>f.id));
 const valueLabel=(f:MachineField)=>f.type==='boolean'?(f.value==='yes'?'Sì':f.value==='no'?'No':'Non impostato'):f.value||'Non impostato';
 return <section className="machine-settings-panel"><div className="settings-heading"><h3><Settings2 size={18}/>{editable?'I tuoi settaggi':'Settaggi del macchinario'}</h3>{editable&&<span role="status">{saving?<LoaderCircle size={14} className="spin"/>:status==='Settaggi salvati'?<Check size={14}/>:null}{status||'Tutti facoltativi'}</span>}</div><p className="settings-help">{editable?'Valori personali per '+machine.name+'. Si salvano automaticamente e si ritrovano in tutte le tue schede.':settings?'Valori di base del trainer e i tuoi settaggi personali.':'Valori di base del trainer.'}</p><div className="machine-settings-grid">{fields.map(f=>{const base=machine.settings.find(x=>x.id===f.id),personal=!templateIds.has(f.id);return <div className={'user-setting '+(personal?'personal-setting':'')} key={f.id}>{personal&&editable?<><div className="personal-setting-title"><input aria-label="Nome parametro personale" maxLength={60} placeholder="Es. Mono" value={f.label} onChange={e=>update(f.id,{label:e.target.value})} onBlur={()=>{void persistRef.current();}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void persistRef.current();}}}/><button type="button" className="icon-button" aria-label={'Rimuovi parametro personale '+f.label} onClick={()=>change(latest.current.filter(x=>x.id!==f.id))}><Trash2 size={15}/></button></div><Field label="Tipo"><Choice value={f.type} onChange={v=>update(f.id,{type:v as MachineField['type'],value:''})} options={FIELD_TYPES}/></Field></>:null}<Field label={personal&&editable?'Valore':f.label} hint={personal?'Parametro personale':base?.value?'Valore di base: '+valueLabel(base):'Definito dal trainer · facoltativo'}><ValueInput field={f} onChange={v=>update(f.id,{value:v})} disabled={!editable} onCommit={()=>{void persistRef.current();}}/></Field></div>;})}</div>{!fields.length&&<p className="settings-help">Nessun parametro di base.{editable&&' Puoi aggiungere i tuoi settaggi personali.'}</p>}{editable&&<button type="button" className="btn btn-quiet" disabled={fields.length-machine.settings.length>=personalMachineFieldLimit} onClick={()=>change([...latest.current,{id:'personal-'+crypto.randomUUID(),label:'',type:'text',value:''}])}><Plus size={16}/>Aggiungi parametro personale</button>}{failed&&<div className="settings-error" role="alert"><p>{failed}</p><button type="button" className="btn btn-quiet" disabled={saving} onClick={()=>{if(failed.includes('aggiornati altrove')){dirty.current=false;void onRefresh().then(result=>{const merged=mergeMachineSettings(machineRef.current.settings,result?.fields);latest.current=merged;version.current=result?.version??0;setFields(null);setFailed('');setStatus('');}).catch(e=>setFailed((e as Error).message));}else void persistRef.current();}}><RotateCcw size={15}/>{failed.includes('aggiornati altrove')?'Ricarica settaggi':'Riprova salvataggio'}</button></div>}</section>;
}
