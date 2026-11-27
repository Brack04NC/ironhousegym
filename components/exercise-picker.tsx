'use client';
import {useState,useRef,useLayoutEffect} from 'react';
import {Plus} from 'lucide-react';
import {Combobox,ComboboxInput,ComboboxContent,ComboboxList,ComboboxItem,ComboboxEmpty} from '@/components/ui/combobox';
import type {Exercise} from '@/lib/gym-types';
export function ExercisePicker({value,onChange,exercises,onOther,label='esercizio'}:{value:string;onChange:(id:string)=>void;exercises:(Exercise&{disabled?:boolean})[];onOther?:(name:string)=>void;label?:string}){
 const [query,setQuery]=useState(''),[open,setOpen]=useState(false);
 const wrapper=useRef<HTMLDivElement>(null);
 const [container,setContainer]=useState<HTMLElement|null>(null);
 // Keep the popup within Radix Dialog's focus, pointer and scroll boundary.
 useLayoutEffect(()=>{setContainer(wrapper.current?.closest<HTMLElement>('[data-slot="dialog-content"]')??null);},[]);
 return <div ref={wrapper}><Combobox items={exercises} value={exercises.find(e=>e.id===value)||null} itemToStringLabel={e=>e.name} itemToStringValue={e=>e.id} isItemEqualToValue={(a,b)=>a.id===b.id} onValueChange={e=>{if(e)onChange(e.id);}} onInputValueChange={setQuery} open={open} onOpenChange={setOpen}>
  <ComboboxInput aria-label={'Seleziona o cerca un '+label} placeholder={'Cerca un '+label+'…'} className="exercise-picker"/>
  <ComboboxContent container={container} className="exercise-picker-popup"><ComboboxEmpty>Nessun {label} corrispondente.</ComboboxEmpty><ComboboxList>{(e:Exercise&{disabled?:boolean})=><ComboboxItem key={e.id} value={e} disabled={e.disabled}><div><strong>{e.name}</strong><small>{e.muscle}</small></div></ComboboxItem>}</ComboboxList>
   {onOther&&<button type="button" className="picker-other" onClick={()=>{setOpen(false);onOther(query===exercises.find(e=>e.id===value)?.name?'':query);}}><Plus size={17}/><span>Altro · inserisci un nuovo esercizio</span></button>}
  </ComboboxContent>
 </Combobox></div>;
}
