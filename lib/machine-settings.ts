import type {MachineField} from './gym-types';

// Missing overrides inherit the trainer's default. An explicit empty value stays empty.
export function mergeMachineSettings(template:MachineField[],saved:MachineField[]=[]):MachineField[]{
 const overrides=new Map(saved.map(f=>[f.id,f]));
 const standard=template.map(f=>({...f,value:overrides.has(f.id)?overrides.get(f.id)!.value:f.value}));
 const ids=new Set(template.map(f=>f.id));
 const personal=saved.filter(f=>!ids.has(f.id)).map(f=>({...f,id:f.id.startsWith('personal-')?f.id:'personal-'+f.id}));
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
