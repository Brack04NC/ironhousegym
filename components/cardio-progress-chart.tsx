'use client';
import {useState} from 'react';
import {Activity} from 'lucide-react';
import {LineChart,Line,CartesianGrid,XAxis,YAxis} from 'recharts';
import {ChartContainer,ChartTooltip,ChartTooltipContent} from '@/components/ui/chart';
import {Select,SelectTrigger,SelectValue,SelectContent,SelectItem} from '@/components/ui/select';
import {CARDIO_METRICS,cardioChartPoints,cardioSpeed,type CardioMetric} from '@/lib/gym-progress';
import type {Entry} from '@/lib/gym-types';
const number=(value:number)=>new Intl.NumberFormat('it-IT',{maximumFractionDigits:2}).format(value);
const day=(value:string,full=false)=>new Date(value+'T12:00:00').toLocaleDateString('it-IT',full?{day:'2-digit',month:'short',year:'numeric'}:{day:'2-digit',month:'2-digit'});
export function CardioProgressChart({entries,limited=false,durationOnly=false}:{entries:Entry[];limited?:boolean;durationOnly?:boolean}){
 const [selectedMetric,setMetric]=useState<CardioMetric>(()=>entries.some(e=>cardioSpeed(e)!=null)?'speed':'duration');
 const metric=durationOnly?'duration':selectedMetric;
 const title=durationOnly?'Progressione del riscaldamento':'Progressione cardio';
 const info=CARDIO_METRICS.find(m=>m.value===metric)!;
 const points=cardioChartPoints(entries,metric),available=points.filter(p=>p.value!=null);
 const labels=new Map(points.map(p=>[p.id,day(p.date)]));
 return <section className="panel cardio-progression-panel"><div className="cardio-chart-heading"><div><h2>{title}</h2><span>{info.label} · {info.unit}</span></div>{!durationOnly&&<label className="field"><span>Dato del grafico</span><Select value={metric} onValueChange={v=>setMetric(v as CardioMetric)}><SelectTrigger className="pick"><SelectValue/></SelectTrigger><SelectContent>{CARDIO_METRICS.map(m=><SelectItem key={m.value} value={m.value}>{m.label} ({m.unit})</SelectItem>)}</SelectContent></Select></label>}</div>
 {available.length?<><ChartContainer className="cardio-chart" config={{value:{label:info.label,color:'#ed4141'}}} aria-label={`${title}: ${info.label.toLowerCase()} in ${info.unit}, ${available.length} registrazioni`}>
  <LineChart accessibilityLayer data={points} margin={{top:18,right:22,bottom:8,left:0}}>
   <CartesianGrid vertical={false} stroke="#ffffff15" strokeDasharray="4 5"/>
   <XAxis dataKey="id" tickFormatter={id=>labels.get(String(id))||''} tickLine={false} axisLine={false} minTickGap={32} tickMargin={10} padding={{left:18,right:18}}/>
   <YAxis domain={[0,'auto']} tickFormatter={number} tickLine={false} axisLine={false} width={52}/>
   <ChartTooltip cursor={{stroke:'#a9b0bd',strokeDasharray:'4 4'}} content={<ChartTooltipContent className="cardio-chart-tooltip" labelFormatter={(_label,payload)=>payload[0]?.payload?.date?day(payload[0].payload.date,true):''} formatter={(value,_name,item)=><div><strong>{number(Number(value))} {info.unit}</strong>{metric==='speed'&&<small>{item.payload.source}</small>}</div>}/ >}/>
   <Line type="linear" dataKey="value" stroke="var(--color-value)" strokeWidth={2.5} dot={{r:4,fill:'#ed4141',stroke:'#1d2027',strokeWidth:2}} activeDot={{r:6}} connectNulls={false} isAnimationActive={false}/>
  </LineChart>
 </ChartContainer><p className="cardio-chart-note">Ogni punto rappresenta una registrazione. {limited?'Il grafico mostra le ultime 100 registrazioni. ':''}{metric==='speed'?'La velocità usa il valore inserito; se manca, mostra la media calcolata da distanza e durata.':''}</p></>:<div className="chart-empty"><Activity size={28}/><p>{durationOnly?'Registra la durata del primo riscaldamento per visualizzare il grafico.':points.length?metric==='speed'?'Registra una velocità oppure distanza e durata per visualizzare i km/h.':`Registra la ${info.label.toLowerCase()} per visualizzare il grafico.`:'Registra il primo allenamento cardio per iniziare a vedere la progressione.'}</p></div>}
 </section>;
}
