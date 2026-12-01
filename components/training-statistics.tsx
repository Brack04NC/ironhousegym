import {trainingMonths, type trainingDays} from '@/lib/gym-progress';

const monthLabel = new Intl.DateTimeFormat('it-IT', {month:'short',year:'numeric',timeZone:'UTC'});
const dayLabel = new Intl.DateTimeFormat('it-IT', {day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});

type Props = {
  days: ReturnType<typeof trainingDays>;
  total: number;
  today: string;
  offline: boolean;
};

export function TrainingStatistics({days,total,today,offline}: Props) {
  const months = trainingMonths(days,today);
  const maxDays = Math.max(1,...months.map(month=>month.days));
  const summary = [
    {label:'Giorni di allenamento',value:days.length,detail:'Con almeno un allenamento registrato'},
    {label:'Questo mese',value:months[months.length-1].days,detail:'Giorni di allenamento'},
    {label:'Registrazioni',value:total,detail:'Tutti i tipi di allenamento'},
  ];

  return <>
    {offline && <p className="training-stats-note">Statistiche basate sui dati disponibili offline.</p>}
    <dl className="stat-grid">
      {summary.map(({label,value,detail}) => <div key={label} className="stat-card">
        <dt className="stat-top"><span>{label.toUpperCase()}</span></dt>
        <dd className="training-summary-value">{value}</dd>
        <dd className="stat-detail">{detail}</dd>
      </div>)}
    </dl>
    {days.length ? <div className="training-stats-grid">
      <section className="panel">
        <div className="panel-title"><h2>Ultimi 6 mesi</h2></div>
        <ul className="training-months">
          {months.map(month => <li key={month.date}>
            <time dateTime={month.date.slice(0,7)}>{monthLabel.format(new Date(month.date))}</time>
            <span className="training-month-bar" aria-hidden="true">
              <span style={{width:`${(month.days/maxDays)*100}%`}} />
            </span>
            <span>{month.days} {month.days===1?'giorno':'giorni'}</span>
          </li>)}
        </ul>
      </section>
      <section className="panel">
        <div className="panel-title"><h2>Ultimi allenamenti</h2></div>
        <ul className="training-days">
          {days.slice(0,10).map(day => <li key={day.date}>
            <time dateTime={day.date}>{dayLabel.format(new Date(day.date))}</time>
            <span>{day.registrations} {day.registrations===1?'registrazione':'registrazioni'}</span>
          </li>)}
        </ul>
      </section>
    </div> : <section className="panel">
      <div className="panel-title"><h2>Storico</h2></div>
      <p className="training-stats-empty">Le statistiche si aggiornano dopo la prima registrazione.</p>
    </section>}
  </>;
}
