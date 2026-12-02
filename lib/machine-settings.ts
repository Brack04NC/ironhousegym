import type {MachineField} from './gym-types';

export const personalMachineFieldLimit=24;

export async function machineTemplateKey(fields:MachineField[]){
 const encoded=new TextEncoder().encode(JSON.stringify(fields.map(f=>[f.id,f.label,f.type,f.value])));
 const digest=await crypto.subtle.digest('SHA-256',encoded);
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

const machineFieldName=(label:string)=>label.normalize('NFKC').toLocaleLowerCase('it-IT');
const clip=(value:string,length:number)=>value.slice(0,length).replace(/[\uD800-\uDBFF]$/u,'');

// Missing overrides inherit the trainer's default. An explicit empty value stays empty.
export function mergeMachineSettings(template:MachineField[],saved:MachineField[]=[]):MachineField[]{
 const overrides=new Map(saved.map(f=>[f.id,f]));
 const retired=new Set<string>();
 const standard=template.map(field=>{
  const override=overrides.get(field.id);
  if(!override)return field;
  const merged={...field,value:override.value};
  if(validFieldValue(merged))return merged;
  retired.add(field.id);
  return field;
 });
 const ids=new Set(template.map(f=>f.id));
 const labels=new Set(template.map(f=>machineFieldName(f.label)));
 const existing=saved.filter(f=>f.id.startsWith('personal-')&&!ids.has(f.id));
 const previous=saved.filter(f=>(!ids.has(f.id)&&!f.id.startsWith('personal-'))||retired.has(f.id));
 for(const field of existing)ids.add(field.id);
 const personal=[...existing,...previous].map(field=>{
  let id=field.id;
  if(!field.id.startsWith('personal-')||retired.has(field.id)){
   const base='personal-'+field.id;
   id=clip(base,100);
   for(let index=2;ids.has(id);index++){
    const suffix='-'+index;
    id=clip(base,100-suffix.length)+suffix;
   }
  }
  ids.add(id);
  let label=field.label;
  for(let index=1;labels.has(machineFieldName(label));index++){
   const suffix=index===1?' (precedente)':' (precedente '+index+')';
   label=clip(field.label,60-suffix.length)+suffix;
  }
  labels.add(machineFieldName(label));
  return {...field,id,label};
 });
 return [...standard,...personal];
}
export function defaultMachineFields(name:string):MachineField[]{
 const field=(id:string,label:string):MachineField=>({id,label,type:'number',value:''});
 if(/rowing|rematore|pulley/i.test(name))return [field('weight','Peso (kg)'),field('seat','Seduta'),field('support','Appoggio')];
 if(/tapis|ellittica|cyclette|stair|scale mobili/i.test(name))return [field('level','Livello / resistenza'),field('incline','Inclinazione')];
 return [field('weight','Peso (kg)'),field('seat','Altezza sellino'),field('backrest','Distanza schienale')];
}
export const FIELD_TYPES=[{value:'text',label:'Testo'},{value:'number',label:'Numero'},{value:'boolean',label:'Sì / No'}];
export function validFieldValue(f:MachineField){
 if(f.value==='')return true;
 if(f.type==='boolean')return f.value==='yes'||f.value==='no';
 if(f.type==='number')return Number.isFinite(Number(f.value.replace(',','.')))&&Math.abs(Number(f.value.replace(',','.')))<=10000;
 return true;
}
