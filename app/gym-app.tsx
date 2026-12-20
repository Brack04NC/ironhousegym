'use client';
import {flushSync} from 'react-dom';
import {mayLeaveGymView,useGymNavigation} from '@/hooks/use-gym-navigation';
import {useGymHistory} from '@/hooks/use-gym-history';
import {fetchAdminList,useGymAdminList} from '@/hooks/use-gym-admin-list';
import {lazy,Suspense,useState,useEffect,useEffectEvent,useRef,useCallback,useMemo,type ReactNode,type Ref,type RefObject} from 'react';
import {Dumbbell,LayoutDashboard,ClipboardList,TrendingUp,Trophy,Plus,Users,Search,ChevronRight,ChevronLeft,CalendarDays,ArrowUpRight,Check,LockKeyhole,Save,Pencil,Trash2,Archive,RotateCcw,Activity,LogOut,ChevronUp,ChevronDown,ChartColumnIncreasing,LoaderCircle,ShieldCheck,Settings,Play,Bell,X} from 'lucide-react';
import {SidebarProvider,Sidebar,SidebarHeader,SidebarContent,SidebarFooter,SidebarMenu,SidebarMenuItem,SidebarMenuButton,SidebarTrigger,useSidebar} from '@/components/ui/sidebar';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {AlertDialog,AlertDialogContent,AlertDialogHeader,AlertDialogTitle,AlertDialogDescription,AlertDialogFooter,AlertDialogCancel,AlertDialogAction} from '@/components/ui/alert-dialog';
import {Tabs,TabsContent,TabsList,TabsTrigger} from '@/components/ui/tabs';
import {Select,SelectContent,SelectGroup,SelectItem,SelectTrigger,SelectValue} from '@/components/ui/select';
import {Table,TableHeader,TableBody,TableRow,TableHead,TableCell} from '@/components/ui/table';
import {Checkbox} from '@/components/ui/checkbox';
import {Skeleton} from '@/components/ui/skeleton';
import {Empty,EmptyHeader,EmptyTitle,EmptyDescription,EmptyMedia} from '@/components/ui/empty';
import {Toaster,toast} from 'sonner';
import type {GymData,Member,Workout,WorkoutItem,Exercise,Entry,Annotation,Machine,MachineField,MachineSettings,ExerciseHistorySummary,WorkoutRecipient} from '@/lib/gym-types';
import {INVITATION_STATUS_LABELS,MUSCLES,MUSCLE_GROUPS,WARMUP_EXERCISE_ID,matchesMuscle} from '@/lib/gym-types';
import {exerciseList,EXERCISE_ORDERS,type ExerciseOrder} from '@/lib/exercise-list';
import {REGISTRATION_TYPES,historyEntries,cardioSpeed,exerciseIdentity,trainingDays,compareEntriesNewest,parseGymTimestamp} from '@/lib/gym-progress';
import {GymBrand as Brand} from '@/components/gym-brand';
import {GymWindow} from '@/components/gym-window';
import {GymLogin,useActivationLink} from '@/components/gym-login';
import {ExercisePicker} from '@/components/exercise-picker';
import {MemberAccessConfirmation,PasswordAccountDialog} from '@/components/password-access';
import {AdminAdoption} from '@/components/admin-adoption';
import {MachineTemplateEditor,MachineSettingsPanel} from '@/components/machine-settings';
import {hasStaffCapability,staffRoleLabels} from '@/lib/staff-roles';
import {GymAnnouncements,ManagementDashboard,MembershipHistory,StaffManagement,type DashboardFilter} from '@/components/gym-management';
import {MachineAvailabilityDialog} from '@/components/machine-availability';
import {machineStatusLabels,resolveWorkoutMachine,type ResolvedWorkoutMachine} from '@/lib/machine-availability';
import {defaultMachineFields,machineTemplateKey,mergeMachineSettings} from '@/lib/machine-settings';
import {useOfflineGym} from '@/hooks/use-offline-gym';
import {OfflineStatus} from '@/components/offline-status';
import {Avatar,AvatarImage,AvatarFallback} from '@/components/ui/avatar';
import {MemberSettings} from '@/components/member-settings';
import {BulkExpiryBlock} from '@/components/bulk-expiry-block';
import {MembershipExpiryDialog,MembershipExpiryNotice} from '@/components/membership-expiry-notice';
import {romeDate} from '@/lib/member-expiry';
import {memberProfile,memberProfileChanges} from '@/lib/member-profile';
import {defaultRosterFilters,MemberBadge,MemberExpiry,MemberRosterFields,MemberWebAccess,RosterFilters} from '@/components/member-roster-status';
import memberRosterStyles from '@/components/member-roster.module.css';
import {WorkoutCsvImport,type ImportedWorkoutDraft} from '@/components/workout-csv-import';
import {WorkoutRecipientPicker} from '@/components/workout-recipient-picker';
import {LocalCopySettings} from '@/components/local-copy-settings';
import {WorkoutRecoverySettings} from '@/components/workout-recovery-settings';
import {WorkoutExpiration,WorkoutExpiryNotice,WorkoutLibrary} from '@/components/workout-library';
import type {WorkoutTemplate} from '@/lib/workout-library';
import {TrainingStatistics} from '@/components/training-statistics';
import {InviteRequests,type InviteRequest} from '@/components/invite-requests';
import {WorkoutShareDialog} from '@/components/workout-share-dialog';
import {TodayWorkouts,WorkoutScheduleBadges,WorkoutScheduleConflict,WorkoutScheduleDays,WorkoutScheduleDialog} from '@/components/workout-schedule';
import {WorkoutCalendar,WorkoutCalendarOverview,WorkoutCalendarSettings} from '@/components/workout-calendar';
import {WorkoutSessionHistory} from '@/components/workout-session-history';
import {calendarExceptionSchema,ChangedCalendarOccurrence,deriveWorkoutOccurrences,type CalendarChange} from '@/lib/workout-calendar';
import {EntryEditDialog} from '@/components/entry-edit-dialog';
import {consumeShareFragment,takeWorkoutShareReturn} from '@/lib/workout-share-link';
import {readWorkoutSession,removeWorkoutSessions} from '@/lib/offline-store';
import {matchesAnnotationReceipt} from '@/lib/offline-model';
import {clearDeviceReminders} from '@/lib/push-browser';
import {closeWorkoutNotification} from '@/lib/workout-notification';
import {formatWorkoutTime,workoutNotificationCommand,workoutSeriesMutation,WorkoutAssignmentRemoved,type WorkoutLap,type WorkoutNotificationCommand,type WorkoutSeriesLog,type WorkoutSession} from '@/lib/workout-session';
import {workoutVariantTitle} from '@/lib/workout-variant-title';
import {warmupMinutes} from '@/lib/workout-duration';
import {registerNoteAutosave} from '@/lib/personal-notes-autosave';
import {sameWorkoutDays,weekdayFromCalendarDate,workoutScheduleSchema,type WorkoutSchedule,type WorkoutWeekday} from '@/lib/workout-schedule';
import {canMoveWorkoutLine,normalizeWorkoutGroups,WorkoutBlocksEditor,WorkoutSetsEditor} from '@/components/workout-advanced-editor';
import {WorkoutProgramDetails} from '@/components/workout-program-details';
import {WorkoutProgramExport} from '@/components/workout-program-export';
import {completeWorkoutItems,incompleteWorkoutMessage,parseWorkoutAdvanced,validateWorkoutProgram,type WorkoutItemAdvanced} from '@/lib/workout-advanced';

const WorkoutSessionScreen = lazy(() => import('@/components/workout-session').then(module => ({ default: module.WorkoutSessionScreen })));
const CardioProgressChart = lazy(() => import('@/components/cardio-progress-chart').then(module => ({ default: module.CardioProgressChart })));
const LoadProgression = lazy(() => import('@/components/training-insights').then(module => ({default:module.LoadProgression})));
const PersonalGoals = lazy(() => import('@/components/training-insights').then(module => ({default:module.PersonalGoals})));
const MemberInvitationDialog = lazy(() => import('@/components/member-invitation').then(module => ({ default: module.MemberInvitationDialog })));

type DraftItem={type:'free'|'machine';machineId?:string;machineName?:string;id?:string;sourceItemId?:string;exerciseId:string;sets:string;reps:string;weight:string;notes:string;description:string;advanced?:WorkoutItemAdvanced|null};
function changePrescription(previousId:string, nextId:string) {
 if(previousId===nextId)return {};
 if(nextId===WARMUP_EXERCISE_ID)return {sets:'1',reps:'',weight:''};
 return previousId===WARMUP_EXERCISE_ID?{sets:'3',reps:'8–12',weight:''}:{};
}
type WorkoutDraft={
 id?:string;version?:number;baseItemCount?:number;official:boolean;memberId:string;title:string;description:string;items:DraftItem[];
 variant?:{sourceId:string;defaultTitle:string};
 importedPrivateExercises?:Exercise[];
 recipient?:WorkoutRecipient;
 scheduleDays?:WorkoutWeekday[];
 scheduleAtOpen?:WorkoutSchedule;
 template?:{id:string;revision:number|null};
};
type PersonalDraft={weight?:string;note?:string;revision:string|null};
type CardLogDraft=PersonalDraft&{onLogged:(weight:string,note:string)=>void};
type LogDraft={kind:string;duration:string;distance:string;speed:string;exerciseId:string;workoutId:string;itemId?:string;weight:string;reps:string;sets:string;note:string;date:string;annotationRevision?:string|null;onLogged?:CardLogDraft['onLogged']};
type DraftWrite={operationId:string;payload:string};
type ScheduleDraft={workout:Workout;baseline:WorkoutSchedule;conflict?:{local:WorkoutWeekday[];server:WorkoutSchedule}};
class ChangedWorkoutSchedule extends Error {
 constructor(readonly currentSchedule:WorkoutSchedule){super('I giorni di allenamento sono stati aggiornati.');}
}
type Confirm={title:string;description:string;requiresConnection?:boolean;run:()=>Promise<void>};
const kg=(n:number|null|undefined)=>n==null?'—':new Intl.NumberFormat('it-IT',{maximumFractionDigits:2}).format(n);
const date=(s:string)=>new Date(s.length===10?s+'T12:00:00':s).toLocaleDateString('it-IT',{day:'2-digit',month:'short',year:'numeric'});
const today=romeDate;
const emptySchedule:WorkoutSchedule={days:[],revision:null};
const entryLabel=(e:Entry)=>e.kind==='timed_set'?formatWorkoutTime((e.duration??0)*1000,true):e.kind==='cardio'?`${kg((e.duration??0)/60)} min${e.distance?' · '+kg(e.distance)+' km':''}`:e.kind==='stretch'||e.kind==='contraction'?`${kg(e.duration)} s`:kg(e.weight)+' kg';
const initials=(s:string)=>s.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase();
const numeric=(s:string)=>Number(s.replace(',','.'));
function variantLoad(item:WorkoutItem,annotation:Annotation|undefined,history:Entry[]){
 const latest=history[0];
 if(annotation?.weight==null)return latest?.weight??item.target_weight;
 if(!latest)return annotation.weight;
 const annotatedAt=parseGymTimestamp(annotation.weight_updated_at??annotation.updated_at);
 // Earlier versions stored adjacent timestamps for the entry and its annotation.
 const fromLog=annotation.source_entry_id||(!annotation.revision&&history.some(entry=>{
  const delay=annotatedAt-parseGymTimestamp(entry.created_at);
  return entry.workout_item_id===item.id&&entry.weight===annotation.weight&&entry.note===annotation.note&&delay>=0&&delay<=10;
 }));
 if(fromLog||!Number.isFinite(annotatedAt))return latest.weight;
 const annotatedOn=romeDate(annotatedAt);
 const newer=latest.performed_at>annotatedOn||
  (latest.performed_at===annotatedOn&&parseGymTimestamp(latest.created_at)>annotatedAt);
 return newer?latest.weight:annotation.weight;
}
function Field({label,children,hint}:{label:string;children:ReactNode;hint?:string}){return <label className="field"><span>{label}</span>{children}{hint&&<small>{hint}</small>}</label>;}
function MuscleFilter({value,onChange,exercises}:{value:string;onChange:(value:string)=>void;exercises:Exercise[]}){
 const count=(category:string)=>exercises.filter(e=>matchesMuscle(e.muscle,category)).length;
 return <Select value={value} onValueChange={onChange}><SelectTrigger className="pick"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">Tutti i gruppi e categorie ({exercises.length})</SelectItem>{MUSCLE_GROUPS.map(group=><SelectGroup key={group.name}><SelectItem className="muscle-parent" value={group.name}>{group.name} ({count(group.name)})</SelectItem>{group.parts.map(part=><SelectItem className="muscle-child" key={part} value={part}>{part} ({count(part)})</SelectItem>)}</SelectGroup>)}</SelectContent></Select>;
}
function Pick({value,onChange,options,placeholder='Seleziona'}:{value:string;onChange:(value:string)=>void;options:{value:string;label:string;disabled?:boolean}[];placeholder?:string}){return <Select value={value||undefined} onValueChange={onChange}><SelectTrigger className="pick"><SelectValue placeholder={placeholder}/></SelectTrigger><SelectContent>{options.map(o=><SelectItem key={o.value} value={o.value} disabled={o.disabled}>{o.label}</SelectItem>)}</SelectContent></Select>;}
function EmptyState({title,description,action}:{title:string;description:string;action?:ReactNode}){return <Empty className="empty-state"><EmptyHeader><EmptyMedia variant="icon"><Dumbbell/></EmptyMedia><EmptyTitle>{title}</EmptyTitle><EmptyDescription>{description}</EmptyDescription></EmptyHeader>{action}</Empty>;}
function SideNav({view,mode,name,email,photoUrl,onView,onMode,isAdmin,onLogout,offline,inviteCount,member}:{view:string;mode:string;name:string;email:string;photoUrl?:string;onView:(v:string)=>void;onMode:(v:string)=>void;isAdmin:boolean;onLogout:()=>void;offline:boolean;inviteCount:number;member:Member}){
 const {setOpenMobile}=useSidebar();const nav=mode==='admin'?[['home','Panoramica',LayoutDashboard],['members','Iscritti',Users],['notifications','Notifiche',Bell],['official','Schede ufficiali',ClipboardList],['communications','Comunicazioni',Bell],['catalog','Gestione esercizi',Dumbbell],['machines','Macchinari',Activity],['settings','Impostazioni',Settings]] as const:[['home','Panoramica',LayoutDashboard],['workouts','Le mie schede',ClipboardList],['calendar','Calendario',CalendarDays],['statistics','Statistiche',ChartColumnIncreasing],['exercises','Esercizi e record',TrendingUp],['catalog','Catalogo esercizi',Dumbbell],['settings','Impostazioni',Settings]] as const;
 return <Sidebar className="app-sidebar" role="complementary" aria-label="Area utente">
  <SidebarHeader className="side-head"><Brand/></SidebarHeader>
  <SidebarContent className="side-content"><nav aria-label="Navigazione principale">
   <div className="nav-label">{mode==='admin'?'GESTIONE PALESTRA':'IL TUO ALLENAMENTO'}</div>
   <SidebarMenu>{nav.filter(([key])=>{
    if(mode!=='admin')return true;
    if(key==='members'||key==='notifications')return hasStaffCapability(member,'members');
    if(key==='official')return hasStaffCapability(member,'workouts');
    if(key==='catalog'||key==='machines')return hasStaffCapability(member,'catalog');
    if(key==='communications')return hasStaffCapability(member,'communications');
    return true;
   }).map(([key,label,Icon])=>{
    const active=view===key||(key==='workouts'&&view==='workout')||(key==='exercises'&&['exercise','records','record'].includes(view));
    return <SidebarMenuItem key={key}><SidebarMenuButton isActive={active} aria-current={active?'page':undefined}
     className="nav-button" onClick={()=>{onView(key);setOpenMobile(false);}}>
     <Icon size={19} aria-hidden="true"/><span>{label}</span>
     {key==='notifications'&&inviteCount>0&&<span className="nav-invite-count" aria-label={inviteCount+' richieste di invito in attesa'}>{inviteCount>99?'99+':inviteCount}</span>}
     {view===key&&<span className="nav-mark"/>}
    </SidebarMenuButton></SidebarMenuItem>;
   })}</SidebarMenu>
  </nav></SidebarContent>
  <SidebarFooter className="side-foot">
   {isAdmin&&!offline&&<div className="mode-control"><span>AREA</span>
    <div className="mode-options" role="group" aria-label="Area di lavoro">
     <button type="button" aria-pressed={mode==='user'} onClick={()=>{onMode('user');setOpenMobile(false);}}>Atleta</button>
     <button type="button" aria-pressed={mode==='admin'} onClick={()=>{onMode('admin');setOpenMobile(false);}}>Admin</button>
    </div>
   </div>}
   <div className="profile"><Avatar className="avatar" aria-hidden="true">
    {photoUrl&&<AvatarImage src={photoUrl} alt="" className="object-cover"/>}<AvatarFallback className="bg-transparent text-current">{initials(name)}</AvatarFallback>
   </Avatar><div><strong>{name}</strong><span>{mode==='admin'?staffRoleLabels[member.staff_role??'trainer']:'Atleta Iron House'}</span></div>
   <button type="button" onClick={onLogout} aria-label={offline?'Chiudi accesso offline':'Esci dall’account '+email}><LogOut size={17}/></button></div>
  </SidebarFooter>
 </Sidebar>;
}
function TimedRecords({entries,compact=false,summary,durationOnly=false}:{entries:Entry[];compact?:boolean;summary?:ExerciseHistorySummary;durationOnly?:boolean}){
 const groups=[['stretch','Allungamento','s'],['contraction','Contrazione','s'],['cardio','Durata cardio','min']] as const;
 function maximum(kind:string,key:'duration'|'distance',start:number|null){
  return entries.reduce((best,row)=>{
   const value=row.kind===kind?row[key]:null;
   return value==null?best:Math.max(best??value,value);
  },start);
 }
 const rows:{label:string;value:number;unit:string}[]=groups.flatMap(([kind,label,unit])=>{
  const value=maximum(kind,'duration',summary?.[kind]??null);
  return value==null||(durationOnly&&kind!=='cardio')?[]:[{label:durationOnly?'Durata riscaldamento':label,value:value/(kind==='cardio'?60:1),unit}];
 });
 const distance=maximum('cardio','distance',summary?.distance??null);
 if(!durationOnly&&distance!==null)rows.push({label:'Distanza cardio',value:distance,unit:'km'});
 if(!rows.length)return null;return <div className={compact?'timed-records compact':'timed-records'}>{rows.map(r=><div key={r.label}><span>{r.label}</span><strong>{kg(r.value)} {r.unit}</strong></div>)}</div>;
}
const deleteHistoryOfflineMessage='Torna online per eliminare una registrazione.';

function EntryHistory({entries,cardioOnly,durationOnly=false,workouts,recordId,onEdit,onDelete,deletionOffline,pendingEntries}:{
 entries:Entry[];cardioOnly:boolean;durationOnly?:boolean;workouts:Map<string,Workout>;recordId?:string;
 onEdit?:(entry:Entry,trigger:HTMLButtonElement)=>void;onDelete?:(entry:Entry)=>void;deletionOffline:boolean;pendingEntries:Entry[];
}){
 if(!entries.length)return <EmptyState title="Nessuna registrazione di questo tipo" description="Scegli un altro tipo oppure registra una nuova prestazione."/>;
 const showSpeed=!durationOnly&&(cardioOnly||entries.some(e=>e.kind==='cardio'&&e.exercise_id!==WARMUP_EXERCISE_ID));
 const pendingIds=new Set(pendingEntries.map(entry=>entry.id));
 const headers=['Data',...(durationOnly?['Durata (min)']:cardioOnly?['Durata (min)','Distanza (km)']:['Prestazione','Tipo / serie']),
  ...(showSpeed?['Velocità (km/h)']:[]),'Scheda','Note'];
 return <>{onDelete&&deletionOffline&&<p id="entry-history-delete-help" className="settings-help history-delete-help" role="status">
  {onEdit?'Torna online per modificare o eliminare una registrazione.':deleteHistoryOfflineMessage}
 </p>}
 {onEdit&&!deletionOffline&&entries.some(entry=>pendingIds.has(entry.id))&&
  <p id="entry-history-pending-help" className="settings-help history-delete-help" role="status">
   Attendi la sincronizzazione prima di modificare una registrazione.
  </p>}
 <div className="table-panel entry-history"><Table role="table" aria-label="Storico delle progressioni">
  <TableHeader role="rowgroup"><TableRow role="row">
   {headers.map(label=><TableHead key={label} role="columnheader" scope="col">{label}</TableHead>)}
   {onDelete&&<TableHead role="columnheader" scope="col"><span className="sr-only">Azioni</span></TableHead>}
  </TableRow></TableHeader>
  <TableBody role="rowgroup">{entries.map(entry=>{
   const day=date(entry.performed_at),speed=cardioSpeed(entry);
   const type=entry.kind==='timed_set'?'Tempo · serie '+entry.series_number:entry.kind==='cardio'?'Cardio':
    entry.kind==='stretch'?'Allungamento · '+entry.sets+' serie':entry.kind==='contraction'?'Contrazione · '+entry.sets+' serie':
    entry.series_number!=null?'Serie '+entry.series_number+' · '+entry.reps+' rip.':entry.sets+' × '+entry.reps;
   return <TableRow role="row" key={entry.id}>
    <HistoryCell label="Data">{day}</HistoryCell>
    {cardioOnly||durationOnly?<><HistoryCell label="Durata (min)">{kg(entry.duration==null?null:entry.duration/60)}</HistoryCell>
     {!durationOnly&&<HistoryCell label="Distanza (km)">{kg(entry.distance)}</HistoryCell>}</>:<>
     <HistoryCell label="Prestazione" className="weight-cell">{entryLabel(entry)}{entry.id===recordId&&<Trophy size={13} aria-hidden="true"/>}</HistoryCell>
     <HistoryCell label="Tipo / serie">{type}</HistoryCell>
    </>}
    {showSpeed&&<HistoryCell label="Velocità (km/h)"><strong>{kg(speed)}</strong>{speed!=null&&<small className="speed-source">{entry.speed!=null?'Registrata':'Media calcolata'}</small>}</HistoryCell>}
    <HistoryCell label="Scheda">{entry.workout_id?workouts.get(entry.workout_id)?.title||'Scheda archiviata':'Registrazione libera'}</HistoryCell>
    <HistoryCell label="Note" className="note-cell">{entry.note||'—'}</HistoryCell>
    {onDelete&&<TableCell role="cell" className="entry-history-actions"><div className="flex items-center gap-1">
     {onEdit&&((entry.kind??'weight')==='weight'||entry.kind==='cardio')&&
      <button type="button" className="icon-button" disabled={deletionOffline||pendingIds.has(entry.id)}
       aria-describedby={deletionOffline?'entry-history-delete-help':pendingIds.has(entry.id)?'entry-history-pending-help':undefined}
       aria-label={'Modifica registrazione del '+day} onClick={event=>onEdit(entry,event.currentTarget)}><Pencil size={16} aria-hidden="true"/></button>}
     <button type="button" className="icon-button" disabled={deletionOffline}
      aria-describedby={deletionOffline?'entry-history-delete-help':undefined}
      aria-label={'Elimina registrazione del '+day} onClick={()=>onDelete(entry)}><Trash2 size={16} aria-hidden="true"/></button>
    </div></TableCell>}
   </TableRow>;
  })}</TableBody>
 </Table></div></>;
}
function HistoryCell({label,className,children}:{label:string;className?:string;children:ReactNode}){
 return <TableCell role="cell" className={className}><span className="entry-history-label" aria-hidden="true">{label}</span>{children}</TableCell>;
}
function ProgressChart({entries}:{entries:Pick<Entry,'performed_at'|'weight'>[]}){
 const grouped=new Map<string,number>();entries.forEach(e=>grouped.set(e.performed_at,Math.max(grouped.get(e.performed_at)??0,e.weight)));const points=[...grouped].sort((a,b)=>a[0].localeCompare(b[0]));
 if(!points.length)return <div className="chart-empty"><TrendingUp size={28}/><p>Il grafico parte dal tuo primo allenamento.</p></div>;
 const maximum=Math.max(10,Math.ceil(Math.max(...points.map(p=>p[1]))/10)*10),start=new Date(points[0][0]).getTime(),end=new Date(points.at(-1)![0]).getTime();
 const x=(d:string)=>points.length===1?310:52+(new Date(d).getTime()-start)/Math.max(1,end-start)*510;const y=(w:number)=>150-w/maximum*118;
 const line=points.map(([d,w],i)=>`${i?'L':'M'}${x(d)} ${y(w)}`).join(' ');
 return <div className="chart"><svg viewBox="0 0 610 195" role="img" aria-label="Carico massimo registrato in ogni giorno, in chilogrammi"><defs><linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#ec3c3c" stopOpacity=".22"/><stop offset="100%" stopColor="#ec3c3c" stopOpacity="0"/></linearGradient></defs>{[0,0.5,1].map(v=><g key={v}><line x1="52" x2="572" y1={y(v*maximum)} y2={y(v*maximum)} stroke="#ffffff12" strokeDasharray="4 5"/><text x="39" y={y(v*maximum)+5} textAnchor="end" fill="#90929b" fontSize="14">{kg(v*maximum)}</text></g>)}{points.length>1&&<path d={line+` L${x(points.at(-1)![0])} 150 L${x(points[0][0])} 150 Z`} fill="url(#chart-fill)"/>}<path d={line} fill="none" stroke="#ed4141" strokeWidth="2.5"/>{points.map(([d,w])=><circle key={d} cx={x(d)} cy={y(w)} r="4" fill="#ed4141" stroke="#151619" strokeWidth="2"><title>{date(d)}: {kg(w)} kg</title></circle>)}<text x="52" y="181" fill="#90929b" fontSize="14">{date(points[0][0])}</text>{points.length>1&&<text x="572" y="181" textAnchor="end" fill="#90929b" fontSize="14">{date(points.at(-1)![0])}</text>}</svg></div>;
}
const blockedAccessMessage='L’accesso alla WebApp è bloccato. Contatta la segreteria della palestra.';

type GymAppProps={signedIn:boolean;signedInMemberId?:string;googleClientId?:string;provider?:'chatgpt'|'google'|'password';chatgptEnabled?:boolean;offlineShell?:boolean;appAccessBlocked?:boolean};
export default function GymApp(props:GymAppProps){
 const [owner,setOwner]=useState(props.signedInMemberId);
 const [expired,setExpired]=useState(false);
 const onExpired=useCallback(()=>{
  setExpired(true);
  void closeWorkoutNotification().catch(()=>{});
 },[]);
 if(expired)return <main className="entry-page"><Brand/><section className="loading-card">
  <LockKeyhole size={28} aria-hidden="true"/>
  <h1>Sessione scaduta</h1>
  <p role="alert">Accedi di nuovo con lo stesso account per riprendere le attività e sincronizzare le modifiche in attesa.</p>
  <button type="button" className="btn btn-primary" onClick={()=>window.location.replace('/?online=1')}>Vai all’accesso</button>
 </section></main>;
 return <GymWindow key={owner??''} owner={owner}>
  <GymWorkspace {...props} windowOwner={owner} onWindowOwner={setOwner} onExpired={onExpired}/>
 </GymWindow>;
}
function GymWorkspace({signedIn,signedInMemberId,googleClientId,provider,chatgptEnabled=true,offlineShell=false,appAccessBlocked=false,windowOwner,onWindowOwner,onExpired}:GymAppProps&{
 windowOwner?:string;onWindowOwner:(id:string)=>void;onExpired:()=>void;
}){
 const [serverData,setData]=useState<GymData|null>(null),[loading,setLoading]=useState(signedIn),[error,setError]=useState('');
 const [filter,setFilter]=useState('all'),[query,setQuery]=useState(''),[muscle,setMuscle]=useState('all'),[exerciseOrder,setExerciseOrder]=useState<ExerciseOrder>('name-asc'),[busy,setBusy]=useState(false),[workoutDraft,setWorkoutDraft]=useState<WorkoutDraft|null>(null),[memberDraft,setMemberDraft]=useState<Partial<Member>|null>(null),[logDraft,setLogDraft]=useState<LogDraft|null>(null),[exerciseDraft,setExerciseDraft]=useState<{id?:string;name:string;muscle:string;description:string;shared:boolean}|null>(null),[confirm,setConfirm]=useState<Confirm|null>(null),[setupName,setSetupName]=useState(''),[examples,setExamples]=useState(true);
 const [historyKind,setHistoryKind]=useState('all'),[equipmentFilter,setEquipmentFilter]=useState('all');
 const [variantLoading,setVariantLoading]=useState(false);
 const [scheduleDraft,setScheduleDraft]=useState<ScheduleDraft>();
 const [editorScheduleConflict,setEditorScheduleConflict]=useState<WorkoutSchedule>();
 const [entryEdit,setEntryEdit]=useState<{entry:Entry;trigger:HTMLButtonElement}|null>(null);
 const variantRequest=useRef<AbortController|null>(null);
 const [machineDraft,setMachineDraft]=useState<Partial<Machine>|null>(null);
 const [machineAvailability,setMachineAvailability]=useState<Machine|null>(null);
 const [prepareInvitation,setPrepareInvitation]=useState(true);
 const [accessMember,setAccessMember]=useState<Member|null>(null);
 const [selectedInviteRequest,setSelectedInviteRequest]=useState<InviteRequest|null>(null);
 const [inviteCount,setInviteCount]=useState(0);
 const [inviteRequestsRevision,setInviteRequestsRevision]=useState(0);
 const [memberEditBaseline,setMemberEditBaseline]=useState<Member>();
 const [memberSaveError,setMemberSaveError]=useState('');
 const [memberFilters,setMemberFilters]=useState(defaultRosterFilters);
 const [membershipMember,setMembershipMember]=useState<Member>();
 const [adminListRevision,setAdminListRevision]=useState(0);
 const inviteLookup=useRef<AbortController>(undefined);
 const {token:activationToken,dismiss:dismissActivation}=useActivationLink();
 const offline = useOfflineGym(offlineShell, windowOwner, appAccessBlocked, onExpired);
 const {snapshot, sync, suspend, recover, blockAccess, expireSession} = offline;
 const snapshotOwner = offline.state?.ownerId;
 useEffect(()=>{
  if(offlineShell&&snapshotOwner&&snapshotOwner!==windowOwner)onWindowOwner(snapshotOwner);
 },[offlineShell,snapshotOwner,windowOwner,onWindowOwner]);
 const [networkFailed,setNetworkFailed]=useState(false);
 const [openSaved, setOpenSaved] = useState(false);
 const [photoChange,setPhotoChange]=useState<{memberId:string;hasPhoto:boolean;revision:number}|null>(null);
 const draftBaseline = useRef('');
 const workoutWrite=useRef<DraftWrite|null>(null),logWrite=useRef<DraftWrite|null>(null),scheduleWrite=useRef<DraftWrite|null>(null);
 const dirtyWorkout = !!workoutDraft && JSON.stringify(workoutDraft) !== draftBaseline.current;
 const localState = offlineShell || (signedIn && snapshotOwner && snapshotOwner === (serverData?.member?.id || signedInMemberId))
  ? offline.state : null;
 const offlineMode = offlineShell || !offline.online || (networkFailed && openSaved && !!localState);
 const deletionOffline = offlineMode || networkFailed;
 const confirmOffline = !!confirm?.requiresConnection && deletionOffline;
 const selfView = serverData?.selectedMember?.id === localState?.ownerId;
 const localData = localState?.data;
 const pending = localState?.pending ?? 0;
 const pendingSchedules=localState?.pendingScheduleWorkoutIds;
 const data = useMemo(() => {
  if(offline.accessBlocked||(offlineMode&&snapshotOwner&&snapshotOwner!==windowOwner))return null;
  if(offlineMode)return offline.copyEnabled ? localData ?? null : offlineShell ? null : serverData;
  if(!serverData||!localData||!selfView||!pending)return serverData;
  const officialWorkouts=serverData.workouts.filter(w=>w.official);
  const officialIds=new Set(officialWorkouts.map(w=>w.id));
  const localWorkouts=localData.workouts.filter(w=>!w.official);
  const localIds=new Set(localWorkouts.map(w=>w.id));
  const serverWorkoutsById=new Map(serverData.workouts.map(w=>[w.id,w]));
  const annotations=new Map(serverData.annotations.map(a=>[a.item_id,a]));
  for(const annotation of localData.annotations){
   const current=annotations.get(annotation.item_id);
   if(!current||localState?.pendingAnnotationItems.includes(annotation.item_id)||new Date(annotation.updated_at)>new Date(current.updated_at))annotations.set(annotation.item_id,annotation);
  }
  const syncedEntryIds=new Set(serverData.entries.map(e=>e.id));
  return {
   ...serverData,
   workouts:[...officialWorkouts,...localWorkouts.map(workout=>{
    const remote=serverWorkoutsById.get(workout.id);
    if(!remote)return workout;
    return {...workout,archived:remote.archived,schedule:pendingSchedules?.includes(workout.id)?workout.schedule:remote.schedule};
   })],
   items:[...serverData.items.filter(item=>officialIds.has(item.workout_id)),...localData.items.filter(item=>localIds.has(item.workout_id))],
   annotations:[...annotations.values()],
   trainingSessions:localData.trainingSessions??serverData.trainingSessions,
   workoutCalendar:serverData.workoutCalendar&&{
    ...serverData.workoutCalendar,sessions:localData.workoutCalendar?.sessions??serverData.workoutCalendar.sessions,
   },
   entries:[...localData.entries.filter(entry=>!syncedEntryIds.has(entry.id)),...serverData.entries].sort(compareEntriesNewest),
  };
 },[offline.accessBlocked,offlineMode,offlineShell,offline.copyEnabled,localData,localState?.pendingAnnotationItems,serverData,selfView,pending,pendingSchedules,snapshotOwner,windowOwner]);
 const controller=useRef<AbortController|null>(null),selectedId=useRef<string|undefined>(undefined),exerciseTarget=useRef<number|null>(null);
 const lastHomeFetch=useRef(-Infinity);
 const applyAccessBlock=useCallback(async(ownerId?:string)=>{
  setData(null);
  setNetworkFailed(false);
  setOpenSaved(false);
  await blockAccess(ownerId);
 },[blockAccess]);
 const fetchPrivate=useCallback(async(url:string,options:RequestInit)=>{
  const response=await fetch(url,options);
  if(response.status===401||response.status===403){
   // A denied action or an incorrect confirmation password leaves the session valid.
   const failure=await response.clone().json().catch(()=>null) as {code?:string;memberId?:string}|null;
   if(options.signal?.aborted)return response;
   if((response.status===401&&failure?.code!=='reauthentication_failed')||failure?.code==='account_changed')expireSession();
   if(failure?.code==='app_access_blocked')await applyAccessBlock(failure.memberId??windowOwner);
  }
  return response;
 },[expireSession,applyAccessBlock,windowOwner]);
 const load=useCallback(async(memberId?:string,quiet=false)=>{
  if(quiet&&controller.current)return;
  controller.current?.abort();const c=new AbortController();controller.current=c;if(!quiet)setLoading(true);
  const verifiedAt=Date.now();
  try{
   const params=new URLSearchParams({compact:'1',admin:'1',advanced:'1'});
   if(memberId)params.set('member',memberId);
   const r=await fetch('/api/gym?'+params,{signal:c.signal,cache:'no-store'});
   if(c.signal.aborted)return;
   if(r.status===403){
    const failure=await r.clone().json().catch(()=>null) as {code?:string;memberId?:string}|null;
    if(c.signal.aborted)return;
    if(failure?.code==='app_access_blocked'){
     await applyAccessBlock(failure.memberId??signedInMemberId);
     throw new Error(blockedAccessMessage);
    }
   }
   if(r.status===401||(!memberId&&r.status===403)){
    expireSession();
    return;
   }
   if(r.status>=500&&!memberId){
    if(signedInMemberId)await recover(signedInMemberId,c.signal);
    if(!c.signal.aborted)setNetworkFailed(true);
    throw new Error('Il server è temporaneamente indisponibile.');
   }
   setNetworkFailed(false);
   setOpenSaved(false);
   const body=await r.json() as GymData & {error?:string};
   if(!r.ok)throw new Error(body.error||'Impossibile caricare i dati.');
   if(c.signal.aborted)return;
   if(body.member&&body.member.id!==windowOwner){
    if(windowOwner)expireSession();
    else onWindowOwner(body.member.id);
    return;
   }
   if(await snapshot(body,verifiedAt)===false)return;
   if(c.signal.aborted)return;
   if(!memberId)lastHomeFetch.current=performance.now();
   setData(body);selectedId.current=memberId;setError('');setSetupName(s=>s||body.identity.name);return body;
  }catch(e){
   if((e as Error).name!=='AbortError'){
    if(e instanceof TypeError&&!memberId){
     if(signedInMemberId&&!c.signal.aborted)await recover(signedInMemberId,c.signal);
     if(!c.signal.aborted)setNetworkFailed(true);
    }
    if(c.signal.aborted)return;
    setError((e as Error).message);throw e;
   }
  }
  finally{if(controller.current===c){controller.current=null;setLoading(false);}}
 },[snapshot,expireSession,recover,signedInMemberId,applyAccessBlock,windowOwner,onWindowOwner]);
 useEffect(()=>{if(signedIn&&!offlineShell)void load().catch(()=>{});return()=>controller.current?.abort();},[signedIn,offlineShell,load]);
 useEffect(()=>{
  if(!signedIn&&!offlineShell){
   void suspend();
   void closeWorkoutNotification().catch(()=>{});
  }
 },[signedIn,offlineShell,suspend]);
 const accessOwner=serverData?.member?.id||signedInMemberId||(offlineShell?snapshotOwner:undefined);
 const [calendarDay,setCalendarDay]=useState(romeDate);
 const [announcementRevision,setAnnouncementRevision]=useState(0);
 const [expiryDismissedFor,setExpiryDismissedFor]=useState<string>();
 useEffect(()=>{
  if(offline.accessBlocked)void closeWorkoutNotification().catch(()=>{});
 },[offline.accessBlocked]);
 useEffect(()=>{
  if(!signedIn||!accessOwner||offline.accessBlocked)return;
  const lifecycle=new AbortController();
  let checking=false;
  async function checkAccess(){
   if(document.visibilityState!=='visible')return;
   setCalendarDay(romeDate());
   if(!navigator.onLine||checking)return;
   checking=true;
   try{
    const response=await fetch('/api/gym?access=1',{cache:'no-store',signal:lifecycle.signal});
    const result=await response.json().catch(()=>null) as {code?:string;memberId?:string;subscriptionExpiresOn?:string|null;subscriptionStartsOn?:string;subscriptionType?:string}|null;
    if(lifecycle.signal.aborted)return;
    if(response.status===403&&result?.code==='app_access_blocked'){
     await applyAccessBlock(result.memberId??accessOwner);
    }else if(response.status===401||response.status===403||
     (response.ok&&typeof result?.memberId==='string'&&result.memberId&&result.memberId!==accessOwner)){
     expireSession();
    }else if(response.ok&&result&&result.memberId===accessOwner&&result.subscriptionExpiresOn!==undefined){
     const membership={subscription_expires_on:result.subscriptionExpiresOn,
      subscription_starts_on:result.subscriptionStartsOn??null,subscription_type:result.subscriptionType??null};
     setData(previous=>{
      const current=previous?.member;
      if(!current||current.id!==accessOwner||(
       current.subscription_expires_on===membership.subscription_expires_on&&
       current.subscription_starts_on===membership.subscription_starts_on&&
       current.subscription_type===membership.subscription_type))return previous;
      const selected=previous.selectedMember;
      return {
       ...previous,member:{...current,...membership},
       selectedMember:selected&&selected.id===accessOwner?{...selected,...membership}:selected,
      };
     });
    }
   }catch{
    // Keep the last confirmed state while the network is unavailable.
   }finally{
    checking=false;
   }
  }
  if(offlineShell)void checkAccess();
  const interval=window.setInterval(checkAccess,60_000);
  document.addEventListener('visibilitychange',checkAccess);
  window.addEventListener('focus',checkAccess);
  window.addEventListener('pageshow',checkAccess);
  window.addEventListener('online',checkAccess);
  return ()=>{
   lifecycle.abort();
   window.clearInterval(interval);
   document.removeEventListener('visibilitychange',checkAccess);
   window.removeEventListener('focus',checkAccess);
   window.removeEventListener('pageshow',checkAccess);
   window.removeEventListener('online',checkAccess);
  };
 },[signedIn,accessOwner,offline.accessBlocked,offlineShell,applyAccessBlock,expireSession]);
 const syncOwner=offline.copyEnabled&&!offline.accessBlocked&&offline.online&&snapshotOwner===windowOwner&&
  (offlineShell||serverData?.member?.id===snapshotOwner||signedInMemberId===snapshotOwner)?snapshotOwner:undefined;
 const retryPendingSync=Boolean(localState?.pending&&(offline.error||networkFailed));
 useEffect(()=>{
  if(!syncOwner)return;
  void sync(syncOwner).then(result=>{
   if(result&&!offlineShell)void load(selectedId.current).catch(()=>{});
  });
 },[syncOwner,offlineShell,sync,load]);
 useEffect(()=>{
  const owner=syncOwner;
  if(!owner||!retryPendingSync)return;
  const retry=()=>{
   if(document.visibilityState!=='visible')return;
   void sync(owner).then(result=>{
    if(result?.pending===0&&!offlineShell)void load(selectedId.current).catch(()=>{});
   });
  };
  const timer=window.setInterval(retry,15_000);
  window.addEventListener('focus',retry);
  return ()=>{window.clearInterval(timer);window.removeEventListener('focus',retry);};
 },[syncOwner,retryPendingSync,offlineShell,sync,load]);
 async function mutate(body:Record<string,unknown>,message:string,onlineOnly=false,retry?:RefObject<DraftWrite|null>){setBusy(true);try{
  const action=body.action;
  const canQueue=!retry?.current&&!onlineOnly&&offline.copyEnabled&&localState&&(!serverData||selfView||offlineMode)&&(mode==='user'||offlineMode)&&(
   (action==='workout'&&body.official===false&&body.memberId===localState.ownerId)
   ||(action==='workout-schedule'&&localState.data.workouts.some(w=>w.id===body.workoutId&&!w.official&&!w.archived))
   ||(action==='workout-occurrence'&&localState.data.workouts.some(w=>w.id===body.workoutId&&!w.archived))
   ||(action==='entry'&&(!body.workoutId||localState.data.workouts.some(w=>w.id===body.workoutId)))
  );
  if(canQueue){
   const queued=await offline.enqueue(localState.ownerId,body);
   if(offline.online&&!networkFailed){
    const result=await sync(localState.ownerId);
    if(result&&result.pending===0){
     if(!offlineShell)await load(selectedId.current).catch(()=>{});
     toast.success(message);
    }else toast.info('Salvato sul dispositivo');
   }else toast.info('Salvato sul dispositivo');
   return {ok:true,id:queued.id};
  }
  if(offlineMode||networkFailed)throw new Error('Questa operazione richiede una connessione.');

  let payload=JSON.stringify(body);
  const pendingWrite=retry?.current;
  if(retry){
   if(!member)throw new Error('Accedi di nuovo per salvare.');
   const protectedBody={...body,expectedMemberId:member.id};
   const fingerprint=JSON.stringify(protectedBody);
   if(retry.current&&retry.current.payload!==fingerprint){
    throw new Error('Il salvataggio precedente è ancora da confermare. Riprova con i dati già inviati.');
   }
   const write=retry.current??={operationId:crypto.randomUUID(),payload:fingerprint};
   // The server can commit a write even when the browser loses the response.
   payload=JSON.stringify({...protectedBody,operationId:write.operationId,interactiveSave:true});
  }
  let r:Response,result:{ok?:boolean;id?:string;error?:string;code?:string;memberId?:string;count?:number;schedule?:unknown;currentSchedule?:unknown;occurrence?:unknown};
  try{
   r=await fetchPrivate('/api/gym',{method:'POST',headers:{'Content-Type':'application/json'},body:payload});
   result=await r.json();
   if(retry&&(r.ok?result?.ok!==true:r.status>=500||typeof result?.error!=='string'))throw new Error();
   if(r.ok&&(action==='workout-schedule'||action==='workout'&&body.schedule)){
    const change=action==='workout-schedule'?body:body.schedule as {days:WorkoutWeekday[];expectedRevision:number|null};
    const saved=workoutScheduleSchema.safeParse(result.schedule);
    if(!saved.success||!result.id||result.id!==(body.workoutId??body.id??retry?.current?.operationId)||
      !sameWorkoutDays(saved.data.days,change.days as WorkoutWeekday[])||
      saved.data.revision!==Number(change.expectedRevision??0)+1)throw new Error();
   }
  }catch(e){
   if(retry)throw new Error('Salvataggio da confermare. Riprova con gli stessi dati.');
   throw e;
  }
  if(r.status===409&&result.code==='calendar_occurrence_conflict'){
   if(retry)retry.current=null;
   const remote=calendarExceptionSchema.safeParse(result.occurrence);
   throw new ChangedCalendarOccurrence(remote.data??null);
  }
  if(r.status===409&&result.code==='workout_schedule_conflict'){
   const current=workoutScheduleSchema.safeParse(result.currentSchedule);
   if(current.success){
    if(retry)retry.current=null;
    throw new ChangedWorkoutSchedule(current.data);
   }
  }
  // A retry can fail before the server finds the receipt of the original request.
  if(retry&&(r.ok||!pendingWrite))retry.current=null;
  if(!r.ok)throw new Error(result?.error||'Salvataggio non riuscito.',{cause:result?.code});
  if(action==='member'||action==='block-expired-members'||action==='archive'||action==='workout-expiry'||action==='template-save'||action==='workout'&&body.official===true||action==='workout-schedule'&&adminMode||action==='entry'||action==='delete-entry'){
   setAdminListRevision(value=>value+1);
  }
  try{await load(selectedId.current);toast.success(message);}catch{toast.warning('Salvataggio completato. Ricarica la pagina per visualizzare i dati aggiornati.');}return result;
 }catch(e){if(body.action!=='member'&&!(e instanceof ChangedWorkoutSchedule)&&!(e instanceof ChangedCalendarOccurrence))toast.error((e as Error).message);throw e;}finally{setBusy(false);}}
 async function saveMachineSettings(machineId:string,fields:MachineField[],version:number,template:MachineField[]):Promise<MachineSettings>{try{
  const templateKey=await machineTemplateKey(template);
  const r=await fetchPrivate('/api/gym',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'machine-settings',machineId,fields,version,templateKey})});
  const result=await r.json() as {settings:MachineSettings;error?:string};if(!r.ok)throw new Error(result.error||'Salvataggio dei settaggi non riuscito.');
  setData(d=>d&&d.selectedMember?.id===result.settings.member_id?{...d,machineSettings:[...d.machineSettings.filter(x=>x.machine_id!==machineId),result.settings]}:d);
  if(serverData?.member?.id===result.settings.member_id&&serverData.selectedMember?.id===result.settings.member_id){
   await load(selectedId.current).catch(()=>{});
  }
  return result.settings;
 }catch(e){toast.error((e as Error).message);throw e;}}
 function settingsPanel(machine:Machine,editable:boolean,memberId=target?.id){return <MachineSettingsPanel key={String(memberId)+machine.id} machine={machine} settings={memberId===target?.id?data?.machineSettings.find(s=>s.machine_id===machine.id):undefined} editable={editable&&!offlineMode} onSave={saveMachineSettings} onRefresh={async()=>{const refreshed=await load(selectedId.current);return refreshed?.machineSettings.find(s=>s.machine_id===machine.id);}}/>;}
 const run=(f:()=>Promise<unknown>)=>{void f().catch(()=>{});};
 const {route,navigate,closeTraining,heading:pageHeading}=useGymNavigation(data,load);
 const {mode,view,detailId}=route;
 const workoutLaunchRef=useRef<HTMLButtonElement>(null);
 const previousTraining=useRef<string>(undefined);
 useEffect(()=>{
  if(view==='workout'&&detailId===previousTraining.current)workoutLaunchRef.current?.focus({preventScroll:true});
  previousTraining.current=view==='training'?detailId:undefined;
 },[view,detailId]);
 const recordList=view==='records';
 const exerciseView=view==='exercise'||view==='record';
 const activeWorkout=view==='workout'||view==='training'?detailId:'',activeExercise=exerciseView?detailId:'';
 const setView=(v:string)=>{void navigate({view:v});};
 const member=data?.member,target=data?.selectedMember,isSelf=!!member&&target?.id===member.id,isAdmin=!offlineMode&&member?.role==='admin',adminMode=!offlineMode&&mode==='admin';
 const canManageMembers=!offlineMode&&hasStaffCapability(member,'members');
 const canManageOfficial=!offlineMode&&hasStaffCapability(member,'workouts');
 const canManageStaff=!offlineMode&&hasStaffCapability(member,'staff');
 const refreshHome=useEffectEvent(()=>{
  if(document.visibilityState!=='visible'||!navigator.onLine||busy||workoutDraft||scheduleDraft)return;
  const remaining=1000-(performance.now()-lastHomeFetch.current);
  if(remaining>0)return Math.ceil(remaining);
  if(offlineShell){
   if(syncOwner){
    lastHomeFetch.current=performance.now();
    void sync(syncOwner);
   }
  }else if(!selectedId.current){
   void load(undefined,true).catch(()=>{});
  }
 });
 useEffect(()=>{
  if(!['home','calendar'].includes(view)||adminMode||!isSelf)return;
  let timer:number|undefined;
  const refresh=()=>{
   window.clearTimeout(timer);
   const delay=refreshHome();
   if(delay!==undefined)timer=window.setTimeout(refresh,delay);
  };
  refresh();
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('focus',refresh);
  window.addEventListener('online',refresh);
  return ()=>{
   window.clearTimeout(timer);
   document.removeEventListener('visibilitychange',refresh);
   window.removeEventListener('focus',refresh);
   window.removeEventListener('online',refresh);
  };
 },[view,adminMode,isSelf,offline.online,syncOwner]);
 const adminRoster=useGymAdminList<Member>(canManageMembers&&adminMode&&view==='members'?member?.id??'':'',adminListRevision,'members',query.trim(),{filters:memberFilters,calendarDay});
 const officialExpiry=filter==='expiring'?'due':filter==='expired'||filter==='soon'?filter:undefined;
 const adminOfficial=useGymAdminList<Workout>(isAdmin&&adminMode&&view==='official'&&hasStaffCapability(member,'workouts')?member.id:'',adminListRevision,'official',query.trim(),{
  archived:filter==='archived',workoutExpiry:officialExpiry?{mode:officialExpiry,day:calendarDay}:undefined,
 });
 useEffect(()=>()=>inviteLookup.current?.abort(),[view,member?.id,adminMode]);
 useEffect(()=>()=>variantRequest.current?.abort(),[view,activeWorkout,member?.id,offlineMode]);
 const [trainingCommand,setTrainingCommand]=useState<WorkoutNotificationCommand>();
 const [trainingOccurrence,setTrainingOccurrence]=useState<string>();
 const [historySession,setHistorySession]=useState<{workoutId:string;id:string}>();
 useEffect(()=>{
  if(!signedIn||activationToken||offlineShell)return;
  function returnToShare(){
   const token=takeWorkoutShareReturn();
   if(token&&mayLeaveGymView())window.location.replace('/scheda/'+token);
  }
  returnToShare();
  window.addEventListener('hashchange',returnToShare);
  return ()=>window.removeEventListener('hashchange',returnToShare);
 },[signedIn,activationToken,offlineShell]);

 useEffect(()=>{
  if(!member)return;
  function openAnnouncements(){
   if(view==='training'||offlineMode)return;
   setAnnouncementRevision(value=>value+1);
   if(view!=='communications'&&(view!=='home'||adminMode||!isSelf)){
    void navigate({view:'home',mode:'user',memberId:''});
   }
  }
  function followLink(){
   if(consumeShareFragment('comunicazioni')==='1')openAnnouncements();
   if(consumeShareFragment('calendario')==='1'&&view!=='training'){
    void navigate({view:'calendar',mode:'user',memberId:''});
   }
   if(offlineMode)return;
   const savedId=consumeShareFragment('scheda-salvata');
   if(savedId&&data?.workouts.some(row=>row.id===savedId&&row.member_id===member?.id)){
    void navigate({view:'workout',mode:'user',memberId:'',detailId:savedId});
   }
   if(consumeShareFragment('inviti-richieste')==='1'&&canManageMembers){
    void navigate({view:'notifications',mode:'admin',memberId:''});
   }
  }
  function receiveInviteNotice(event:MessageEvent){
   if(event.data?.type==='OPEN_GYM_ANNOUNCEMENTS'&&event.source===navigator.serviceWorker.controller){
    event.ports[0]?.postMessage(true);
    openAnnouncements();
    return;
   }
   if(event.data?.type==='OPEN_WORKOUT_CALENDAR'&&event.source===navigator.serviceWorker.controller){
    event.ports[0]?.postMessage(true);
    if(view!=='training')void navigate({view:'calendar',mode:'user',memberId:''});
    return;
   }
   if(event.data?.type==='OPEN_INVITE_REQUESTS'&&event.source===navigator.serviceWorker.controller){
    event.ports[0]?.postMessage(canManageMembers);
    if(canManageMembers)void navigate({view:'notifications',mode:'admin',memberId:''});
   }
  }
  followLink();
  window.addEventListener('hashchange',followLink);
  navigator.serviceWorker?.addEventListener('message',receiveInviteNotice);
  return ()=>{
   window.removeEventListener('hashchange',followLink);
   navigator.serviceWorker?.removeEventListener('message',receiveInviteNotice);
  };
 },[member,canManageMembers,offlineMode,data,navigate,view,adminMode,isSelf]);

 useEffect(()=>{
  if(!canManageMembers||!adminMode||networkFailed)return;
  let controller:AbortController|undefined;
  function refreshInviteCount(){
   if(document.visibilityState!=='visible')return;
   controller?.abort();
   const request=new AbortController();
   controller=request;
   void fetchPrivate('/api/admin/invite-requests?count=1',{cache:'no-store',signal:request.signal}).then(async response=>{
    if(!response.ok)return;
    const body=await response.json() as {pendingCount:number};
    if(!request.signal.aborted&&Number.isSafeInteger(body.pendingCount))setInviteCount(body.pendingCount);
   }).catch(()=>{});
  }
  refreshInviteCount();
  const interval=window.setInterval(refreshInviteCount,20000);
  document.addEventListener('visibilitychange',refreshInviteCount);
  return ()=>{
   controller?.abort();
   window.clearInterval(interval);
   document.removeEventListener('visibilitychange',refreshInviteCount);
  };
 },[canManageMembers,adminMode,networkFailed,fetchPrivate]);

 function manageInviteRequest(request:InviteRequest){
  inviteLookup.current?.abort();
  const lookup=new AbortController();
  inviteLookup.current=lookup;
  void fetchAdminList<{member:Member|null}>(new URLSearchParams({adminList:'invite',email:request.email}),lookup.signal)
   .then(({member:existing})=>{
    if(lookup.signal.aborted)return;
    if(existing?.role==='admin'&&!canManageStaff){
     toast.error('Chiedi al proprietario di gestire l’invito dello staff.');return;
    }
    setSelectedInviteRequest(request);
    if(existing){setAccessMember(existing);return;}
    setPrepareInvitation(true);
    setMemberDraft({name:request.name,email:request.email,role:'user',status:'active'});
   }).catch(()=>{if(!lookup.signal.aborted)toast.error('Impossibile verificare l’iscritto. Riprova.');});
 }
 function openMemberEditor(account:Member){
  setMemberEditBaseline(account);
  setMemberSaveError('');
  setMemberDraft(account);
 }
 function closeMemberEditor(){
  setMemberDraft(null);
  setMemberEditBaseline(undefined);
  setMemberSaveError('');
  setSelectedInviteRequest(null);
 }

 async function resolveInviteRequest(requestId:string){
  try{
   const response=await fetchPrivate('/api/admin/invite-requests',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'resolve',id:requestId}),
   });
   if(!response.ok)throw new Error();
   setSelectedInviteRequest(current=>current?.id===requestId?null:current);
   setInviteCount(count=>Math.max(0,count-1));
   setInviteRequestsRevision(revision=>revision+1);
  }catch{
   toast.error('L’invito è disponibile. La richiesta è ancora in attesa nelle Notifiche.');
  }
 }

 useEffect(()=>{
  if(!member||!isSelf)return;
  const owner=member.id;
  async function launch(request:WorkoutNotificationCommand){
   const saved=await readWorkoutSession(owner,request.workoutId);
   if(!saved?.notifications||saved.id!==request.sessionId)return false;
   if(await navigate({view:'training',mode:'user',memberId:'',detailId:request.workoutId})){
    setTrainingOccurrence(undefined);
    setHistorySession(undefined);
    setTrainingCommand(request);
   }
   // The app owns the existing navigation and draft confirmation.
   return true;
  }
  function launchFromNotification(){
   const params=new URLSearchParams(location.hash.slice(1));
   if(!params.has('allenamento'))return;
   const request=workoutNotificationCommand({
    sessionId:params.get('allenamento'),workoutId:params.get('scheda'),action:params.get('azione'),commandId:params.get('richiesta'),
   });
   history.replaceState(history.state,'',location.pathname+location.search);
   if(request)void launch(request).then(opened=>{
    if(!opened)void closeWorkoutNotification(request.sessionId).catch(()=>{});
   }).catch(()=>{});
  }
  function receiveNotification(event:MessageEvent){
   if(event.data?.type!=='WORKOUT_NOTIFICATION_LAUNCH'||event.source!==navigator.serviceWorker.controller)return;
   const request=workoutNotificationCommand(event.data.command);
   if(request)void launch(request).then(
    opened=>event.ports[0]?.postMessage(opened),()=>event.ports[0]?.postMessage(false),
   );
  }
  launchFromNotification();
  window.addEventListener('hashchange',launchFromNotification);
  navigator.serviceWorker?.addEventListener('message',receiveNotification);
  return ()=>{
   window.removeEventListener('hashchange',launchFromNotification);
   navigator.serviceWorker?.removeEventListener('message',receiveNotification);
  };
 },[member,isSelf,navigate]);

 async function saveTrainingLap(lap:WorkoutLap):Promise<'device'|'server'>{
  if(!member||!workout||workout.member_id!==member.id)throw new Error('Riapri la tua scheda prima di salvare il tempo.');
  const alias=localState?.itemAliases[lap.itemId];
  const itemId=alias?.workoutId===workout.id?alias.itemId:lap.itemId;
  const body={
   action:'entry',kind:'timed_set',workoutId:workout.id,exerciseId:lap.exerciseId,itemId,
   seriesNumber:lap.series,duration:lap.seconds,weight:0,reps:1,sets:1,note:'',date:lap.date,
   sessionId:lap.sessionId,step:lap.step,
  };
  return saveTrainingOperation(body,lap.id,'Tempo non salvato. Riprova.');
 }

 async function saveTrainingTimeName(lapId:string,name:string,operationId:string){
  await saveTrainingOperation({action:'rename-time',lapId,name},operationId,'Nome del tempo non salvato. Riprova.');
 }

 async function saveTrainingSeries(series:WorkoutSeriesLog):Promise<'device'|'server'>{
  if(!workout)throw new Error('Riapri la tua scheda prima di salvare.');
  const alias=localState?.itemAliases[series.itemId];
  const itemId=alias?.workoutId===workout.id?alias.itemId:series.itemId;
  return saveTrainingOperation(workoutSeriesMutation(series,workout.id,itemId),series.id,
   series.duration===undefined?'Serie non salvata. Riprova.':'Durata non salvata. Riprova.');
 }

 async function startTrainingSession(session:WorkoutSession){
  if(!workout||!session.startedAt||!session.workoutVersion)throw new Error('Riapri la scheda prima di iniziare.');
  return saveTrainingOperation({
   action:'session-start',sessionId:session.id,workoutId:workout.id,workoutVersion:session.workoutVersion,
   startedAt:session.startedAt,occurrenceDate:session.occurrenceDate,
   equipmentChoices:session.planItems?.map(item=>({
    itemId:item.id,exerciseId:item.alternative?.exerciseId??item.exerciseId,unavailable:!!item.unavailable&&!item.alternative,
   })),
  },session.id,'Avvio della sessione da confermare. Riprova.');
 }

 async function finishTrainingSession(session:WorkoutSession){
  if(!session.finish)throw new Error('Manca l’orario di conclusione.');
  return saveTrainingOperation({
   action:'session-finish',sessionId:session.id,finishedAt:session.finish.at,interrupted:session.finish.interrupted,
  },session.finish.operationId,'Chiusura della sessione da confermare. Riprova.');
 }

 async function saveTrainingOperation(body:Record<string,unknown>,operationId:string,errorMessage:string):Promise<'device'|'server'>{
  if(!member||!workout||workout.member_id!==member.id)throw new Error('Riapri la tua scheda prima di salvare.');
  if(offline.copyEnabled&&localState?.ownerId===member.id&&localState.data.workouts.some(w=>w.id===workout.id)){
   await offline.enqueue(member.id,body,operationId);
   if(offline.online&&!networkFailed){
    void sync(member.id).then(result=>{
     if(result&&!offlineShell)void load(selectedId.current).catch(()=>{});
    });
   }
   return 'device';
  }
  if(offlineMode||networkFailed)throw new Error('Connettiti a internet per salvare.');
  const response=await fetchPrivate('/api/gym',{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({...body,operationId,expectedMemberId:member.id}),
  }).catch(()=>{throw new Error(errorMessage);});
  const result=await response.json().catch(()=>{throw new Error(errorMessage);}) as {ok?:boolean;error?:string;code?:string;memberId?:string};
  if(response.status===400&&result.code==='workout_assignment_removed'&&body.seriesNumber!==undefined){
   void load(selectedId.current).catch(()=>{});
   throw new WorkoutAssignmentRemoved(result.error);
  }
  if(!response.ok)throw new Error(result.error||errorMessage);
  if(result.ok!==true)throw new Error(errorMessage);
  void load(selectedId.current).catch(()=>{});
  return 'server';
 }

 async function logout(){
  if(!mayLeaveGymView())return;
  const signOut=async()=>{
   controller.current?.abort();
   if(!offlineMode||offline.online){
    const response=await fetch('/api/auth/logout',{redirect:'manual',cache:'no-store'});
    if(response.type!=='opaqueredirect'&&!response.ok)throw new Error('Uscita non riuscita. Riprova.');
   }
   await closeWorkoutNotification().catch(()=>{});
   void clearDeviceReminders().catch(()=>{});
   if(member)await removeWorkoutSessions(member.id).catch(()=>{});
   await offline.close(localState?.ownerId ?? member?.id);
   setData(null);
   if(!offlineMode||offline.online)window.location.assign(window.location.origin);
  };
  if(localState?.pending){
   setConfirm({title:'Uscire e scartare le modifiche in attesa?',description:'Annulla per tornare all’app e sincronizzare le modifiche. Se esci adesso, le modifiche rimaste solo su questo dispositivo saranno eliminate.',run:async()=>{try{await signOut();}catch(e){toast.error((e as Error).message);throw e;}}});
  }else void signOut().catch(e=>toast.error((e as Error).message));
 }
 function syncNow(){
  if(networkFailed){void load().catch(()=>{});return;}
  if(!localState)return;
  void sync(localState.ownerId).then(result=>{if(result&&!offlineShell)void load(selectedId.current).catch(()=>{});});
 }
 function resolvePending(operationId:string,choice:'server'|'copy'|'local'|'detach'){
  if(!localState)return;
  void offline.resolve(localState.ownerId,operationId,choice).then(result=>{
   if(result&&!offlineShell&&offline.online)void load(selectedId.current).catch(()=>{});
  }).catch(()=>toast.error('Impossibile aggiornare la modifica in attesa.'));
 }
 const exMap=new Map(data?.exercises.map(e=>[e.id,e])??[]),workMap=new Map(data?.workouts.map(w=>[w.id,w])??[]);
 // After a local creation is acknowledged the queue can be empty before
 // the next GET includes the sheet. Keep the current screen mounted.
 const syncingWorkout=view==='training'&&isSelf&&!workMap.has(activeWorkout)&&localState?.ownerId===member?.id
  ?localData?.workouts.find(row=>row.id===activeWorkout&&row.member_id===member?.id):undefined;
 const active=data?.workouts.filter(w=>!w.archived)??[],workout=workMap.get(activeWorkout)??syncingWorkout,exercise=exMap.get(activeExercise);
 const weekday=weekdayFromCalendarDate(calendarDay);
 const calendarSessions=useMemo(
  ()=>[...(data?.trainingSessions??[]),...(data?.workoutCalendar?.sessions??[])],
  [data?.trainingSessions,data?.workoutCalendar?.sessions],
 );
 const todaysCandidates=useMemo(()=>{
  if(!isSelf||adminMode)return [];
  const counts=new Map<string,number>();
  for(const item of data?.items??[])counts.set(item.workout_id,(counts.get(item.workout_id)??0)+1);
  const workouts=(data?.workouts??[]).filter(workout=>counts.has(workout.id));
  const map=new Map(workouts.map(workout=>[workout.id,workout]));
  return deriveWorkoutOccurrences(workouts,data?.workoutCalendar,calendarDay,calendarDay,calendarDay,calendarSessions).flatMap(occurrence=>{
   const workout=map.get(occurrence.workoutId);
   if(!workout||workout.archived||(occurrence.state!=='planned'&&occurrence.state!=='in-progress'))return [];
   return [{workout,sourceDate:occurrence.sourceDate,exerciseCount:counts.get(workout.id)!,inProgress:occurrence.state==='in-progress'}];
  });
 },[isSelf,adminMode,data?.items,data?.workouts,data?.workoutCalendar,calendarDay,calendarSessions]);
 const todayIds=useMemo(()=>new Set(todaysCandidates.map(({workout})=>workout.id)),[todaysCandidates]);
 const [resumeToday,setResumeToday]=useState<{owner:string;slots:Map<string,string|undefined>}>();
 useEffect(()=>{
  const owner=member?.id;
  if((view!=='home'&&view!=='calendar')||!owner||!offline.copyEnabled)return;
  const ids=new Set(todaysCandidates.map(candidate=>candidate.workout.id));
  if(view==='calendar')for(const session of calendarSessions){
   if(session.status==='in_progress')ids.add(session.workoutId);
  }
  let live=true;
  void Promise.all([...ids].map(async id=>{
   const checkpoint=await readWorkoutSession(owner,id).catch(()=>undefined);
   return checkpoint?([id,checkpoint.occurrenceDate] as const):null;
  })).then(slots=>{
   if(live)setResumeToday({owner,slots:new Map(slots.filter(slot=>slot!==null))});
  });
  return ()=>{live=false;};
 },[view,member?.id,offline.copyEnabled,todaysCandidates,calendarSessions]);
 const resumeSlots=new Map(offline.copyEnabled&&resumeToday?.owner===member?.id?resumeToday?.slots:undefined);
 for(const session of data?.trainingSessions??[]){
  if(session.status==='in_progress'&&!resumeSlots.has(session.workoutId))resumeSlots.set(session.workoutId,session.occurrenceDate??undefined);
 }
 const todayWorkouts=todaysCandidates.map(candidate=>({
  ...candidate,
  resume:!!resumeSlots?.has(candidate.workout.id)&&
   (resumeSlots.get(candidate.workout.id)===undefined||resumeSlots.get(candidate.workout.id)===candidate.sourceDate),
  otherLocalSession:!!resumeSlots?.get(candidate.workout.id)&&resumeSlots.get(candidate.workout.id)!==candidate.sourceDate,
  pending:pendingSchedules?.includes(candidate.workout.id),
  conflicted:localState?.conflictedScheduleWorkoutIds.includes(candidate.workout.id),
 })).sort((a,b)=>Number(b.resume)-Number(a.resume)||b.workout.official-a.workout.official||
  b.workout.updated_at.localeCompare(a.workout.updated_at)||a.workout.id.localeCompare(b.workout.id));
 const otherHomeWorkouts=active.filter(workout=>!todayIds.has(workout.id)).slice(0,4);
 const historySummary=data?.historySummary;
 const pendingEntries=useMemo(()=>{
  if(!historySummary||!pending||!serverData||!data)return [];
  const synced=new Set(serverData.entries.map(entry=>entry.id));
  return data.entries.filter(entry=>!synced.has(entry.id));
 },[historySummary,pending,serverData,data]);
 const workoutDays=useMemo(()=>{
  if(!historySummary)return trainingDays(data?.entries??[]);
  if(!pendingEntries.length)return historySummary.days;
  const days=new Map(historySummary.days.map(day=>[day.date,day.registrations]));
  for(const entry of pendingEntries)days.set(entry.performed_at,(days.get(entry.performed_at)??0)+1);
  return [...days].sort(([a],[b])=>b.localeCompare(a)).map(([date,registrations])=>({date,registrations}));
 },[historySummary,data?.entries,pendingEntries]);
 const pagedHistory=useGymHistory(offlineMode?null:serverData,target?.id??'',activeExercise,view==='workout'?activeWorkout:'',
  view==='workout'?'timed_set':historyKind);
 const exerciseEntries=data?.entries.filter(e=>e.exercise_id===activeExercise)??[];
 const weightEntries=historyEntries(exerciseEntries,'weight');
 const recordCandidates=pagedHistory.page?.record?[pagedHistory.page.record,...weightEntries]:weightEntries;
 const record=recordCandidates.length?recordCandidates.reduce((best,e)=>e.weight>best.weight?e:best):null;
 const historyRecords=historySummary?.exercises.find(row=>row.id===activeExercise);
 const scopedLocal=pagedHistory.page?pendingEntries: data?.entries??[];
 const localPage=scopedLocal.filter(entry=>activeExercise?entry.exercise_id===activeExercise:entry.workout_id===activeWorkout);
 const currentHistoryKind=view==='workout'?'timed_set':historyKind;
 const localMatches=historyEntries(localPage,currentHistoryKind);
 const pageEntries=pagedHistory.page?.entries;
 const pageIds=new Set(pageEntries?.map(entry=>entry.id));
 const unsyncedMatches=pageEntries?localMatches.filter(entry=>!pageIds.has(entry.id)):[];
 const displayedHistory=pagedHistory.page?
  [...pagedHistory.page.entries,...unsyncedMatches].sort(compareEntriesNewest):
  localMatches;
 const cardioEntries=pagedHistory.page?.cardioEntries;
 const cardioSample=cardioEntries?[
  ...cardioEntries,
  ...pendingEntries.filter(entry=>entry.exercise_id===activeExercise&&entry.kind==='cardio'&&
   !cardioEntries.some(row=>row.id===entry.id)),
 ].sort(compareEntriesNewest).slice(0,100):historyEntries(exerciseEntries,'cardio');
 const historyProgress=historySummary&&(pagedHistory.failed||pagedHistory.page?.next)?
  <div className="settings-actions">
   {pagedHistory.failed&&<><span role="alert">Impossibile caricare lo storico.</span>
    <button className="btn btn-outline" onClick={pagedHistory.retry}>Riprova lo storico</button></>}
   {!pagedHistory.failed&&pagedHistory.page?.next&&
    <button className="btn btn-outline" onClick={pagedHistory.loadMore}>Mostra registrazioni precedenti</button>}
  </div>:null;
 const weightRecordIds=useMemo(()=>new Set([...(data?.historySummary?.recordExerciseIds??[]),
  ...historyEntries(data?.entries??[],'weight').map(entry=>entry.exercise_id)]),[data?.entries,data?.historySummary]);
 const knownExerciseIds=useMemo(()=>new Set([
  ...(data?.historySummary?.recordedExerciseIds??[]),
  ...(data?.entries??[]).map(entry=>entry.exercise_id),
  ...(data?.items??[]).map(item=>item.exercise_id),
 ]),[data?.entries,data?.historySummary,data?.items]);
 const weightRecordCount=data?.exercises.filter(e=>weightRecordIds.has(e.id)).length??0;
 const resetView=(v:string)=>{void navigate({view:v,memberId:adminMode&&v!=='exercises'?'':route.memberId});setQuery('');setFilter('all');setMuscle('all');setEquipmentFilter('all');};
 function showDashboardList(selected:DashboardFilter) {
  if(selected==='maintenance'){resetView('machines');setFilter('unavailable');return;}
  if(selected==='workout-expired'||selected==='workout-soon'){
   resetView('official');setFilter(selected==='workout-expired'?'expired':'soon');return;
  }
  resetView('members');
  const filters={...defaultRosterFilters,role:'user' as const};
  if(selected==='active')filters.status='active';
  if(selected==='blocked')filters.appAccess='blocked';
  if(selected==='membership-soon'||selected==='membership-expired')filters.subscriptionExpiry=selected==='membership-soon'?'soon':'expired';
  if(selected==='certificate-soon'||selected==='certificate-expired')filters.medicalExpiry=selected==='certificate-soon'?'soon':'expired';
  setMemberFilters(filters);
 }
 const switchMode=(m:string)=>{void navigate({mode:m,view:'home',memberId:''});setQuery('');setFilter('all');setEquipmentFilter('all');};
 function createOther(index:number,name:string){if(offlineMode){toast.error('Connettiti a Internet per creare un esercizio.');return;}exerciseTarget.current=index;setExerciseDraft({name:name.trim().slice(0,100),muscle:'Full body',description:'',shared:!!workoutDraft?.official});}
 const workoutEditorTrigger=useRef<HTMLElement|null>(null);
 const restoreWorkoutEditorFocus=useRef(false);
 function startWorkoutDraft(draft:WorkoutDraft,trigger?:HTMLElement|null){
  workoutEditorTrigger.current=trigger??(document.activeElement instanceof HTMLElement?document.activeElement:null);
  restoreWorkoutEditorFocus.current=false;
  workoutWrite.current=null;
  setEditorScheduleConflict(undefined);
  draftBaseline.current=JSON.stringify(draft);
  setWorkoutDraft(draft);
 }
 function closeWorkoutDraft(){
  if(!busy&&(!dirtyWorkout||window.confirm('Vuoi scartare le modifiche alla scheda?'))){
   restoreWorkoutEditorFocus.current=true;
   setWorkoutDraft(null);
  }
 }
 function newWorkout(official=false,memberId=official?'':member?.id||''){startWorkoutDraft({official,memberId,title:'',description:'',items:[]});}
 function draftItem(item:WorkoutItem):DraftItem {
  return {
   id:item.id,type:item.machine_id||item.machine_name||exMap.get(item.exercise_id)?.equipment==='machine'?'machine':'free',
   exerciseId:item.exercise_id,machineId:item.machine_id||'',machineName:item.machine_name,sets:String(item.sets),reps:item.reps,
   weight:item.target_weight==null?'':String(item.target_weight),notes:item.notes,description:item.description,
   advanced:parseWorkoutAdvanced(item.advanced_json),
  };
 }
 function editWorkout(w:Workout){
  const items=data?.items.filter(item=>item.workout_id===w.id)??[];
  if(!completeWorkoutItems(w,items)){toast.error(incompleteWorkoutMessage);return;}
  startWorkoutDraft({id:w.id,version:w.version,official:!!w.official,memberId:w.member_id,title:w.title,description:w.description,
   scheduleAtOpen:w.schedule,baseItemCount:items.length,items:items.map(draftItem)});
 }
 function startWorkoutImport(draft:ImportedWorkoutDraft,exercises:Exercise[],trigger:HTMLButtonElement|null){
  startWorkoutDraft({...draft,importedPrivateExercises:exercises.filter(exercise=>exercise.owner_id===draft.memberId)},trigger);
 }
 async function startWorkoutVariant(source:Workout,items:WorkoutItem[],trigger?:HTMLElement){
  if(!data||!isSelf||source.member_id!==member?.id||!source.official||source.archived||variantRequest.current)return;
  if(!completeWorkoutItems(source,items)){toast.error(incompleteWorkoutMessage);return;}
  const request=new AbortController();
  variantRequest.current=request;
  setVariantLoading(true);
  try{
   const response=await fetchPrivate('/api/gym?variant='+encodeURIComponent(source.id),{cache:'no-store',signal:request.signal});
   if(!response.ok)throw new Error('Impossibile recuperare i carichi della scheda. Riprova.');
   const {entries:serverWeights}=await response.json() as {entries:Entry[]};
   if(request.signal.aborted)return;
   const weights=new Map(pendingEntries.filter(entry=>(entry.kind??'weight')==='weight'&&
    entry.workout_id===source.id&&!entry.series_step)
    .map(entry=>[entry.id,entry]));
   for(const entry of serverWeights)weights.set(entry.id,entry);
   const recentWeights=[...weights.values()].sort(compareEntriesNewest);
   const ordinal=data.workouts.reduce((max,row)=>row.variant_of_workout_id===source.id?Math.max(max,row.variant_number??0):max,0)+1;
   const title=workoutVariantTitle(ordinal,source.title);
   const variants=items.map(item=>{
    const {id,...draft}=draftItem(item);
    const annotation=data.annotations.find(row=>row.item_id===id);
    const uniqueExercise=items.filter(row=>row.exercise_id===item.exercise_id).length===1;
    const history=recentWeights.filter(entry=>entry.exercise_id===item.exercise_id&&
     (entry.workout_item_id===id||(!entry.workout_item_id&&uniqueExercise)));
    const weight=variantLoad(item,annotation,history);
    return {...draft,sourceItemId:id,weight:weight==null?'':String(weight)};
   });
   startWorkoutDraft({official:false,memberId:source.member_id,title,description:source.description,items:variants,
    baseItemCount:items.length,variant:{sourceId:source.id,defaultTitle:title}},trigger);
  }catch{
   if(!request.signal.aborted)toast.error('Impossibile recuperare i carichi della scheda. Riprova.');
  }finally{
   variantRequest.current=null;
   setVariantLoading(false);
  }
 }
 async function saveWorkoutDraft(draft:WorkoutDraft){
  const {variant,importedPrivateExercises,id,version,official,memberId,title,description,scheduleDays,scheduleAtOpen}=draft;
  const schedule=scheduleDays&&!sameWorkoutDays(scheduleDays,scheduleAtOpen?.days??[])
   ? {days:scheduleDays,expectedRevision:scheduleAtOpen?.revision??null} : undefined;
  const invalidProgram=validateWorkoutProgram(draft.items.map(item=>({...item,sets:Number(item.sets)})),WARMUP_EXERCISE_ID);
  if(invalidProgram){toast.error(invalidProgram);return;}
  const items=draft.items.map(item=>{
    const warmup=item.exerciseId===WARMUP_EXERCISE_ID;
    return {id:item.id,sourceItemId:item.sourceItemId,exerciseId:item.exerciseId,machineId:item.machineId||null,
     sets:warmup?1:Number(item.sets),reps:warmup?warmupMinutes(item.reps)+' min':item.reps,
     weight:warmup||item.weight===''?null:numeric(item.weight),notes:item.notes,description:item.description,
     ...(item.advanced?{advanced:item.advanced}:{})};
   });
  if(draft.template){
   await mutate({action:'template-save',id:draft.template.id,expectedRevision:draft.template.revision,title,description,items},'Modello salvato',true);
   setWorkoutDraft(null);
   return;
  }
  try{
   const result=await mutate({
   action:'workout',id,version,official,memberId,title,description,
   ...(schedule?{schedule}:{}),
   advancedFormat:1,baseItemCount:draft.baseItemCount,
   items,
   ...(variant?{variantOfWorkoutId:variant.sourceId,useDefaultVariantTitle:title===variant.defaultTitle}:{}),
  },variant?'Variante salvata':'Scheda salvata',Boolean(variant||importedPrivateExercises),workoutWrite);
   flushSync(()=>setWorkoutDraft(null));
   await navigate({view:'workout',detailId:result.id||'',memberId,
    ...(variant||importedPrivateExercises?{mode:official?'admin':'user'}:{})});
  }catch(error){
   if(!(error instanceof ChangedWorkoutSchedule))throw error;
   setEditorScheduleConflict(error.currentSchedule);
  }
 }
 function editTemplate(template?:WorkoutTemplate,duplicate=false){
  startWorkoutDraft({official:true,memberId:'',title:template?(duplicate?'Copia di '+template.title:template.title).slice(0,100):'',
   description:template?.description??'',template:{id:template&&!duplicate?template.id:crypto.randomUUID(),revision:template&&!duplicate?template.revision:null},
   items:(template?.items??[]).map(item=>({
    type:item.machineId?'machine':'free',machineId:item.machineId??undefined,exerciseId:item.exerciseId,
    sets:String(item.sets),reps:item.reps,weight:item.weight==null?'':String(item.weight),
    notes:item.notes,description:item.description,advanced:item.advanced,
   })),
  });
 }
 function modelFromWorkout(workout:Workout,items:WorkoutItem[]){
  startWorkoutDraft({
   official:true,memberId:'',title:workout.title,description:workout.description,template:{id:crypto.randomUUID(),revision:null},
   items:items.map(item=>({...draftItem(item),id:undefined,sourceItemId:undefined})),
  });
 }
 function resolveEditorSchedule(draft:WorkoutDraft,remote:WorkoutSchedule,keepLocal:boolean){
  const next={...draft,scheduleAtOpen:remote,scheduleDays:keepLocal?draft.scheduleDays:undefined};
  setEditorScheduleConflict(undefined);
  setWorkoutDraft(next);
  run(()=>saveWorkoutDraft(next));
 }
 function openSchedule(workout:Workout){
  scheduleWrite.current=null;
  setScheduleDraft({workout,baseline:workout.schedule??emptySchedule});
 }
 async function saveSchedule(draft:ScheduleDraft,days:WorkoutWeekday[],baseline=draft.baseline){
  if(sameWorkoutDays(days,baseline.days)){
   if(draft.conflict)acceptServerSchedule(draft);
   return;
  }
  try{
   await mutate({
    action:'workout-schedule',workoutId:draft.workout.id,days,expectedRevision:baseline.revision,
   },'Giorni di allenamento salvati',Boolean(draft.workout.official),scheduleWrite);
  }catch(error){
   if(error instanceof ChangedWorkoutSchedule){
    setScheduleDraft({...draft,conflict:{local:days,server:error.currentSchedule}});
    return false as const;
   }
   throw error;
  }
 }
 function acceptServerSchedule(draft:ScheduleDraft){
  const current=draft.conflict?.server;
  if(current)setData(previous=>previous&&({
   ...previous,workouts:previous.workouts.map(workout=>workout.id===draft.workout.id&&
    (workout.schedule?.revision??0)<=(current.revision??0)?{...workout,schedule:current}:workout),
  }));
  setScheduleDraft(undefined);
 }
 function openWorkout(w:Workout){void navigate({view:'workout',detailId:w.id,memberId:w.member_id});}
 const occurrenceWrite=useRef<DraftWrite|null>(null);
 async function saveWorkoutCalendarOccurrence(change:CalendarChange){
  try{
   return await mutate(change,'Calendario aggiornato',false,occurrenceWrite);
  }catch(error){
   if(error instanceof ChangedCalendarOccurrence){
    occurrenceWrite.current=null;
    await load(selectedId.current).catch(()=>{});
   }
   throw error;
  }
 }
 function launchWorkout(workout:Workout,origin?:'today'|'calendar',occurrence?:string,sessionId?:string){
  setTrainingCommand(undefined);
  setHistorySession(sessionId?{workoutId:workout.id,id:sessionId}:undefined);
  setTrainingOccurrence(occurrence??todaysCandidates.find(candidate=>candidate.workout.id===workout.id)?.sourceDate);
  void navigate({view:'training',detailId:workout.id},false,origin);
 }
 function scheduleBadges(workout:Workout){
  return <WorkoutScheduleBadges schedule={workout.schedule}
   isToday={!adminMode&&isSelf&&!workout.archived&&todayIds.has(workout.id)}
   pending={pendingSchedules?.includes(workout.id)}
   conflicted={localState?.conflictedScheduleWorkoutIds.includes(workout.id)}/>;
 }
 function openExercise(eid:string){setHistoryKind('all');void navigate({view:recordList?'record':'exercise',detailId:eid});}
 function confirmEntryDeletion(entry:Entry) {
  const isTime=entry.kind==='timed_set';
  setConfirm({
   title:isTime?'Eliminare questo tempo?':'Eliminare questa registrazione?',
   description:isTime?'Il tempo verrà rimosso dallo storico.':'Il record e il grafico verranno ricalcolati. Questa operazione non può essere annullata.',
   requiresConnection:true,
   run:async()=>{await mutate({action:'delete-entry',id:entry.id},isTime?'Tempo eliminato':'Registrazione eliminata');},
  });
 }
 async function saveExerciseNotes(item:WorkoutItem,owner:string,weight:number|null,note:string,revision:string|null){
  const body={action:'annotation',itemId:item.id,exerciseId:item.exercise_id,workoutId:item.workout_id,weight,note:note.trim(),annotationRevision:revision};
  const operationId=crypto.randomUUID();
  const canQueue=offline.copyEnabled&&localState?.ownerId===owner;
  async function enqueue(){
   const queued=await offline.enqueue(owner,body,operationId);
   const saved=queued.state.data.annotations.find(a=>a.item_id===(queued.state.itemAliases[item.id]?.itemId??item.id));
   if(!saved)throw new Error('La riga degli appunti non è più disponibile.');
   if(offline.online&&!networkFailed)void sync(owner).then(result=>{
    if(result&&!offlineShell)void load(selectedId.current).catch(()=>{});
   });
   return saved;
  }
  if(canQueue&&(offlineMode||networkFailed||localState.pending))return enqueue();
  if(!offline.online||networkFailed)throw new Error('Appunti in questa finestra. Torna online per salvarli.');
  let response:Response,result:{ok?:boolean;id?:string;annotation?:Annotation;currentAnnotation?:Annotation|null;error?:string;code?:string;memberId?:string};
  try{
   response=await fetchPrivate('/api/gym',{method:'POST',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json'},
    body:JSON.stringify({...body,operationId,expectedMemberId:owner})});
   if(response.status>=500||response.status===429){
    if(canQueue)return enqueue();
    throw new TemporaryAnnotationFailure();
   }
   result=await response.json()??{};
  }catch(reason){
   if(reason instanceof TypeError||reason instanceof SyntaxError||reason instanceof DOMException&&reason.name==='TimeoutError'){
    if(canQueue)return enqueue();
    throw new TemporaryAnnotationFailure();
   }
   throw reason;
  }
  const saved=result.annotation;
  if(!response.ok){
   if(response.status===409){
    if(result.currentAnnotation===null||result.currentAnnotation?.member_id===owner&&result.currentAnnotation.item_id===item.id){
     const remote=result.currentAnnotation;
     setData(current=>current?.member?.id===owner&&current.selectedMember?.id===owner?{
      ...current,annotations:[...current.annotations.filter(annotation=>annotation.item_id!==item.id),...(remote?[remote]:[])],
     }:current);
     void load(selectedId.current).catch(()=>{});
     throw new AnnotationConflict(result.error??'Gli appunti sono cambiati.',remote);
    }
    void load(selectedId.current).catch(()=>{});
   }
   throw new Error(result.error||'Impossibile salvare gli appunti. Riprova.');
  }
  if(result.ok!==true||!matchesAnnotationReceipt(owner,body,result.id,saved)){
   if(canQueue)return enqueue();
   throw new Error('Conferma del server incompleta. Gli appunti restano in questa finestra.');
  }
  setData(current=>current?.member?.id===owner&&current.selectedMember?.id===owner?{
   ...current,annotations:[...current.annotations.filter(annotation=>annotation.item_id!==item.id),saved],
  }:current);
  // Refresh the optional offline snapshot using the authenticated read path.
  void load(selectedId.current).catch(()=>{});
  return saved;
 }
 function deleteExercise(e:Exercise){setConfirm({title:'Ritirare '+e.name+' dal catalogo?',description:'L’esercizio resta nelle schede che lo contengono, nei record e nello storico. Non sarà più selezionabile per nuovi inserimenti.',run:async()=>{await mutate({action:'delete-exercise',id:e.id},'Esercizio ritirato dal catalogo');if(exerciseView)setView('catalog');}});}
 function newLog(exerciseId:string,item?:WorkoutItem,personalDraft?:CardLogDraft){
  const warmup=exerciseId===WARMUP_EXERCISE_ID;
  const replacement=exerciseId!==item?.exercise_id&&item&&data
   ?resolveWorkoutMachine(item,data.machines,data.exercises).alternative:undefined;
  const annotation=!replacement?data?.annotations.find(row=>row.item_id===item?.id):undefined;
  const machine=replacement?replacement.machine:data?.machines.find(row=>row.id===item?.machine_id);
  const machineWeight=machine?mergeMachineSettings(machine.settings,data?.machineSettings.find(row=>row.machine_id===machine.id)?.fields)
   .find(field=>field.id==='weight'||/^peso/i.test(field.label))?.value:undefined;
  const load=machineWeight?.trim()?numeric(machineWeight):NaN;
  const previousWeight=replacement
   ?data?.entries.find(row=>row.exercise_id===exerciseId&&(!row.kind||row.kind==='weight'))?.weight
   :item?.target_weight;
  const weight=annotation?.weight??(load>=0&&load<=2000?load:previousWeight);
  logWrite.current=null;
  setLogDraft({kind:warmup||exMap.get(exerciseId)?.muscle==='Cardio'?'cardio':'weight',duration:warmup&&item?warmupMinutes(item.reps):'',distance:'',speed:'',exerciseId,
   workoutId:item?.workout_id||'',itemId:item?.id,weight:personalDraft?.weight??(weight==null?'':String(weight)),
   reps:item?.reps.match(/\d+/)?.[0]||'',sets:item?String(item.sets):'1',note:personalDraft?.note??annotation?.note??'',date:today(),
   annotationRevision:personalDraft?.revision,onLogged:personalDraft?.onLogged});
 }
 async function saveLog(draft:LogDraft){
  const {onLogged,...fields}=draft;
  const warmup=fields.exerciseId===WARMUP_EXERCISE_ID;
  const kind=warmup?'cardio':fields.kind;
  const isWeight=kind==='weight',isCardio=kind==='cardio';
  const weight=isWeight?numeric(fields.weight):0;
  await mutate({action:'entry',...fields,kind,workoutId:fields.workoutId||null,weight,
   reps:isWeight?Number(fields.reps):1,sets:isCardio?1:Number(fields.sets),
   duration:isWeight?null:numeric(fields.duration)*(isCardio?60:1),
   distance:isCardio&&!warmup&&fields.distance?numeric(fields.distance):null,speed:isCardio&&!warmup&&fields.speed?numeric(fields.speed):null},
   'Progressione registrata',false,logWrite);
  if(isWeight)onLogged?.(String(weight),fields.note.trim());
  setLogDraft(null);
 }
 function archiveWorkout(w:Workout){setConfirm({title:w.archived?'Ripristinare questa scheda?':'Archiviare questa scheda?',description:w.archived?'La scheda tornerà tra quelle attive.':'La scheda uscirà dall’elenco attivo. Lo storico dei carichi resterà disponibile.',run:async()=>{await mutate({action:'archive',id:w.id,archived:!w.archived},w.archived?'Scheda ripristinata':'Scheda archiviata');setView(adminMode?'official':'workouts');}});}
 function cards(list:Workout[],officialList=false){return <div className="workout-grid">{list.map((w,index)=>{const items=data?.items.filter(i=>i.workout_id===w.id)??[],groups=[...new Set(items.map(i=>exMap.get(i.exercise_id)?.muscle).filter(Boolean))];return <button key={w.id} id={'workout-card-'+w.id} className={'workout-card '+(w.official?'official-card':'personal-card')+(w.archived?' archived-card':'')} onClick={()=>openWorkout(w)}><div className="card-top"><span className={'tag '+(w.official?'tag-red':'')}>{w.official?<ShieldCheck size={13}/>:<Pencil size={13}/>} {w.archived?'ARCHIVIATA':w.official?'UFFICIALE':'PERSONALE'}</span><span className="card-number">{String(index+1).padStart(2,'0')}</span></div><h3>{w.title}</h3>{w.variant_of_workout_id&&<small className="workout-variant-badge">Variante di scheda ufficiale</small>}{scheduleBadges(w)}<p>{officialList?w.member_name:groups.length?groups.join(' · '):'Allenamento personalizzato'}</p><div className="card-bottom"><span><Dumbbell size={15}/>{officialList?'Assegnata dal trainer':items.length+' esercizi'}</span><span className="card-open"><ChevronRight size={19}/></span></div></button>;})}</div>;}
 function recent(){const recent=data?.entries.slice(0,4)??[];return <section className="panel"><div className="panel-title"><h2>Ultime progressioni</h2><Activity size={19}/></div>{recent.length?recent.map(e=><button className="recent-row" key={e.id} onClick={()=>openExercise(e.exercise_id)}><span className="mini-icon"><Dumbbell size={18}/></span><div><strong>{exMap.get(e.exercise_id)?.name||'Esercizio'}</strong><span>{date(e.performed_at)} · {e.kind==='timed_set'?'Tempo · serie '+e.series_number:e.kind==='cardio'?(e.exercise_id===WARMUP_EXERCISE_ID?'Riscaldamento':'Cardio'):e.kind==='stretch'?'Allungamento · '+e.sets+' serie':e.kind==='contraction'?'Contrazione · '+e.sets+' serie':e.sets+' × '+e.reps+' rip.'}</span></div><b>{entryLabel(e)}</b></button>):<div className="inline-empty"><TrendingUp size={30}/><strong>Ogni progresso conta.</strong><p>Registra un carico da una scheda o dalla pagina dell’esercizio.</p><button className="btn btn-quiet" onClick={()=>setView('exercises')}>Apri esercizi</button></div>}</section>;}

 // Browser tools share the same authenticated API and visible navigation.
 useEffect(()=>{
  if(!data?.member)return;const context=(document as Document&{modelContext?:{registerTool:(tool:unknown,options:{signal:AbortSignal})=>Promise<void>|void}}).modelContext;if(!context?.registerTool)return;
  const lifecycle=new AbortController();
  const registrations=[{name:'list_my_workouts',title:'Leggi le mie schede',description:'Restituisce le schede dell’iscritto attualmente visualizzato. Non modifica dati.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,untrustedContentHint:true},execute:async(input:unknown)=>{if(!input||typeof input!=='object'||Object.keys(input).length)throw new Error('Nessun parametro previsto.');return data.workouts.map(w=>({id:w.id,title:w.title,official:!!w.official,archived:!!w.archived}));}},
  {name:'open_workout',title:'Apri una scheda',description:'Apre una scheda già disponibile nell’interfaccia. Non registra un allenamento.',inputSchema:{type:'object',properties:{workoutId:{type:'string'}},required:['workoutId'],additionalProperties:false},annotations:{readOnlyHint:true,untrustedContentHint:false},execute:async(input:unknown)=>{if(!input||typeof input!=='object'||!('workoutId'in input)||typeof input.workoutId!=='string'||Object.keys(input).length!==1)throw new Error('workoutId non valido.');const w=data.workouts.find(w=>w.id===input.workoutId);if(!w)throw new Error('Scheda non disponibile.');if(!await navigate({view:'workout',detailId:w.id,memberId:w.member_id}))return {opened:false};await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));return {opened:true,id:w.id};}}];
  for(const tool of registrations)try{void Promise.resolve(context.registerTool(tool,{signal:lifecycle.signal})).catch(()=>{});}catch{}
  return()=>lifecycle.abort();
 },[data,navigate]);

 if(offline.accessBlocked)return <main className="entry-page"><Brand/><section className="loading-card">
  <LockKeyhole size={28} aria-hidden="true"/>
  <h1>Accesso alla WebApp bloccato</h1>
  <p>Per riattivare l’accesso, rivolgiti al desk della palestra.</p>
  <button type="button" className="btn btn-primary" disabled={!offline.online}
   onClick={()=>window.location.replace('/?online=1')}>Verifica accesso</button>
  {offline.online&&<a className="btn btn-quiet" href="/api/auth/logout">Cambia account</a>}
 </section></main>;
 if(offlineShell&&!localData)return <div className="entry-page"><Brand/><div className="loading-card">
  <h1>{offline.ready?'Schede offline non disponibili':'Caricamento delle schede salvate'}</h1>
  {offline.ready&&<><p>{offline.error||'Accedi online. Per aprire le schede offline, attiva la copia nelle impostazioni di un dispositivo personale.'}</p>
  {offline.online&&<button className="btn btn-primary" onClick={()=>window.location.assign(window.location.origin)}>Vai all’accesso</button>}</>}
 </div></div>;
 if(!signedIn||activationToken)return <GymLogin googleClientId={googleClientId} activationToken={activationToken} onDismiss={dismissActivation} chatgptEnabled={chatgptEnabled}/>;
 if(!data)return <div className="entry-page"><Brand/><div className="loading-card">{loading?<><LoaderCircle className="spin" size={28}/><h2>Caricamento della tua area</h2><Skeleton className="h-4 w-64"/><Skeleton className="h-4 w-48"/></>:<><LockKeyhole size={30}/><h2>Accesso all’area allenamento</h2><p role="alert">{error}</p><button className="btn btn-primary" onClick={()=>run(()=>load())}>Riprova</button>{networkFailed&&localState&&<button className="btn btn-outline" onClick={()=>setOpenSaved(true)}>Apri le schede salvate</button>}<a className="btn btn-quiet" href="/api/auth/logout" target="_top">Cambia account</a></>}</div><Toaster theme="dark"/></div>;
 if(!data.initialized)return <div className="entry-page"><div className="entry-brand"><Brand/></div><div className="entry-layout"><div className="entry-copy"><span className="eyebrow">BENVENUTO IN IRON HOUSE</span><h1>IL PRIMO PASSO.<br/><em>LA TUA PALESTRA,<br/>CONNESSA.</em></h1><p>Gestisci gli iscritti e le schede ufficiali.<br/>Lascia agli atleti lo spazio per i loro progressi.</p></div><form className="entry-form" onSubmit={e=>{e.preventDefault();run(async()=>{await mutate({action:'setup',name:setupName,examples},'La tua palestra è pronta');});}}><div className="entry-symbol"><ShieldCheck size={30}/></div><h2>Configura la palestra</h2><p>Il tuo account sarà il primo amministratore di Iron House Gym Osimo.</p><Field label="Il tuo nome"><input value={setupName} onChange={e=>setSetupName(e.target.value)} required minLength={2} maxLength={100} autoComplete="name"/></Field><Field label="Email dell’account"><input value={data.identity.email} readOnly/></Field><label className="check-field"><Checkbox checked={examples} onCheckedChange={v=>setExamples(v===true)}/><span>Inizia con due schede di esempio<small>Puoi modificarle o archiviarle in qualsiasi momento.</small></span></label><button className="btn btn-primary wide" disabled={busy}><ShieldCheck size={17}/>{busy?'Preparazione…':'Crea la mia area'}</button></form></div><Toaster theme="dark"/></div>;
 const workoutRows=syncingWorkout&&localData?localData.items:data.items;
 const workoutItems=workout?workoutRows.filter(item=>item.workout_id===workout.id).sort((a,b)=>a.position-b.position):[];
 const warmupExercise=exercise?.id===WARMUP_EXERCISE_ID;
 const warmupLog=logDraft?.exerciseId===WARMUP_EXERCISE_ID;
 const expiryDialog=member?.role==='user'&&isSelf&&expiryDismissedFor!==member.id&&
  <MembershipExpiryDialog subscriptionExpiresOn={member.subscription_expires_on}
   certificateExpiresOn={offlineMode?undefined:member.medical_certificate_expires_on} today={calendarDay}
   onDismiss={()=>setExpiryDismissedFor(member.id)} focusAfterClose={()=>pageHeading.current}/>;
 const historySessionId=historySession?.workoutId===workout?.id?historySession?.id:undefined;
 const openSession=data.trainingSessions?.find(row=>row.workoutId===workout?.id&&row.status==='in_progress');
 if(view==='training'&&workout&&member&&isSelf&&((!workout.archived&&workoutItems.length)||openSession||historySessionId)){
  const items=workoutItems.map(item=>{
   const annotation=data.annotations.find(a=>a.item_id===item.id);
   const machine=data.machines.find(m=>m.id===item.machine_id);
   const availability=resolveWorkoutMachine(item,data.machines,data.exercises);
   const personalWeight=machine?mergeMachineSettings(machine.settings,data.machineSettings.find(s=>s.machine_id===machine.id)?.fields)
    .find(f=>f.id==='weight'||/^peso/i.test(f.label))?.value:undefined;
   const load=personalWeight?.trim()?numeric(personalWeight):NaN;
   const alternative=availability.alternative;
   const alternateMachine=alternative?.machine;
   const alternateConfiguration=alternateMachine
    ?mergeMachineSettings(alternateMachine.settings,data.machineSettings.find(s=>s.machine_id===alternateMachine.id)?.fields)
    :[];
   const alternateValue=alternateConfiguration.find(f=>f.id==='weight'||/^peso/i.test(f.label))?.value;
   const alternateWeight=alternateValue?.trim()?numeric(alternateValue):NaN;
   const previousWeight=alternative?data.entries.find(row=>row.exercise_id===alternative.exerciseId&&(!row.kind||row.kind==='weight'))?.weight:undefined;
   return {
    id:item.id,exerciseId:item.exercise_id,name:exMap.get(item.exercise_id)?.name||item.machine_name||'Esercizio',
    sets:item.exercise_id===WARMUP_EXERCISE_ID?1:item.sets,reps:item.reps,weight:annotation?.weight??(Number.isFinite(load)?load:item.target_weight),
    logWeight:item.exercise_id!==WARMUP_EXERCISE_ID&&exMap.get(item.exercise_id)?.muscle!=='Cardio',
    originalName:availability.originalName,unavailable:availability.unavailable,statusLabel:availability.statusLabel,
    alternative:alternative?{exerciseId:alternative.exerciseId,name:alternative.name,machineId:alternateMachine?.id,
     startingWeight:alternateWeight>=0&&alternateWeight<=2000?alternateWeight:previousWeight??null}:undefined,
    advanced:parseWorkoutAdvanced(item.advanced_json),
   };
  });
  return <>{expiryDialog}<Suspense fallback={<main className="training-screen"><p role="status">Apertura allenamento…</p></main>}>
   <WorkoutSessionScreen key={member.id+':'+workout.id} owner={member.id} workoutId={workout.id} title={workout.title}
    items={items} workoutVersion={workout.version} occurrenceDate={trainingOccurrence}
    openSessionId={openSession?.id} historySessionId={historySessionId}
    progressionReferences={data.progressionReferences}
    onBegin={startTrainingSession} onFinish={finishTrainingSession}
    itemAliases={localState?.itemAliases} command={trainingCommand} onSave={saveTrainingLap}
    onRename={saveTrainingTimeName} onSaveSeries={saveTrainingSeries} onClose={()=>{
     setTrainingCommand(undefined);
     closeTraining();
    }}/>
  </Suspense></>;
 }
 const displayedPhoto=photoChange?.memberId===member!.id?photoChange:null;
 const photoUrl=!offlineMode&&!networkFailed&&(displayedPhoto?.hasPhoto??Boolean(member!.has_profile_photo))
  ? '/api/profile/photo?v='+String(displayedPhoto?.revision??0):undefined;
 const canManageAccount=!offlineMode&&!networkFailed;
 const canPlanWorkout=workout&&!workout.archived&&(workout.official
  ? adminMode&&canManageOfficial
  : isSelf&&!adminMode);
 const canSaveSchedule=canManageAccount||Boolean(!workout?.official&&offline.copyEnabled&&localState?.ownerId===member?.id);
 const editorExercises=workoutDraft?.importedPrivateExercises
  ? [...data.exercises,...workoutDraft.importedPrivateExercises.filter(exercise=>!exMap.has(exercise.id))]
  : data.exercises;
 const editedMember=memberDraft?.id===memberEditBaseline?.id?memberEditBaseline:undefined;
 const selectedRecipient=workoutDraft?.recipient??
  (workoutDraft?.memberId===target?.id?target:workoutDraft?.memberId===member?.id?member:undefined);
 const memberAccessChanged=!!memberDraft&&(memberDraft.role!==(editedMember?.role??'user')||
  memberDraft.status!==(editedMember?.status??'active')||Boolean(memberDraft.app_access_blocked)!==Boolean(editedMember?.app_access_blocked));
 const pageTitle=view==='settings'?'Impostazioni':view==='home'?(adminMode?'La tua palestra':'Il tuo allenamento'):view==='members'?'Iscritti':view==='communications'?'Comunicazioni':view==='notifications'?'Notifiche':view==='official'?'Schede ufficiali':view==='workouts'?'Le mie schede':view==='calendar'?'Calendario':view==='statistics'?'Statistiche':recordList?'Record attivi':view==='exercises'?'Esercizi e record':view==='machines'?'Macchinari':view==='catalog'?(adminMode?'Gestione esercizi':'Catalogo esercizi'):view==='workout'?workout?.title||'Scheda':exercise?.name||'Esercizio';
 const targetExternal=target?.id!==member?.id;
 const backLink=view==='record'?{view:'records',label:'Tutti i record'}
  :exerciseView||recordList?{view:'exercises',label:'Tutti gli esercizi'}
  :view==='workout'?{view:adminMode?'official':'workouts',label:'Tutte le schede'}:null;
 const catalogBase=data.exercises.filter(exercise=>{
  if(recordList)return weightRecordIds.has(exercise.id);
  if(exercise.archived)return view==='exercises'&&knownExerciseIds.has(exercise.id);
  return !adminMode||view!=='catalog'||!exercise.owner_id;
 });
 const catalogVisible=catalogBase.filter(exercise=>equipmentFilter==='all'||(exercise.equipment||'free')===equipmentFilter);
 return <SidebarProvider style={{'--sidebar-width':'244px'} as React.CSSProperties}><SideNav member={member!} view={view} mode={adminMode?'admin':'user'} name={member!.name} email={member!.email} photoUrl={photoUrl} onView={resetView} onMode={switchMode} isAdmin={!!isAdmin} offline={offlineMode} inviteCount={inviteCount} onLogout={()=>void logout()}/><main className="app-main"><header className="topbar"><div className="topbar-left"><SidebarTrigger className="sidebar-trigger"/><span className="topbar-label">{adminMode?'AMMINISTRAZIONE':'AREA ATLETA'}</span><span className="topbar-divider">/</span><span>Iron House Gym Osimo</span></div><div className="topbar-date"><CalendarDays size={16}/><span>{new Date(calendarDay+'T00:00:00Z').toLocaleDateString('it-IT',{timeZone:'UTC',day:'numeric',month:'long',year:'numeric'})}</span>{loading&&<LoaderCircle size={16} className="spin"/>}</div></header><div className="workspace">{!isAdmin&&(view!=='settings'||!!localState?.issues.length||(offlineShell&&offline.online))&&<OfflineStatus state={localState} disconnected={!offline.online||networkFailed} shell={offlineShell} syncing={offline.syncing} error={offline.error} copyEnabled={offline.copyEnabled} onRetrySnapshot={serverData?()=>void snapshot(serverData):undefined} onManageCopy={view!=='settings'?()=>resetView('settings'):undefined} onSync={syncNow} onResolve={resolvePending}/>}
 {networkFailed&&<div className="error-banner" role="status"><span>{localState?'Server non disponibile. Puoi usare la copia salvata sul dispositivo.':'Server non disponibile.'}</span><button onClick={()=>run(()=>load())}>Riprova online</button>{!offlineMode&&localState&&<button onClick={()=>setOpenSaved(true)}>Apri le schede salvate</button>}</div>}
 {error&&!offlineMode&&!networkFailed&&<div className="error-banner" role="alert"><span>{error}</span><button onClick={()=>run(()=>load(selectedId.current))}>Riprova</button></div>}{targetExternal&&<div className="member-banner"><Users size={18}/><span>Profilo di <strong>{target?.name}</strong></span>{canManageStaff&&<button onClick={()=>setView('exercises')}>Esercizi e record<TrendingUp size={16}/></button>}<button onClick={()=>{void navigate({view:canManageMembers?'members':'official',memberId:''});}}>{canManageMembers?'Torna agli iscritti':'Torna alle schede ufficiali'}<X size={16}/></button></div>}<div className="page-heading"><div>{backLink&&<button className="back-link" onClick={()=>setView(backLink.view)}><ChevronLeft size={15}/>{backLink.label}</button>}<span className="eyebrow">{view==='home'?'BENTORNATO, '+member!.name.split(' ')[0].toUpperCase():adminMode?'IRON HOUSE · GESTIONE':'IRON HOUSE · TRAINING'}</span><h1 ref={pageHeading} tabIndex={-1}>{pageTitle}</h1>{view==='home'&&<p>{adminMode?'Iscritti e programmi, sotto controllo.':'Un allenamento alla volta. Un progresso in più.'}</p>}{view==='exercises'&&<p>Il tuo carico migliore. Ogni passo per arrivarci.</p>}</div><div className="heading-actions">{view==='home'&&isAdmin&&!adminMode&&<button className="btn btn-outline" onClick={()=>switchMode('admin')}><ShieldCheck size={18}/>Gestione palestra</button>}{view==='machines'&&adminMode&&hasStaffCapability(member,'catalog')&&<button className="btn btn-primary" onClick={()=>setMachineDraft({name:'',muscle:'Full body',description:'',status:'available',settings:defaultMachineFields('')})}><Plus size={18}/>Nuovo macchinario</button>}{['home','workouts'].includes(view)&&!adminMode&&<button className="btn btn-primary" onClick={()=>newWorkout()}><Plus size={18}/>Nuova scheda</button>}{['home','members'].includes(view)&&adminMode&&canManageMembers&&<button className="btn btn-primary" onClick={()=>setMemberDraft({name:'',email:'',role:'user',status:'active'})}><Plus size={18}/>Aggiungi iscritto</button>}{view==='workouts'&&adminMode&&targetExternal&&canManageOfficial&&<button className="btn btn-primary" onClick={()=>newWorkout(true,target!.id)}><Plus size={18}/>Assegna scheda ufficiale</button>}{view==='official'&&<button className="btn btn-primary" onClick={()=>newWorkout(true)}><Plus size={18}/>Nuova scheda ufficiale</button>}{(view==='exercises'||view==='catalog')&&!offlineMode&&(isSelf||adminMode)&&<button className="btn btn-outline" onClick={()=>setExerciseDraft({name:'',muscle:'Full body',description:'',shared:adminMode})}><Plus size={18}/>Nuovo esercizio</button>}{exerciseView&&isSelf&&exercise&&!exercise.archived&&exercise.owner_id===member?.id&&<button className="btn btn-outline" onClick={()=>deleteExercise(exercise)}><Trash2 size={17}/>Elimina esercizio</button>}{exerciseView&&isSelf&&exercise&&!exercise.archived&&<button className="btn btn-primary" onClick={()=>newLog(exercise.id)}><Plus size={18}/>Registra progressione</button>}{view==='workout'&&workout&&<>{(workout.official?canManageOfficial:isSelf)&&<>{!offlineMode&&<button className="btn btn-outline" disabled={busy} onClick={()=>archiveWorkout(workout)}>{workout.archived?<RotateCcw size={17}/>:<Archive size={17}/>}<span>{workout.archived?'Ripristina':'Archivia'}</span></button>}{!workout.archived&&<button className="btn btn-primary" onClick={()=>editWorkout(workout)}><Pencil size={17}/>Modifica scheda</button>}</>}</>}</div></div>
 {view==='home'&&<>{!adminMode&&isSelf&&<TodayWorkouts weekday={weekday} workouts={todayWorkouts}
  onLaunch={(workout,sourceDate)=>launchWorkout(workout,'today',sourceDate)} onOpen={openWorkout}/>}
  {!adminMode&&isSelf&&<WorkoutExpiryNotice workouts={data.workouts} today={calendarDay} onOpen={openWorkout}/>}
  {!adminMode&&isSelf&&<WorkoutCalendarOverview today={calendarDay} workouts={data.workouts} calendar={data.workoutCalendar} sessions={calendarSessions}
   onOpen={()=>resetView('calendar')}/>}{adminMode?<ManagementDashboard key={member!.id+calendarDay+adminListRevision} onSelect={showDashboardList}/>:<div className="stat-grid"><><Stat label="SCHEDE ATTIVE" value={String(active.length).padStart(2,'0')} detail={`${active.filter(w=>w.official).length} ufficiali · ${active.filter(w=>!w.official).length} personali`} icon={<ChevronRight aria-hidden="true"/>} onClick={()=>resetView('workouts')}/><Stat label="GIORNI DI ALLENAMENTO" value={String(workoutDays.length).padStart(2,'0')} detail="Con almeno un allenamento registrato" icon={<ChevronRight aria-hidden="true"/>} onClick={()=>resetView('statistics')}/><Stat label="RECORD DI CARICO" value={String(weightRecordCount).padStart(2,'0')} detail="Esercizi con un carico registrato" icon={<ChevronRight aria-hidden="true"/>} onClick={()=>resetView('records')}/></></div>}{adminMode?<>{canManageMembers&&<><AdminAdoption/><div className="section-heading"><h2>Gli iscritti</h2><button className="text-button" onClick={()=>setView('members')}>Visualizza tutti<ChevronRight size={16}/></button></div><MemberTable viewerId={member!.id} members={data.members.slice(0,5)} onOpen={m=>{if(canManageOfficial)void navigate({view:'workouts',memberId:m.id});else openMemberEditor(m);}} onEdit={openMemberEditor} onAccess={setAccessMember} canManageStaff={canManageStaff} onMembership={setMembershipMember}/></>}{canManageOfficial&&<><div className="section-heading"><h2>Le ultime schede ufficiali</h2><button className="text-button" onClick={()=>setView('official')}>Tutte le schede<ChevronRight size={16}/></button></div>{data.adminWorkouts.length?cards(data.adminWorkouts.filter(w=>!w.archived).slice(0,3),true):<EmptyState title="Il prossimo programma parte da qui" description="Crea una scheda ufficiale e assegnala a un iscritto." action={<button className="btn btn-primary" onClick={()=>newWorkout(true)}><Plus size={16}/>Crea scheda ufficiale</button>}/>}</>}</>:<div className="home-columns"><section>{(otherHomeWorkouts.length>0||active.length===0)&&<div className="section-heading"><h2>Le tue schede</h2><button className="text-button" onClick={()=>setView('workouts')}>Visualizza tutte<ChevronRight size={16}/></button></div>}{otherHomeWorkouts.length?cards(otherHomeWorkouts):active.length?null:<EmptyState title="Pronto per la prima scheda?" description="Le schede del trainer appariranno qui. Puoi già creare una scheda personale." action={<button className="btn btn-primary" onClick={()=>newWorkout()}><Plus size={16}/>Crea scheda</button>}/>}<div className="training-note"><LockKeyhole size={19}/><div><strong>Il programma del trainer, i tuoi appunti.</strong><p>Nelle schede ufficiali aggiungi carichi e note personali. Le indicazioni della palestra restano sempre riconoscibili.</p></div></div></section><aside>{recent()}<section className="record-callout"><Trophy size={24}/><span className="eyebrow">LA TUA PROGRESSIONE</span><h3>Supera il tuo<br/>ultimo allenamento.</h3><p>Ritrova carichi, record e note di ogni esercizio.</p><button className="text-button" onClick={()=>setView('records')}>Esplora i tuoi record<ChevronRight size={16}/></button></section></aside></div>}</>}
 {view==='calendar'&&!adminMode&&isSelf&&<WorkoutCalendar today={calendarDay} calendar={data.workoutCalendar}
   workouts={data.workouts} offline={offlineMode||networkFailed} canSave={canManageAccount||offline.copyEnabled} onSave={saveWorkoutCalendarOccurrence}
   sessionSummaries={calendarSessions} resumeSlots={resumeSlots}
   onOpen={id=>{const selected=workMap.get(id);if(selected)openWorkout(selected);}}
   onLaunch={(id,sourceDate)=>{const selected=workMap.get(id);if(selected)launchWorkout(selected,'calendar',sourceDate);}}
   history={<WorkoutSessionHistory owner={member!.id} offline={offlineMode||networkFailed} sessions={data.trainingSessions} entries={data.entries} exerciseNames={exMap}
     onResume={session=>{
      const selected=workMap.get(session.workoutId);
      if(selected)launchWorkout(selected,'calendar',session.occurrenceDate??undefined,session.id);
      else toast.error('Riconnettiti per recuperare la scheda della sessione.');
     }}/>}/>}
 {view==='home'&&!adminMode&&isSelf&&<GymAnnouncements key={member!.id} today={calendarDay} revision={announcementRevision} offline={!canManageAccount}/>}
 {view==='communications'&&adminMode&&hasStaffCapability(member,'communications')&&<GymAnnouncements key={member!.id} today={calendarDay} revision={announcementRevision} manage offline={!canManageAccount}/>}
 {view==='settings'&&adminMode&&canManageStaff&&canManageAccount&&<StaffManagement
  onChanged={()=>{setAdminListRevision(value=>value+1);run(()=>load());}}/>}
 {expiryDialog}
 {isSelf&&!adminMode&&<MembershipExpiryNotice expiresOn={member?.subscription_expires_on} today={calendarDay}/>}
 {view==='settings'&&<MemberSettings member={member!} offline={!canManageAccount} provider={provider} googleClientId={googleClientId}
  onOpenPassword={()=>setAccessMember(member!)}
  onPhotoChange={hasPhoto=>setPhotoChange(previous=>({memberId:member!.id,hasPhoto,revision:(previous?.revision??0)+1}))}
  calendarSettings={!adminMode&&isSelf&&<WorkoutCalendarSettings key={member!.id} owner={member!.id} workouts={data.workouts} offline={!canManageAccount}/>}
  workoutImport={<WorkoutCsvImport key={member!.id} member={member!} recipientRevision={adminListRevision} exercises={data.exercises}
   machines={data.machines} offline={!canManageAccount} onDraft={startWorkoutImport}/>}
  localCopy={<><WorkoutRecoverySettings key={member!.id} owner={member!.id}/><LocalCopySettings isAdmin={member!.role==='admin'} state={localState} copyEnabled={offline.copyEnabled} pendingRecovery={offline.pendingRecovery}
   disconnected={!canManageAccount} syncing={offline.syncing} error={offline.error} onSync={syncNow}
   onRefresh={canManageAccount?async()=>{await load();}:undefined}
   onChangeCopy={async (enabled,discard)=>{
    const verified=enabled||discard?await load():data;
    if(!verified||verified.member?.id!==member!.id)throw new Error('Accedi di nuovo per gestire la copia locale.');
    await offline.changeCopy(verified,enabled,discard);
    if(!enabled)await closeWorkoutNotification().catch(()=>{});
   }}
   onExport={async()=>{
    const verified=await load();
    if(verified?.member?.id!==member!.id)throw new Error('Accedi di nuovo per scaricare le modifiche locali.');
    const queue=await offline.exportQueue(member!.id);
    const url=URL.createObjectURL(new Blob([JSON.stringify(queue,null,2)],{type:'application/json'}));
    const link=document.createElement('a');
    link.href=url;link.download='iron-house-modifiche-locali.json';link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
   }}/></>}
 />}
 {view==='statistics'&&<><TrainingStatistics days={workoutDays} total={(historySummary?.total??data.entries.length)+pendingEntries.length} today={today()} offline={offlineMode}/>
  {isSelf&&member&&<Suspense fallback={<p role="status">Caricamento obiettivi…</p>}>
   <PersonalGoals key={member.id} owner={member.id} exercises={data.exercises} offline={offlineMode}
    cached={localState?.ownerId===member.id?localData?.personalGoals??data.personalGoals:data.personalGoals}
    refresh={()=>run(()=>load(selectedId.current))}
    queueGoal={offline.copyEnabled&&localState?.ownerId===member.id?async (change,operationId)=>{
     await offline.enqueue(member.id,change,operationId);
     if(offline.online&&!networkFailed)void sync(member.id).then(result=>{
      if(result&&!offlineShell)void load(selectedId.current).catch(()=>{});
     });
    }:undefined}/>
  </Suspense>}
 </>}
 {view==='official'&&adminMode&&hasStaffCapability(member,'workouts')&&<WorkoutLibrary key={member!.id}
  owner={member!.id} revision={adminListRevision} disabled={!canManageAccount} onEdit={editTemplate}
  onAssigned={()=>{setAdminListRevision(value=>value+1);run(()=>load(selectedId.current));}}/>}
 {(view==='workouts'||view==='official')&&(()=>{
  const filters=view==='official'?[['all','Attive'],['expiring','Da rinnovare'],['archived','Archiviate']]:
   [['all','Tutte'],['official','Ufficiali'],['personal','Personali'],['archived','Archiviate']];
  const selectedFilter=view==='official'&&officialExpiry?'expiring':filters.some(([value])=>filter===value)?filter:'all';
  const matches=view==='official'?(adminOfficial.page?.items??[]):data.workouts.filter(w=>
   (selectedFilter==='archived'?!!w.archived:!w.archived)&&(selectedFilter!=='official'||!!w.official)&&
   (selectedFilter!=='personal'||!w.official)&&(w.title+' '+(w.member_name||'')).toLowerCase().includes(query.toLowerCase()));
  const list=view==='workouts'&&isSelf&&!adminMode&&selectedFilter!=='archived'
   ? [...matches].sort((a,b)=>Number(!!b.schedule?.days.includes(weekday))-Number(!!a.schedule?.days.includes(weekday)))
   : matches;
  return <Tabs value={selectedFilter} onValueChange={setFilter}>
   <div className="list-toolbar"><TabsList className="filter-tabs" aria-label="Filtra schede">
    {filters.map(([value,label])=><TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
   </TabsList><div className="search-field"><Search size={17} aria-hidden="true"/>
    <input aria-label="Cerca una scheda" placeholder="Cerca una scheda…" maxLength={300} value={query} onChange={e=>setQuery(e.target.value)}/>
   </div></div>
   {filters.map(([value])=><TabsContent key={value} value={value} className="workout-results">
    {value===selectedFilter&&<>
     {selectedFilter==='expiring'&&<Field label="Scadenza schede">
      <Pick value={filter} onChange={setFilter} options={[
       {value:'expiring',label:'Scadute o in scadenza'},{value:'expired',label:'Scadute'},{value:'soon',label:'In scadenza entro 7 giorni'},
      ]}/>
     </Field>}
     {list.length?<><h2 className="sr-only">Elenco delle schede</h2>{cards(list,view==='official')}</>:(view!=='official'||adminOfficial.page)&&<EmptyState title="Nessuna scheda in questo elenco"
      description={query?'Prova un’altra ricerca.':selectedFilter==='archived'?'Le schede archiviate compariranno qui.':
       selectedFilter==='expiring'?'Le schede da rinnovare compariranno qui.':'Crea una nuova scheda per iniziare.'}/>}
     {view==='official'&&<AdminListProgress pending={adminOfficial.pending} failed={adminOfficial.failed}
      hasMore={!!adminOfficial.page?.next} onLoadMore={adminOfficial.loadMore} onRetry={adminOfficial.retry}/>}
    </>}
   </TabsContent>)}
  </Tabs>;
 })()}
 {view==='machines'&&adminMode&&hasStaffCapability(member,'catalog')&&<>
  <div className="list-toolbar">
   <Field label="Disponibilità"><Pick value={filter} onChange={setFilter} options={[
    {value:'all',label:'Tutti gli stati'},{value:'unavailable',label:'Macchinari fermi'},
    ...Object.entries(machineStatusLabels).map(([value,label])=>({value,label})),
   ]}/></Field>
   <div className="search-field"><Search size={17}/><input aria-label="Cerca un macchinario" placeholder="Cerca un macchinario…" value={query} onChange={event=>setQuery(event.target.value)}/></div>
  </div>
  <div className="exercise-grid">{data.machines.filter(machine=>{
   const stopped=machine.status==='maintenance'||machine.status==='out_of_service';
   return (filter==='all'||filter===machine.status||filter==='unavailable'&&stopped)&&
    (machine.name+' '+machine.muscle).toLowerCase().includes(query.toLowerCase());
  }).map(machine=>
   <section className="panel" key={machine.id}>
    <span className="exercise-group">{machine.muscle}</span><h3>{machine.name}</h3>
    <p>{machineStatusLabels[machine.status]}</p>
    {machine.maintenance_expected_on&&<p className="muted">Ripristino previsto {date(machine.maintenance_expected_on)}</p>}
    <p className="muted">{machine.description}</p>
    <p className="machine-field-summary">{machine.settings.length?machine.settings.map(field=>field.label).join(' · '):'Nessun parametro di base'}</p>
    <div className="dialog-actions">
     {machine.status!=='retired'&&<button className="btn btn-quiet" onClick={()=>setMachineDraft(machine)}><Pencil size={16}/>Modifica</button>}
     <button className="btn btn-outline" onClick={()=>setMachineAvailability(machine)}>Gestisci disponibilità</button>
    </div>
   </section>
  )}</div>
  {!data.machines.length&&<EmptyState title="Nessun macchinario inserito" description="Aggiungi i macchinari della palestra e gestisci il loro stato."/>}
 </>}
 {view==='notifications'&&adminMode&&canManageMembers&&<InviteRequests key={inviteRequestsRevision} onAdd={manageInviteRequest} onCountChange={setInviteCount}/>}
 {view==='members'&&canManageMembers&&<>
  <div className="list-toolbar">
   <span className="result-count" role="status">{adminRoster.page?.total!=null&&`${adminRoster.page.total} ${adminRoster.page.total===1?'iscritto':'iscritti'}`}</span>
   <div className="search-field"><Search size={17} aria-hidden="true"/>
    <input aria-label="Cerca un iscritto" placeholder="Nome, email, badge o abbonamento…" maxLength={300}
     value={query} onChange={e=>setQuery(e.target.value)}/>
   </div>
  </div>
  <RosterFilters value={memberFilters} onChange={setMemberFilters}/>
  {adminRoster.page&&<MemberTable detailed viewerId={member!.id} members={adminRoster.page.items}
   onOpen={m=>{if(canManageOfficial)void navigate({view:'workouts',memberId:m.id});else openMemberEditor(m);}} onEdit={openMemberEditor} onAccess={setAccessMember} canManageStaff={canManageStaff} onMembership={setMembershipMember}/>}
  <AdminListProgress pending={adminRoster.pending} failed={adminRoster.failed} hasMore={!!adminRoster.page?.next}
   onLoadMore={adminRoster.loadMore} onRetry={adminRoster.retry}/>
  {canManageStaff&&adminMode&&<BulkExpiryBlock disabled={busy||!canManageAccount} provider={provider} onConfirm={async(currentPassword,expectedCount)=>{
   const result=await mutate({action:'block-expired-members',currentPassword,expectedCount},'Operazione completata',true);
   if(!('count' in result)||typeof result.count!=='number')throw new Error('Conteggio non disponibile. Controlla l’elenco aggiornato.');
   return result.count;
  }}/>}
  <div className="training-note"><ShieldCheck size={20}/><div><strong>Un account, più modi per accedere.</strong><p>{chatgptEnabled?(googleClientId?'L’iscritto accede con Google o ChatGPT usando l’email indicata.':'L’iscritto accede con ChatGPT usando l’email indicata. Il sito deve essere condiviso con lui per permettergli di raggiungere l’app.'):'L’iscritto può accedere con Google oppure con nome utente o email e password. Usa “Invito e accesso” per preparare l’email, copiare il link e controllare lo stato dell’attivazione.'}</p></div></div>
 </>}
 {view==='workout'&&workout&&<><div className="workout-actions">{!adminMode&&isSelf&&(!workout.archived&&workoutItems.length>0||!!openSession)&&
 <WorkoutLaunchButton key={workout.id} buttonRef={workoutLaunchRef} owner={member!.id} workoutId={workout.id} openSession={!!openSession}
  onOpen={()=>launchWorkout(workout,undefined,undefined,workout.archived?openSession?.id:undefined)}/>}
 {canPlanWorkout&&<button type="button" className="btn btn-outline" id="workout-schedule-trigger"
  disabled={!canSaveSchedule||busy} title={canSaveSchedule?undefined:'Connettiti per salvare i giorni.'}
  onClick={()=>openSchedule(workout)}><CalendarDays size={16} aria-hidden="true"/>Pianifica allenamento</button>}
 {isSelf&&!workout.archived&&workoutItems.length>0&&canManageAccount&&<WorkoutShareDialog key={'share-'+workout.id} workoutId={workout.id} title={workout.title}/>}
 {adminMode&&workout.official===1&&hasStaffCapability(member,'workouts')&&workoutItems.length>0&&canManageAccount&&
  <button type="button" className="btn btn-outline" onClick={()=>modelFromWorkout(workout,workoutItems)}>Salva come modello</button>}
 {isSelf&&workoutItems.some(item=>item.advanced_json)&&<WorkoutProgramExport workout={workout} items={workoutItems} exercises={exMap}/>}
 {isSelf&&!adminMode&&!!workout.official&&!workout.archived&&workoutItems.length>0&&canManageAccount&&
  <button type="button" className="btn btn-outline workout-variant-launch" disabled={variantLoading} aria-busy={variantLoading}
   onClick={event=>void startWorkoutVariant(workout,workoutItems,event.currentTarget)}>Crea variante</button>}
 </div>
 {!completeWorkoutItems(workout,workoutItems)&&<p className="error-banner" role="alert">{incompleteWorkoutMessage}</p>}
 <WorkoutExpiration key={workout.id} workout={workout} today={calendarDay}
  editable={adminMode&&canManageAccount&&hasStaffCapability(member,'workouts')}
  onSave={(expiresOn,expectedExpiry)=>mutate({action:'workout-expiry',id:workout.id,expiresOn,expectedExpiry},'Scadenza aggiornata',true)}/>
 <div className="workout-summary"><span className={'tag '+(workout.official?'tag-red':'')}><ShieldCheck size={14}/>{workout.official?'SCHEDA UFFICIALE':'SCHEDA PERSONALE'}</span>{workout.variant_of_workout_id&&<span className="tag">Variante di scheda ufficiale</span>}<span>{workoutItems.length} esercizi</span><span>Aggiornata il {date(workout.updated_at)}</span>{workout.archived===1&&<span>Archiviata</span>}</div>{scheduleBadges(workout)}{workout.description&&<p className="workout-description">{workout.description}</p>}<div className="exercise-item-list">{workoutItems.map((item,index)=>{
  const availability=resolveWorkoutMachine(item,data.machines,data.exercises);
  const allowSettings=!availability.unavailable||!!availability.alternative;
  const settings=allowSettings&&availability.machine?settingsPanel(availability.machine,isSelf&&!workout.archived):undefined;
  const performedId=isSelf?availability.exerciseId:item.exercise_id;
  return <ExerciseItem key={item.id+":"+item.exercise_id} item={item} index={index} exercise={exMap.get(item.exercise_id)}
   availability={availability} settings={settings} annotation={data.annotations.find(row=>row.item_id===item.id)}
   showPersonal={isSelf} editable={isSelf&&!workout.archived} canSaveNotes={canManageAccount||Boolean(offline.copyEnabled&&localState?.ownerId===member?.id)}
   notesPending={localState?.pendingAnnotationItems.includes(item.id)??false} busy={busy} logging={!!logDraft}
   onOpen={()=>openExercise(performedId)}
   onLog={draft=>newLog(performedId,item,availability.alternative?undefined:draft)}
   onSave={(weight,note,revision)=>saveExerciseNotes(item,member!.id,weight,note,revision)}/>;
 })}</div>
 <WorkoutTimeHistory entries={displayedHistory} exercises={exMap}
  onDelete={isSelf&&workout.member_id===member?.id?confirmEntryDeletion:undefined} deletionOffline={deletionOffline}/>{historyProgress}
 </>}
 {(view==='exercises'||recordList||view==='catalog')&&<><div className="exercise-toolbar"><div className="search-field"><Search size={17}/><input aria-label="Cerca un esercizio" placeholder="Cerca un esercizio…" value={query} onChange={e=>setQuery(e.target.value)}/></div><Field label="Gruppo muscolare o categoria"><MuscleFilter value={muscle} onChange={setMuscle} exercises={catalogVisible}/></Field><Field label="Tipo"><Pick value={equipmentFilter} onChange={setEquipmentFilter} options={[{value:'all',label:'Tutti ('+catalogBase.length+')'},{value:'free',label:'Senza macchina ('+catalogBase.filter(e=>e.equipment!=='machine').length+')'},{value:'machine',label:'Macchinari ('+catalogBase.filter(e=>e.equipment==='machine').length+')'}]}/></Field><Field label="Ordina per"><Pick value={exerciseOrder} onChange={v=>setExerciseOrder(v as ExerciseOrder)} options={EXERCISE_ORDERS.map(o=>({...o}))}/></Field></div>{(()=>{const list=exerciseList(catalogVisible,historySummary?pendingEntries:data.entries,data.items,data.workouts,query,muscle,exerciseOrder,historySummary?.exercises);return <><div className="exercise-result-summary"><span>{list.length} {list.length===1?'esercizio':'esercizi'}</span><span>{EXERCISE_ORDERS.find(o=>o.value===exerciseOrder)?.label}</span></div>{list.length>0&&<h2 className="sr-only">Elenco degli esercizi</h2>}<div className="exercise-grid">{list.map(({exercise:e,record:best,workoutCount,recent})=><div key={e.id}><button className="exercise-card" onClick={()=>openExercise(e.id)}><span className="exercise-group">{e.muscle}{e.archived?' · Archiviato':''}</span><span className="equipment-label">{e.equipment==='machine'?'Macchinario':'Senza macchina'}</span><h3>{e.name}</h3>{view==='catalog'?<div className="catalog-description"><span>{e.owner_id?'Esercizio personale':'Catalogo palestra'}</span>{e.description&&<p>{e.description}</p>}</div>:e.muscle==='Cardio'&&!recordList?<div className="catalog-description">{e.id===WARMUP_EXERCISE_ID?'Durata in minuti':'Durata e distanza'}</div>:<div className="exercise-record"><Trophy size={17}/><strong>{kg(best)}<small> kg</small></strong><span>Record peso</span></div>}{view==='exercises'&&<TimedRecords compact durationOnly={e.id===WARMUP_EXERCISE_ID} entries={data.entries.filter(entry=>entry.exercise_id===e.id)} summary={historySummary?.exercises.find(row=>row.id===e.id)}/ >}{view==='exercises'&&exerciseOrder==='recent'&&recent&&<p className="exercise-last-date">Ultimo allenamento: {date(recent)}</p>}<div className="exercise-card-bottom"><span>{workoutCount} {workoutCount===1?'scheda attiva':'schede attive'}</span><ChevronRight size={17}/></div></button>{!e.archived&&((isSelf&&e.owner_id===member?.id)||(adminMode&&isAdmin&&!e.owner_id))&&<div className="catalog-admin-actions">{e.equipment==='machine'?<button className="btn btn-quiet" onClick={()=>{const m=data.machines.find(m=>m.exercise_id===e.id);if(m)setMachineDraft(m);else setView('machines');}}><Pencil size={16}/>Gestisci macchinario</button>:<>{adminMode&&isAdmin&&!e.owner_id&&<button className="btn btn-quiet" onClick={()=>setExerciseDraft({id:e.id,name:e.name,muscle:e.muscle,description:e.description,shared:true})}><Pencil size={16}/>Modifica</button>}<button className="icon-button" aria-label={'Elimina '+e.name} onClick={()=>deleteExercise(e)}><Trash2 size={16}/></button></>}</div>}</div>)}</div>{!list.length&&(recordList&&weightRecordCount===0?<EmptyState title="Nessun record di carico" description="Registra un carico da un esercizio per vederlo qui."/>:<EmptyState title="Nessun esercizio trovato" description="Prova un nome diverso o un altro gruppo muscolare o categoria."/>)}</>;})()}</>}
 {exerciseView&&exercise&&<><p className="exercise-subtitle">{exercise.archived?'Rimosso dal catalogo · ':''}{exercise.muscle}{exercise.description?' · '+exercise.description:''}</p>{isSelf&&!warmupExercise&&(exercise.muscle!=='Cardio'||record!==null)&&<><div className="exercise-detail-grid"><div className="pr-panel"><span className="pr-icon"><Trophy size={25}/></span><span className="eyebrow">{offlineMode?'RECORD NELLA COPIA OFFLINE':'PERSONAL RECORD'}</span><div className="pr-value">{kg(record?.weight)}<small>kg</small></div><p>{record?`${record.reps} ripetizioni · ${date(record.performed_at)}`:exercise.archived?'Nessun carico registrato.':'Registra il tuo primo carico.'}</p><span className="pr-definition">Carico massimo effettivamente registrato</span></div><section className="panel progression-panel"><div className="panel-title"><h2>Progressione del carico</h2><span>kg / giorno</span></div><ProgressChart entries={[...(pagedHistory.page?.weightDays??[]),...weightEntries]}/></section></div></>}{exercise.equipment==='machine'&&data.machines.filter(m=>m.exercise_id===exercise.id).map(m=>settingsPanel(m,isSelf&&!exercise.archived))}<TimedRecords durationOnly={warmupExercise} entries={exerciseEntries} summary={historyRecords}/ >{(exercise.muscle==='Cardio'||cardioSample.length>0)&&<Suspense fallback={<p role="status">Caricamento del grafico cardio…</p>}><CardioProgressChart key={exercise.id} durationOnly={warmupExercise} entries={cardioSample} limited={!!cardioEntries&&cardioSample.length>=100}/ ></Suspense>}{isSelf&&member&&!warmupExercise&&(exercise.muscle!=='Cardio'||record!==null)&&
  <Suspense fallback={<p role="status">Caricamento progressione…</p>}>
   <LoadProgression key={member.id+':'+exercise.id} owner={member.id} exerciseId={exercise.id}
    offline={offlineMode} localEntries={exerciseEntries} historySource={serverData??undefined}
    referenceKg={Object.hasOwn(data.progressionReferences??{},exercise.id)?data.progressionReferences?.[exercise.id]:undefined}
    refresh={()=>run(()=>load(selectedId.current))}/>
  </Suspense>}<div className="section-heading"><h2>In quali schede lo trovi</h2></div><div className="used-workouts">{data.items.filter(i=>i.exercise_id===exercise.id&&active.some(w=>w.id===i.workout_id)).map(i=>{const w=workMap.get(i.workout_id)!,a=data.annotations.find(a=>a.item_id===i.id);return <button className="used-row" key={i.id} onClick={()=>openWorkout(w)}><ClipboardList size={19}/><div><strong>{w.title}</strong><span>{w.official?'Ufficiale':'Personale'} · {warmupExercise?i.reps:`${i.sets} × ${i.reps}`}</span></div>{!warmupExercise&&<div className="used-weight"><b>{kg(a?.weight??i.target_weight)} kg</b><span>{a?.weight!=null?'Il tuo carico':'Carico della scheda'}</span></div>}<ChevronRight size={18}/></button>;})}{!data.items.some(i=>i.exercise_id===exercise.id&&active.some(w=>w.id===i.workout_id))&&<p className="muted padded">Questo esercizio non è inserito in una scheda attiva.</p>}</div><div className="section-heading history-heading"><h2>Storico delle progressioni</h2>{!warmupExercise&&<Field label="Tipo di registrazione"><Pick value={historyKind} onChange={setHistoryKind} options={REGISTRATION_TYPES.map(o=>({...o}))}/></Field>}</div><p className="result-count">{displayedHistory.length} di {(pagedHistory.page?.total??localMatches.length)+unsyncedMatches.length} registrazioni</p><EntryHistory entries={displayedHistory} cardioOnly={historyKind==='cardio'} durationOnly={warmupExercise} workouts={workMap} recordId={record?.id} pendingEntries={pendingEntries}
  onEdit={isSelf?(entry,trigger)=>setEntryEdit({entry,trigger}):undefined}
  onDelete={isSelf?confirmEntryDeletion:undefined} deletionOffline={deletionOffline}/ >{historyProgress}</>}
 <footer className="app-footer"><span>IRON HOUSE GYM OSIMO</span><span>Ogni allenamento lascia un segno.</span></footer></div></main>
 <WorkoutScheduleDialog open={!!scheduleDraft} title={scheduleDraft?.workout.title??''}
  value={scheduleDraft?.baseline.days??emptySchedule.days}
  onOpenChange={open=>{if(!open)setScheduleDraft(undefined);}}
  onSave={days=>scheduleDraft?saveSchedule(scheduleDraft,days):undefined}
  conflict={scheduleDraft?.conflict&&{local:scheduleDraft.conflict.local,server:scheduleDraft.conflict.server.days}}
  onKeepLocal={days=>scheduleDraft?.conflict?saveSchedule(scheduleDraft,days,scheduleDraft.conflict.server):undefined}
  onUseServer={()=>{if(scheduleDraft)acceptServerSchedule(scheduleDraft);}}
  focusAfterClose={()=>document.getElementById('workout-schedule-trigger')}/>
 <Dialog open={!!workoutDraft} onOpenChange={open=>{if(!open)closeWorkoutDraft();}}>
  <DialogContent className="workout-dialog" data-unsaved-workout={dirtyWorkout} onCloseAutoFocus={event=>{
   if(!restoreWorkoutEditorFocus.current)return;
   restoreWorkoutEditorFocus.current=false;
   const trigger=workoutEditorTrigger.current;
   if(trigger?.isConnected){event.preventDefault();trigger.focus({preventScroll:true});}
  }}>
   <DialogHeader>
    <DialogTitle>{workoutDraft?.template?(workoutDraft.template.revision?'Modifica modello':'Nuovo modello'):workoutDraft?.id?'Modifica scheda':workoutDraft?.variant?'Crea variante':workoutDraft?.official?'Nuova scheda ufficiale':'Nuova scheda personale'}</DialogTitle>
    <DialogDescription>{workoutDraft?.template?'Prepara un programma da riutilizzare.':workoutDraft?.official?'Assegna il programma e le indicazioni del trainer.':'Costruisci il tuo allenamento, esercizio per esercizio.'}</DialogDescription>
   </DialogHeader>
   {workoutDraft&&<form onSubmit={event=>{event.preventDefault();run(()=>saveWorkoutDraft(workoutDraft));}}>
    <div className="form-grid">
     {workoutDraft.official&&!workoutDraft.template&&<WorkoutRecipientPicker ownerId={member!.id} revision={adminListRevision}
      selected={selectedRecipient} memberId={workoutDraft.memberId} disabled={!!workoutDraft.id||!!workoutDraft.importedPrivateExercises}
      onChange={recipient=>setWorkoutDraft({...workoutDraft,recipient,memberId:recipient?.id??''})}/>}
     <Field label="Nome della scheda">
      <input required minLength={2} maxLength={100} placeholder="Es. Giorno A · Petto e tricipiti"
       value={workoutDraft.title} onChange={event=>setWorkoutDraft({...workoutDraft,title:event.target.value})}/>
     </Field>
     <Field label="Descrizione">
      <textarea rows={2} maxLength={3000} placeholder="Obiettivo e indicazioni generali"
       value={workoutDraft.description} onChange={event=>setWorkoutDraft({...workoutDraft,description:event.target.value})}/>
     </Field>
    </div>
    {!workoutDraft.template&&(editorScheduleConflict? <WorkoutScheduleConflict
     local={workoutDraft.scheduleDays??[]} server={editorScheduleConflict.days} disabled={busy}
     onLocal={()=>resolveEditorSchedule(workoutDraft,editorScheduleConflict,true)}
     onServer={()=>resolveEditorSchedule(workoutDraft,editorScheduleConflict,false)}/>
     : <WorkoutScheduleDays value={workoutDraft.scheduleDays??workoutDraft.scheduleAtOpen?.days??[]}
      onChange={scheduleDays=>setWorkoutDraft({...workoutDraft,scheduleDays})} disabled={busy}/>)}
    <div className="editor-heading"><h3>Esercizi <span>{workoutDraft.items.length}</span></h3>
     {!offlineMode&&<button type="button" className="text-button" onClick={()=>setExerciseDraft({name:'',muscle:'Full body',description:'',shared:workoutDraft.official})}><Plus size={15}/>Crea esercizio</button>}
    </div>
    <WorkoutBlocksEditor items={workoutDraft.items} disabled={busy}
     names={workoutDraft.items.map((row,index)=>data.machines.find(machine=>machine.id===row.machineId)?.name
      ||editorExercises.find(exercise=>exercise.id===row.exerciseId)?.name||'Esercizio '+(index+1))}
     onChange={items=>setWorkoutDraft({...workoutDraft,items})}/>
    {workoutDraft.items.map((item,index)=>{
     const update=(patch:Partial<DraftItem>)=>{
      const selectionChanged=(patch.exerciseId!==undefined&&patch.exerciseId!==item.exerciseId)||
       (patch.machineId!==undefined&&patch.machineId!==item.machineId);
      const nextItem=selectionChanged?{
       ...item,...changePrescription(item.exerciseId,patch.exerciseId??item.exerciseId),
       sourceItemId:undefined,machineName:undefined,...patch,
      }:{...item,...patch};
      if(nextItem.exerciseId===WARMUP_EXERCISE_ID)nextItem.advanced=null;
      const items=workoutDraft.items.map((row,position)=>position===index?nextItem:row);
      setWorkoutDraft({...workoutDraft,items:normalizeWorkoutGroups(items)});
     };
     const move=(direction:number)=>{
      const items=[...workoutDraft.items];
      [items[index],items[index+direction]]=[items[index+direction],items[index]];
      setWorkoutDraft({...workoutDraft,items});
     };
     const machine=data.machines.find(row=>row.id===item.machineId);
     return <div className="editor-item" key={item.id||index}>
      <div className="editor-item-head"><span>ESERCIZIO {String(index+1).padStart(2,'0')}</span><div>
       <button type="button" className="icon-button" aria-label="Sposta esercizio in alto" disabled={!canMoveWorkoutLine(workoutDraft.items,index,-1)} onClick={()=>move(-1)}><ChevronUp size={16}/></button>
       <button type="button" className="icon-button" aria-label="Sposta esercizio in basso" disabled={!canMoveWorkoutLine(workoutDraft.items,index,1)} onClick={()=>move(1)}><ChevronDown size={16}/></button>
       <button type="button" className="icon-button" aria-label="Rimuovi esercizio" onClick={()=>setWorkoutDraft({...workoutDraft,items:normalizeWorkoutGroups(workoutDraft.items.filter((_,position)=>position!==index))})}><Trash2 size={16}/></button>
      </div></div>
      <Field label="Tipo">
       <Pick value={item.type} onChange={value=>update({type:value as DraftItem['type'],exerciseId:'',machineId:''})}
        options={[{value:'free',label:'Esercizio senza macchina'},{value:'machine',label:'Macchinario'}]}/>
      </Field>
      {item.type==='free'?<Field label="Esercizio senza macchina">
       <ExercisePicker value={item.exerciseId} onChange={exerciseId=>update({exerciseId,machineId:''})}
        exercises={editorExercises.filter(exercise=>exercise.equipment!=='machine'&&(!exercise.archived||exercise.id===item.exerciseId)&&(!exercise.owner_id||exercise.owner_id===workoutDraft.memberId))
         .map(exercise=>exercise.archived?{...exercise,disabled:true}:exercise)}
        onOther={name=>createOther(index,name)}/>
      </Field>:<>
       <Field label="Macchinario" hint={!data.machines.length?'La palestra non ha ancora inserito macchinari.':undefined}>
        <ExercisePicker label="macchinario" value={item.machineId||''} onChange={machineId=>{
         const selected=data.machines.find(row=>row.id===machineId);
         if(selected?.exercise_id)update({machineId,exerciseId:selected.exercise_id});
        }} exercises={data.machines.filter(row=>row.exercise_id).map(row=>({
         id:row.id,owner_id:null,name:row.name,muscle:row.muscle+(row.status!=='available'?' · '+machineStatusLabels[row.status]:''),
         description:row.description,disabled:row.status!=='available'&&row.id!==item.machineId,
        }))}/>
       </Field>
       {!machine&&item.exerciseId&&(item.id||item.sourceItemId)&&<p className="settings-help">
        {item.machineName||exMap.get(item.exerciseId)?.name||'Macchinario'} è stato ritirato dal catalogo. Puoi mantenere la voce o selezionare un altro macchinario.
       </p>}
       {machine&&settingsPanel(machine,workoutDraft.memberId===member?.id,workoutDraft.memberId)}
      </>}
      <div className="editor-numbers">
       {item.exerciseId===WARMUP_EXERCISE_ID?<Field label="Durata (minuti)"><input type="number" inputMode="decimal" required min={0.1} max={1440} step="any"
        value={item.reps.replace(/\s*min$/i,'').replace(',','.')} onChange={event=>update({reps:event.target.value})}/></Field>:<>
       <Field label={item.advanced?.block?'Serie (una per giro)':'Serie'}><input type="number" required min={1} max={100} value={item.sets} readOnly={!!item.advanced?.block} onChange={event=>update({sets:event.target.value})}/></Field>
       <Field label="Ripetizioni"><input required maxLength={40} placeholder="8–12" value={item.reps} onChange={event=>update({reps:event.target.value})}/></Field>
       <Field label="Carico (kg)"><input type="number" min={0} max={2000} step="any" placeholder="Facoltativo" value={item.weight} onChange={event=>update({weight:event.target.value})}/></Field>
       </>}
      </div>
      <WorkoutSetsEditor key={(item.id||index)+':'+item.exerciseId} item={item} disabled={busy} onChange={advanced=>update({advanced})}/>
      <div className="form-grid two">
       <Field label="Note della scheda"><textarea rows={2} maxLength={3000} value={item.notes} onChange={event=>update({notes:event.target.value})} placeholder="Indicazioni per questo esercizio"/></Field>
       <Field label="Descrizione"><textarea rows={2} maxLength={3000} value={item.description} onChange={event=>update({description:event.target.value})} placeholder="Variante, attrezzo o esecuzione"/></Field>
      </div>
     </div>;
    })}
    <button type="button" className="add-exercise" disabled={workoutDraft.items.length>=60} onClick={()=>{
     const exerciseId=editorExercises.find(exercise=>exercise.equipment!=='machine'&&!exercise.archived&&(!exercise.owner_id||exercise.owner_id===workoutDraft.memberId))?.id||'';
     setWorkoutDraft({...workoutDraft,items:[...workoutDraft.items,{type:'free',machineId:'',exerciseId,
      sets:'3',reps:'8–12',weight:'',...changePrescription('',exerciseId),notes:'',description:''}]});
    }}><Plus size={17}/>Aggiungi esercizio</button>
    <div className="dialog-actions">
     <button type="button" className="btn btn-quiet" onClick={closeWorkoutDraft}>Annulla</button>
     <button className="btn btn-primary" disabled={busy||!!editorScheduleConflict||!workoutDraft.template&&!workoutDraft.memberId||!workoutDraft.items.length||workoutDraft.items.some(item=>!item.exerciseId)}>
      <Save size={17}/>{busy?'Salvataggio…':workoutDraft.template?'Salva modello':'Salva scheda'}
     </button>
    </div>
   </form>}
  </DialogContent>
 </Dialog>
 {membershipMember&&canManageMembers&&<Dialog open onOpenChange={open=>{if(!open)setMembershipMember(undefined);}}>
  <DialogContent className="workout-dialog">
   <DialogHeader><DialogTitle>Abbonamenti</DialogTitle><DialogDescription>{membershipMember.name}</DialogDescription></DialogHeader>
   <MembershipHistory key={membershipMember.id} member={membershipMember} canEdit
    onChanged={()=>{setAdminListRevision(value=>value+1);run(()=>load(selectedId.current));}}/>
  </DialogContent>
 </Dialog>}
 <Dialog open={!!memberDraft} onOpenChange={open=>{if(!open&&!busy)closeMemberEditor();}}>
  <DialogContent>
   <DialogHeader>
    <DialogTitle>{memberDraft?.id?'Modifica iscritto':'Aggiungi iscritto'}</DialogTitle>
    <DialogDescription>Inserisci l’email personale dell’iscritto. Dopo il salvataggio puoi preparare l’email di invito per impostare la password.</DialogDescription>
   </DialogHeader>
   {memberDraft&&<form onSubmit={event=>{
    event.preventDefault();
    const currentPassword=String(new FormData(event.currentTarget).get('member-access-password')??'');
    if(memberDraft.id&&!editedMember){
     setMemberSaveError('Chiudi e riapri la scheda prima di salvare.');
     return;
    }
    const profile=memberProfile(memberDraft);
    const edit=editedMember?memberProfileChanges(memberDraft,editedMember):null;
    setMemberSaveError('');
    run(async()=>{
     try{
      const saved=await mutate({
       action:'member',currentPassword,
       ...(edit?{id:memberDraft.id,...edit}:{...profile,badge_active:!profile.badge_code?.trim()||profile.badge_active}),
      },'Iscritto salvato',true);
      if(!memberDraft.id&&prepareInvitation&&memberDraft.status==='active'&&!memberDraft.app_access_blocked&&saved.id){
       setAccessMember({...memberDraft,id:saved.id} as Member);
       setMemberDraft(null);
      }else closeMemberEditor();
     }catch(e){
      setMemberSaveError(e instanceof Error?e.message:'Impossibile salvare l’iscritto. Riprova.');
      if(e instanceof Error&&e.cause==='member_changed'){
       setAdminListRevision(value=>value+1);
       run(()=>load(selectedId.current));
      }
     }
    });
   }}>
    <div className="form-grid two">
     <Field label="Nome e cognome"><input required minLength={2} maxLength={100} value={memberDraft.name}
      onChange={e=>setMemberDraft({...memberDraft,name:e.target.value})}/></Field>
     <Field label="Email"><input type="email" required maxLength={200} value={memberDraft.email}
      onChange={e=>setMemberDraft({...memberDraft,email:e.target.value})}/></Field>
     {memberDraft.id&&<Field label="Ruolo"><span>{memberDraft.role==='admin'?staffRoleLabels[memberDraft.staff_role??'trainer']:'Atleta'}</span></Field>}
     <Field label="Accesso"><Pick value={memberDraft.status||'active'} onChange={v=>setMemberDraft({...memberDraft,status:v as Member['status']})}
      options={[{value:'active',label:'Attivo'},{value:'suspended',label:'Sospeso'}]}/></Field>
    </div>
    <MemberRosterFields draft={memberDraft} self={memberDraft.id===member?.id} onChange={setMemberDraft}/>
    {memberAccessChanged&&<MemberAccessConfirmation provider={provider}/>}
    {!memberDraft.id&&memberDraft.status==='active'&&!memberDraft.app_access_blocked&&<label className="check-field">
     <Checkbox checked={prepareInvitation} onCheckedChange={v=>setPrepareInvitation(v===true)}/>
     <span>Prepara l’invito dopo il salvataggio<small>Potrai controllare l’email prima di inviarla.</small></span>
    </label>}
    {memberSaveError&&<p className="auth-error" role="alert">{memberSaveError}</p>}
    <div className="dialog-actions">
     <button type="button" className="btn btn-quiet" onClick={closeMemberEditor} disabled={busy}>Annulla</button>
     <button className="btn btn-primary" disabled={busy}><Check size={17}/>{busy?'Salvataggio…':'Salva iscritto'}</button>
    </div>
   </form>}
  </DialogContent>
 </Dialog>
 {machineAvailability&&adminMode&&hasStaffCapability(member,'catalog')&&
  <MachineAvailabilityDialog key={machineAvailability.id} machine={machineAvailability} machines={data.machines} exercises={data.exercises}
   onClose={()=>setMachineAvailability(null)} onSave={body=>mutate(body,'Disponibilità aggiornata',true)}/>}
 <Dialog open={!!machineDraft&&adminMode&&hasStaffCapability(member,'catalog')} onOpenChange={o=>{if(!o&&!busy)setMachineDraft(null);}}><DialogContent className="workout-dialog machine-dialog"><DialogHeader><DialogTitle>{machineDraft?.id?'Modifica macchinario':'Nuovo macchinario'}</DialogTitle><DialogDescription>Definisci il macchinario e i parametri facoltativi che gli iscritti potranno personalizzare.</DialogDescription></DialogHeader>{machineDraft&&<form onSubmit={e=>{e.preventDefault();run(async()=>{await mutate({action:'machine',id:machineDraft.id,name:machineDraft.name,muscle:machineDraft.muscle,description:machineDraft.description,settings:machineDraft.settings,expectedRevision:machineDraft.availability_revision},'Macchinario salvato',true);setMachineDraft(null);});}}><div className="form-grid"><Field label="Nome macchinario"><input required minLength={2} maxLength={100} value={machineDraft.name||''} onChange={e=>setMachineDraft({...machineDraft,name:e.target.value})}/></Field><Field label="Gruppo muscolare o categoria"><Pick value={machineDraft.muscle||'Full body'} onChange={v=>setMachineDraft({...machineDraft,muscle:v})} options={MUSCLES.map(m=>({value:m,label:m}))}/></Field><Field label="Descrizione e note"><textarea maxLength={3000} value={machineDraft.description||''} onChange={e=>setMachineDraft({...machineDraft,description:e.target.value})}/></Field></div><MachineTemplateEditor fields={machineDraft.settings||[]} onChange={settings=>setMachineDraft({...machineDraft,settings})}/><div className="dialog-actions"><button type="button" className="btn btn-quiet" onClick={()=>setMachineDraft(null)} disabled={busy}>Annulla</button><button className="btn btn-primary" disabled={busy}><Save size={17}/>Salva macchinario</button></div></form>}</DialogContent></Dialog>
 <Dialog open={!!exerciseDraft} onOpenChange={o=>{if(!o&&!busy)setExerciseDraft(null);}}><DialogContent><DialogHeader><DialogTitle>{exerciseDraft?.id?'Modifica esercizio':'Nuovo esercizio'}</DialogTitle><DialogDescription>{exerciseDraft?.shared?'Esercizio senza macchina, disponibile nel catalogo palestra. Per un macchinario usa la sezione Macchinari.':'Esercizio senza macchina, aggiunto al tuo catalogo personale. I macchinari sono gestiti dalla palestra.'}</DialogDescription></DialogHeader>{exerciseDraft&&<form onSubmit={e=>{e.preventDefault();run(async()=>{const duplicate=data.exercises.some(e=>!e.archived&&e.id!==exerciseDraft.id&&exerciseIdentity(e)===exerciseIdentity(exerciseDraft));if(duplicate){toast.error('Esiste già un esercizio con lo stesso nome, gruppo e descrizione. Selezionalo dal catalogo.');return;}const result=await mutate({action:'exercise',...exerciseDraft},'Esercizio creato');if(exerciseTarget.current!==null&&result.id){const index=exerciseTarget.current;setWorkoutDraft(d=>d?{...d,items:d.items.map((i,n)=>n===index?{...i,...changePrescription(i.exerciseId,result.id!),type:'free',machineId:'',exerciseId:result.id!}:i)}:d);}exerciseTarget.current=null;setExerciseDraft(null);});}}><div className="form-grid"><Field label="Nome esercizio"><input required minLength={2} maxLength={100} value={exerciseDraft.name} onChange={e=>setExerciseDraft({...exerciseDraft,name:e.target.value})}/></Field><Field label="Gruppo muscolare o categoria"><Pick value={exerciseDraft.muscle} onChange={v=>setExerciseDraft({...exerciseDraft,muscle:v})} options={MUSCLES.map(m=>({value:m,label:m}))}/></Field><Field label="Descrizione"><textarea maxLength={3000} rows={3} value={exerciseDraft.description} onChange={e=>setExerciseDraft({...exerciseDraft,description:e.target.value})}/></Field></div><div className="dialog-actions"><button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>setExerciseDraft(null)}>Annulla</button>{exerciseDraft.shared&&isAdmin&&<button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>{setMachineDraft({name:exerciseDraft.name,muscle:exerciseDraft.muscle,description:exerciseDraft.description,status:'available',settings:defaultMachineFields(exerciseDraft.name)});setExerciseDraft(null);void navigate({mode:'admin',view:'machines',memberId:''});}}>Usa come macchinario</button>}<button className="btn btn-primary" disabled={busy}><Save size={17}/>{exerciseDraft.id?'Salva modifiche':'Crea esercizio'}</button></div></form>}</DialogContent></Dialog>
 <Dialog open={!!logDraft} onOpenChange={o=>{if(!o&&!busy)setLogDraft(null);}}><DialogContent><DialogHeader><DialogTitle>Registra progressione</DialogTitle><DialogDescription>{logDraft?exMap.get(logDraft.exerciseId)?.name:''} · registra la tua prestazione.</DialogDescription></DialogHeader>{logDraft&&<form onSubmit={e=>{e.preventDefault();run(()=>saveLog(logDraft));}}><div className="form-grid"><Field label="Data allenamento"><input required type="date" max={today()} value={logDraft.date} onChange={e=>setLogDraft({...logDraft,date:e.target.value})}/></Field>{!warmupLog&&<Field label="Tipo di registrazione"><Pick value={logDraft.kind} onChange={v=>setLogDraft({...logDraft,kind:v})} options={[{value:'weight',label:'Pesi e ripetizioni'},{value:'stretch',label:'Presa statica in allungamento'},{value:'contraction',label:'Presa statica in contrazione'},{value:'cardio',label:'Cardio'}]}/></Field>}<div className="editor-numbers">{logDraft.kind==='weight'?<><Field label="Carico (kg)"><input required type="number" min={0} max={2000} step="any" value={logDraft.weight} onChange={e=>setLogDraft({...logDraft,weight:e.target.value})}/></Field><Field label="Ripetizioni"><input required type="number" min={1} max={1000} value={logDraft.reps} onChange={e=>setLogDraft({...logDraft,reps:e.target.value})}/></Field></>:<Field label={logDraft.kind==='cardio'?'Durata (minuti)':'Durata della presa (secondi)'}><input required type="number" min="0.1" step={warmupLog?'any':'0.1'} max={logDraft.kind==='cardio'?1440:86400} value={logDraft.duration} onChange={e=>setLogDraft({...logDraft,duration:e.target.value})}/></Field>}{logDraft.kind!=='cardio'&&<Field label="Serie svolte"><input required type="number" min={1} max={100} value={logDraft.sets} onChange={e=>setLogDraft({...logDraft,sets:e.target.value})}/></Field>}{logDraft.kind==='cardio'&&!warmupLog&&<><Field label="Velocità (km/h, facoltativa)" hint="Inserisci il valore del macchinario. La velocità media sarà calcolata da distanza e durata se lasci vuoto."><input type="number" min="0.01" max={200} step="0.01" value={logDraft.speed} onChange={e=>setLogDraft({...logDraft,speed:e.target.value})}/></Field><Field label="Distanza (km, facoltativa)"><input type="number" min="0.001" max={1000} step="0.001" value={logDraft.distance} onChange={e=>setLogDraft({...logDraft,distance:e.target.value})}/></Field></>}</div>{!logDraft.itemId&&<Field label="Scheda"><Pick value={logDraft.workoutId||'free'} onChange={v=>setLogDraft({...logDraft,workoutId:v==='free'?'':v})} options={[{value:'free',label:'Registrazione libera'},...active.filter(w=>data.items.some(i=>i.workout_id===w.id&&i.exercise_id===logDraft.exerciseId)).map(w=>({value:w.id,label:w.title}))]}/></Field>}<Field label="Note dell’allenamento"><textarea rows={3} maxLength={3000} placeholder="Come è andata?" value={logDraft.note} onChange={e=>setLogDraft({...logDraft,note:e.target.value})}/></Field></div>{logDraft.kind==='weight'&&<p className="form-note">Indica 0 kg per un esercizio a corpo libero. Se usi due manubri, mantieni sempre lo stesso criterio di registrazione.</p>}<div className="dialog-actions"><button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>setLogDraft(null)}>Annulla</button><button className="btn btn-primary" disabled={busy}><Check size={17}/>{busy?'Salvataggio…':'Registra prestazione'}</button></div></form>}</DialogContent></Dialog>
 <PasswordAccountDialog open={!!accessMember&&accessMember.id===member?.id} onClose={()=>setAccessMember(null)}/>{accessMember&&accessMember.id!==member?.id&&<Suspense fallback={<p role="status">Caricamento dell’invito…</p>}><MemberInvitationDialog key={accessMember.id} memberId={accessMember.id} onChanged={()=>setAdminListRevision(value=>value+1)} onCreated={selectedInviteRequest?()=>void resolveInviteRequest(selectedInviteRequest.id):undefined} onClose={()=>{setAccessMember(null);setSelectedInviteRequest(null);run(()=>load(selectedId.current));}}/></Suspense>}
 <AlertDialog open={!!confirm} onOpenChange={o=>{if(!o&&!busy)setConfirm(null);}}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{confirm?.title}</AlertDialogTitle><AlertDialogDescription>{confirmOffline?deleteHistoryOfflineMessage:confirm?.description}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={busy}>Annulla</AlertDialogCancel><AlertDialogAction className="btn-primary" disabled={busy||confirmOffline} onClick={e=>{e.preventDefault();if(confirm)run(async()=>{await confirm.run();setConfirm(null);});}}>{busy?'Attendi…':'Conferma'}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog><Toaster theme="dark" richColors position="bottom-right"/>
 {entryEdit&&isSelf&&entryEdit.entry.member_id===member?.id&&
  <EntryEditDialog key={entryEdit.entry.id} entry={entryEdit.entry}
   description={`${exMap.get(entryEdit.entry.exercise_id)?.name??'Esercizio'} · ${date(entryEdit.entry.performed_at)}`}
   busy={busy} offline={deletionOffline} onClose={()=>setEntryEdit(null)}
   restoreFocus={()=>{
    const trigger=entryEdit.trigger;
    (trigger.isConnected&&!trigger.disabled?trigger:pageHeading.current)?.focus();
   }}
   onSave={fields=>mutate({action:'edit-entry',...fields},'Registrazione aggiornata',true)}/>}
 </SidebarProvider>;
}
function Stat({label,value,detail,icon,onClick}:{label:string;value:string;detail:string;icon:ReactNode;onClick?:()=>void}){
 const Card=onClick?'button':'div';
 return <Card className={onClick?'stat-card stat-card-action':'stat-card'} type={onClick?'button':undefined} onClick={onClick}>
  <span className="stat-top"><span>{label}</span>{icon}</span>
  <strong>{value}</strong>
  <span className="stat-detail">{detail}</span>
 </Card>;
}
function AdminListProgress({pending,failed,hasMore,onLoadMore,onRetry}:{pending:boolean;failed:boolean;hasMore:boolean;onLoadMore:()=>void;onRetry:()=>void}){
 if(failed)return <div className="settings-actions"><p role="alert">Impossibile caricare l’elenco.</p><button className="btn btn-quiet" onClick={onRetry}>Riprova</button></div>;
 if(hasMore)return <div className="settings-actions"><button className="btn btn-outline" onClick={onLoadMore} disabled={pending}>{pending?'Caricamento…':'Carica altri'}</button></div>;
 return pending?<p role="status">Caricamento elenco…</p>:null;
}
function MemberTable({members,viewerId,detailed=false,onOpen,onEdit,onAccess,onMembership,canManageStaff}:{members:Member[];viewerId:string;
 detailed?:boolean;onOpen:(m:Member)=>void;onEdit:(m:Member)=>void;onAccess:(m:Member)=>void;onMembership:(m:Member)=>void;canManageStaff:boolean}){
 if(!members.length)return <EmptyState title="Nessun iscritto trovato" description="Modifica la ricerca o i filtri per vedere altri iscritti."/>;
 const currentDate=today();
 const columns=['Iscritto','Accesso','Abbonamento',...(detailed?['Certificato medico','Badge']:[]),'Ultimo invito',
  ...(detailed?['Attività']:['Schede ufficiali','Ultimo allenamento'])];
 return <div className={`table-panel members-panel${detailed?' '+memberRosterStyles.fullRoster:''}`}><Table role="table" aria-label="Iscritti">
  <TableHeader role="rowgroup"><TableRow role="row">
   {columns.map(label=>
    <TableHead key={label} role="columnheader" scope="col">{label}</TableHead>)}
   <TableHead role="columnheader" scope="col"><span className="sr-only">Azioni</span></TableHead>
  </TableRow></TableHeader>
  <TableBody role="rowgroup">{members.map(m=><TableRow role="row" key={m.id}>
   <TableCell role="cell"><button id={'member-profile-name-'+m.id} type="button" className="member-cell" disabled={m.role==='admin'&&!canManageStaff} onClick={()=>onOpen(m)}>
    <span className="avatar small" aria-hidden="true">{initials(m.name)}</span><span><strong>{m.name}</strong><small>{m.email}{m.role==='admin'?' · '+staffRoleLabels[m.staff_role??'trainer']:''}</small></span>
   </button></TableCell>
   <TableCell role="cell"><span className="mobile-member-label" aria-hidden="true">Accesso</span><MemberWebAccess member={m}/></TableCell>
   <TableCell role="cell"><span className="mobile-member-label" aria-hidden="true">Abbonamento</span>
    {detailed?<span className={memberRosterStyles.detail}>
     {m.subscription_type&&<span>{m.subscription_type}</span>}
     <MemberExpiry expiresOn={m.subscription_expires_on} startsOn={m.subscription_starts_on} today={currentDate}/>
    </span>:m.subscription_type||'Non indicato'}
   </TableCell>
   {detailed&&<>
    <TableCell role="cell"><span className="mobile-member-label" aria-hidden="true">Certificato medico</span>
     <MemberExpiry expiresOn={m.medical_certificate_expires_on} today={currentDate}/>
    </TableCell>
    <TableCell role="cell"><span className="mobile-member-label" aria-hidden="true">Badge</span><MemberBadge member={m}/></TableCell>
   </>}
   <TableCell role="cell"><span className="mobile-member-label" aria-hidden="true">Ultimo invito</span>{m.last_invitation_status?INVITATION_STATUS_LABELS[m.last_invitation_status]:m.last_invitation_status===null?'Nessun invito':'Stato non disponibile'}</TableCell>
   {detailed?<TableCell role="cell"><span className="mobile-member-label" aria-hidden="true">Attività</span>
    <span className={memberRosterStyles.detail}>
     <span>{m.workout_count||0} {m.workout_count===1?'scheda ufficiale':'schede ufficiali'}</span>
     <span>{m.last_entry?date(m.last_entry):'Nessuna registrazione'}</span>
    </span>
   </TableCell>:<>
    <TableCell role="cell"><span className="mobile-member-label" aria-hidden="true">Schede ufficiali</span>{m.workout_count||0}</TableCell>
    <TableCell role="cell"><span className="mobile-member-label" aria-hidden="true">Ultimo allenamento</span>{m.last_entry?date(m.last_entry):'Nessuna registrazione'}</TableCell>
   </>}
   <TableCell role="cell"><div className="table-actions">
    {(m.role==='user'||canManageStaff)&&<><button type="button" className="btn btn-quiet" onClick={()=>onMembership(m)}>Abbonamenti</button>
    <button id={'member-profile-'+m.id} type="button" className="btn btn-quiet" onClick={()=>onOpen(m)}>Apri profilo</button>
    <button type="button" className="btn btn-quiet" onClick={()=>onAccess(m)} aria-label={m.id===viewerId?'Accesso e password':`Gestisci invito e accesso di ${m.name}`}><LockKeyhole size={15} aria-hidden="true"/>{m.id===viewerId?'Accesso e password':'Invito e accesso'}</button>
    <button type="button" className="icon-button" aria-label={'Modifica '+m.name} onClick={()=>onEdit(m)}><Pencil size={16} aria-hidden="true"/></button></>}
   </div></TableCell>
  </TableRow>)}</TableBody>
 </Table></div>;
}
function WorkoutLaunchButton({owner,workoutId,openSession,onOpen,buttonRef}:{owner:string;workoutId:string;openSession:boolean;onOpen:()=>void;buttonRef:Ref<HTMLButtonElement>}){
 const [resume,setResume]=useState(false);
 useEffect(()=>{
  let active=true;
  void readWorkoutSession(owner,workoutId).then(saved=>{if(active)setResume(!!saved);}).catch(()=>{});
  return ()=>{active=false;};
 },[owner,workoutId]);
 return <button ref={buttonRef} type="button" className="btn btn-primary workout-launch" onClick={onOpen}><Play size={19}/>{resume||openSession?'Riprendi allenamento':'Avvia scheda'}</button>;
}

function WorkoutTimeHistory({entries,exercises,onDelete,deletionOffline}:{entries:Entry[];exercises:Map<string,Exercise>;onDelete?:(entry:Entry)=>void;deletionOffline:boolean}){
 if(!entries.length)return null;
 return <section className="panel workout-time-history" aria-labelledby="workout-time-history-title">
  <h2 id="workout-time-history-title">Tempi registrati</h2>
  {onDelete&&deletionOffline&&<p id="workout-time-delete-help" className="settings-help history-delete-help" role="status">Torna online per eliminare un tempo.</p>}
  <ul>{entries.map(entry=>{
   const exerciseName=exercises.get(entry.exercise_id)?.name||'Esercizio';
   const name=entry.note||exerciseName;
   const duration=entryLabel(entry);
   const day=date(entry.performed_at);
   return <li key={entry.id}>
    <div><strong>{name}</strong>
     <small>{entry.note&&<>{exerciseName} · </>}{day} · Serie {entry.series_number}</small></div>
    <div className="workout-time-actions">
     <span>{duration}</span>
     {onDelete&&<button type="button" className="icon-button" aria-label={`Elimina tempo ${name}, serie ${entry.series_number}, ${duration}, ${day}`}
      disabled={deletionOffline} aria-describedby={deletionOffline?'workout-time-delete-help':undefined}
      onClick={()=>onDelete(entry)}><Trash2 size={16} aria-hidden="true"/></button>}
    </div>
   </li>;
  })}</ul>
 </section>;
}

type AnnotationDraft={weight:string;note:string;revision:string|null;weightEdited:boolean};
class AnnotationConflict extends Error {
 constructor(message:string,readonly online:Annotation|null){super(message);}
}
class TemporaryAnnotationFailure extends Error {
 constructor(){super('Connessione non disponibile. Gli appunti sono ancora da verificare.');}
}

function ExerciseItem({item,index,exercise,availability,settings,annotation,showPersonal,editable,canSaveNotes,notesPending,busy,logging,onOpen,onLog,onSave}:{
 item:WorkoutItem;index:number;exercise?:Exercise;availability:ResolvedWorkoutMachine;settings?:ReactNode;annotation?:Annotation;
 showPersonal:boolean;editable:boolean;canSaveNotes:boolean;notesPending:boolean;busy:boolean;logging:boolean;
 onOpen:()=>void;onLog:(draft:CardLogDraft)=>void;onSave:(weight:number|null,note:string,revision:string|null)=>Promise<Annotation>;
}){
 const card=useRef<HTMLElement>(null);
 const weightInput=useRef<HTMLInputElement>(null);
 const [draft,setDraft]=useState<AnnotationDraft|null>(null);
 const currentDraft=useRef<AnnotationDraft|null>(null);
 const write=useRef<Promise<boolean>|null>(null);
 const [saving,setSaving]=useState(false);
 const [notice,setNotice]=useState<{message:string;error?:boolean;retry?:boolean}>();
 const [conflict,setConflict]=useState<AnnotationConflict>();
 const sourceWeight=annotation?.weight==null?'':String(annotation.weight);
 const sourceNote=annotation?.note??'';
 const revision=annotation?.revision??annotation?.updated_at??null;
 const w=draft?.weight??sourceWeight;
 const note=draft?.note??sourceNote;
 const canSave=editable&&canSaveNotes&&!busy&&!logging;
 const warmup=item.exercise_id===WARMUP_EXERCISE_ID;

 function setCurrentDraft(next:AnnotationDraft|null){
  currentDraft.current=next;
  setDraft(next);
 }

 function updateDraft(weight:string,note:string,weightEdited=false){
  setNotice(undefined);
  const previous=currentDraft.current;
  const unchanged=!write.current&&!weightInput.current?.validity.badInput&&weight===sourceWeight&&note===sourceNote;
  if(unchanged)setConflict(undefined);
  setCurrentDraft(unchanged?null:{
   weight,note,revision:previous?previous.revision:revision,
   weightEdited:weightEdited||previous?.weightEdited===true,
  });
 }

 function saveNotes():Promise<boolean>{
  if(write.current)return write.current;
  const submitted=currentDraft.current;
  if(!submitted)return Promise.resolve(true);
  if(!canSave||conflict)return Promise.resolve(false);
  const weight=submitted.weight===''?null:numeric(submitted.weight);
  if(weightInput.current?.validity.badInput||weight!==null&&(!Number.isFinite(weight)||weight<0||weight>2000)){
   setNotice({message:'Inserisci un peso di riferimento tra 0 e 2000 kg.',error:true});
   return Promise.resolve(false);
  }
  setSaving(true);
  setNotice(undefined);
  const task=onSave(weight,submitted.note,submitted.revision).then(saved=>{
   const newer=currentDraft.current;
   if(newer===submitted||!newer){
    setCurrentDraft(null);
    setNotice({message:'Appunti sincronizzati.'});
   }else{
    setCurrentDraft({...newer,revision:saved.revision??saved.updated_at});
   }
   return true;
  }).catch(reason=>{
   if(reason instanceof AnnotationConflict)setConflict(reason);
   setNotice({message:reason instanceof Error?reason.message:'Impossibile salvare gli appunti. Riprova.',
    error:true,retry:reason instanceof TemporaryAnnotationFailure});
   return false;
  }).finally(()=>{
   write.current=null;
   setSaving(false);
  });
  write.current=task;
  return task;
 }

 const autosave=useEffectEvent(()=>{void saveNotes();});
 useEffect(()=>{
  if(!draft||!canSave||conflict)return;
  const timer=window.setTimeout(()=>autosave(),850);
  return ()=>window.clearTimeout(timer);
 },[draft,canSave,conflict]);
 useEffect(()=>{
  if(!notice?.retry||!canSave||!draft||conflict)return;
  function retry(){if(document.visibilityState==='visible')autosave();}
  const timer=window.setTimeout(retry,15_000);
  window.addEventListener('focus',retry);
  return ()=>{window.clearTimeout(timer);window.removeEventListener('focus',retry);};
 },[notice,canSave,draft,conflict]);

 const flush=useEffectEvent(async()=>{
  while(currentDraft.current)if(!await saveNotes())return false;
  return true;
 });
 useEffect(()=>{
  const element=card.current;
  if(element)return registerNoteAutosave(element,()=>flush(),()=>!currentDraft.current);
 },[]);

 function openLog(){
  if(write.current)return;
  onLog({weight:draft?.weightEdited?draft.weight:undefined,note:draft?.note,revision:draft?draft.revision:revision,
   onLogged:()=>{if(!conflict){setCurrentDraft(null);setNotice(undefined);}}});
 }

 return <article ref={card} className="exercise-item" data-unsaved-notes={editable&&!!draft}>
  <div className="item-header">
   <span className="item-number">{String(index+1).padStart(2,'0')}</span>
   <div>
    <button className="exercise-name" onClick={onOpen}>{availability.unavailable?<del>{availability.originalName}</del>:availability.name}<ArrowUpRight size={16}/></button>
    <span className="exercise-group">{exercise?.muscle}</span>
    {availability.statusLabel&&<span className="workout-machine"><Dumbbell size={14}/>{availability.statusLabel}</span>}
    {availability.alternative&&<p className="workout-machine"><strong>Alternativa · {availability.alternative.name}</strong></p>}
   </div>
   <div className="prescription">
    {warmup?<span><strong>{item.reps.replace('.',',')}</strong>DURATA</span>:<>
    <span><strong>{item.sets}</strong>SERIE</span><i>×</i><span><strong>{item.reps}</strong>RIPETIZIONI</span>
    {item.target_weight!=null&&!availability.unavailable&&<span><strong>{kg(item.target_weight)}<small> kg</small></strong>CARICO SCHEDA</span>}
    </>}
   </div>
  </div>
  {(item.description||item.notes)&&<div className="trainer-note">{item.description&&<p>{item.description}</p>}{item.notes&&<p><strong>Note scheda </strong>{item.notes}</p>}</div>}
  <WorkoutProgramDetails value={parseWorkoutAdvanced(item.advanced_json)}/>
  {settings}
  {showPersonal&&<form className="personal-inputs" onSubmit={event=>{event.preventDefault();void saveNotes();}}>
   {!warmup&&<Field label={availability.alternative?'Peso di riferimento originale (kg)':'Peso di riferimento (kg)'}>
    <input ref={weightInput} type="number" min={0} max={2000} step="any" inputMode="decimal" placeholder="Inserisci carico" value={w} onChange={event=>updateDraft(event.target.value,note,true)} readOnly={!editable}/>
   </Field>}
   <Field label="Le tue note">
    <textarea rows={1} maxLength={3000} placeholder={editable?'Sensazioni, tecnica, appunti…':'Nessuna nota personale'} value={note} onChange={event=>updateDraft(w,event.target.value)} readOnly={!editable}/>
   </Field>
   {editable&&<>
    <div className="item-actions">
     <button className="btn btn-outline" disabled={!canSave||!draft||saving||!!conflict}><Save size={16}/>{saving?'Salvataggio…':'Salva appunti'}</button>
     <button type="button" className="btn btn-primary" disabled={busy||saving||(availability.unavailable&&!availability.alternative)} onClick={openLog}><Plus size={16}/>{availability.alternative?'Registra alternativa':'Registra allenamento'}</button>
    </div>
    <p className="settings-help personal-weight-help">Registra allenamento per aggiornare storico e record.</p>
    {!canSaveNotes&&<p className="settings-help personal-weight-help">La bozza resta in questa finestra. Torna online per salvarla prima di chiudere.</p>}
    {conflict&&<div className="personal-weight-help">
     <p>Appunti online · {conflict.online?.note||'Nessuna nota'}{conflict.online?.weight!=null&&` · ${kg(conflict.online.weight)} kg`}</p>
     <div className="item-actions">
      <button type="button" className="btn btn-outline" onClick={()=>{setCurrentDraft(null);setConflict(undefined);setNotice(undefined);}}>Usa la versione online</button>
      <button type="button" className="btn btn-primary" disabled={!draft||!canSave} onClick={()=>{
       if(draft)setCurrentDraft({...draft,revision:conflict.online?.revision??conflict.online?.updated_at??null});
       setConflict(undefined);setNotice(undefined);
      }}>Mantieni i miei appunti</button>
     </div>
    </div>}
    {notice?.error
     ?<p className="settings-error personal-weight-help" role="alert">{notice.message}</p>
     :<p className="settings-help personal-weight-help empty:hidden" role="status">{saving?'Salvataggio degli appunti…':draft?'Appunti da salvare.':notesPending?'Appunti salvati sul dispositivo.':notice?.message}</p>}
   </>}
  </form>}
 </article>;
}
