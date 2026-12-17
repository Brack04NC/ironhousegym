'use client';

import {useState} from 'react';
import {Download} from 'lucide-react';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle,DialogTrigger} from '@/components/ui/dialog';
import type {Exercise,Workout,WorkoutItem} from '@/lib/gym-types';
import {makeWorkoutProgramFile} from '@/lib/workout-program-file';

export function WorkoutProgramExport({workout,items,exercises}:{
  workout:Workout;items:WorkoutItem[];exercises:ReadonlyMap<string,Exercise>;
}) {
  const [includeLoads,setIncludeLoads]=useState(false);
  const href='data:application/json;charset=utf-8,'+encodeURIComponent(makeWorkoutProgramFile(workout,items,exercises,includeLoads));
  return <Dialog onOpenChange={open=>{if(!open)setIncludeLoads(false);}}>
    <DialogTrigger asChild><button type="button" className="btn btn-outline"><Download size={16}/>Esporta scheda</button></DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Esporta scheda</DialogTitle>
        <DialogDescription>Scarica il programma e importalo da Impostazioni in formato JSON.</DialogDescription>
      </DialogHeader>
      <label className="check-field"><input type="checkbox" checked={includeLoads} onChange={event=>setIncludeLoads(event.target.checked)}/>
        <span>Includi i carichi impostati nell’editor</span>
      </label>
      <a className="btn btn-primary" download="scheda-iron-house.json" href={href}><Download size={16}/>Scarica JSON</a>
    </DialogContent>
  </Dialog>;
}
