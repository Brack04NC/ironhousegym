import {CalendarClock, TriangleAlert} from 'lucide-react';
import {Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {daysUntilExpiry, expiryStatus, formatMemberExpiryDate, romeDate} from '@/lib/member-expiry';

const deskMessage = 'Per qualsiasi problema, rivolgiti al desk della palestra.';

function expiryNotice(label: string, expiresOn: string | null | undefined, today: string) {
  const status = expiryStatus(expiresOn, today);
  if (!expiresOn || (status !== 'expired' && status !== 'soon')) return null;

  const days = daysUntilExpiry(expiresOn, today);
  const heading = days < 0 ? `${label} scaduto` : days === 0 ? `${label} in scadenza oggi`
    : days === 1 ? `${label} in scadenza domani` : `${label} in scadenza tra ${days} giorni`;
  const colors = status === 'expired' ? 'border-red-400/40 bg-red-950/45 text-red-100'
    : 'border-amber-400/40 bg-amber-950/40 text-amber-100';
  return {label, expiresOn, heading, colors, status};
}

export function MembershipExpiryNotice({expiresOn, today = romeDate()}: {expiresOn?: string | null; today?: string}) {
  const notice = expiryNotice('Abbonamento', expiresOn, today);
  if (!notice) return null;

  return <section aria-label="Avviso abbonamento" className={`mb-4 flex items-start gap-3 rounded-lg border px-4 py-3 ${notice.colors}`}>
    <CalendarClock className="mt-0.5 shrink-0" size={19} aria-hidden="true"/>
    <div>
      <h2 className="text-sm font-semibold">{notice.heading}</h2>
      <p className="mt-1 text-sm">
        Scadenza <time dateTime={notice.expiresOn}>{formatMemberExpiryDate(notice.expiresOn)}</time>.
        {' '}{deskMessage}
      </p>
    </div>
  </section>;
}

export function MembershipExpiryDialog({subscriptionExpiresOn, certificateExpiresOn, today, onDismiss, focusAfterClose}: {
  subscriptionExpiresOn?: string | null;
  certificateExpiresOn?: string | null;
  today: string;
  onDismiss: () => void;
  focusAfterClose: () => HTMLElement | null;
}) {
  const alerts = [
    expiryNotice('Abbonamento', subscriptionExpiresOn, today),
    expiryNotice('Certificato medico', certificateExpiresOn, today),
  ].filter(notice => notice !== null);
  if (alerts.length === 0) return null;

  const expired = alerts.some(notice => notice.status === 'expired');
  const accent = expired ? 'bg-red-200 text-red-950' : 'bg-amber-200 text-amber-950';

  return <Dialog open onOpenChange={open => {if (!open) onDismiss();}}>
    <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      onPointerDownOutside={event => event.preventDefault()}
      onCloseAutoFocus={event => {
        const target = focusAfterClose();
        if (target) {
          event.preventDefault();
          target.focus({preventScroll: true});
        }
      }}>
      <DialogHeader className="items-start text-left">
        <span className={`grid size-12 place-items-center rounded-lg ${accent}`}>
          <TriangleAlert size={25} aria-hidden="true"/>
        </span>
        <DialogTitle>Avviso scadenze</DialogTitle>
        <DialogDescription className="text-base font-medium text-foreground">{deskMessage}</DialogDescription>
      </DialogHeader>
      <ul className="grid gap-3">
        {alerts.map(notice => <li key={notice.label} className={`grid gap-1 rounded-lg border px-4 py-3 ${notice.colors}`}>
          <strong>{notice.heading}</strong>
          <span className="text-sm">Scadenza{' '}<time dateTime={notice.expiresOn}>{formatMemberExpiryDate(notice.expiresOn)}</time></span>
        </li>)}
      </ul>
      <DialogFooter>
        <DialogClose asChild><button type="button" className="btn btn-primary w-full sm:w-auto">Ho capito</button></DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
