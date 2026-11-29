'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BatteryCharging, BatteryLow, BatteryMedium, Eye, EyeOff, Lock, MonitorSmartphone, Pencil, Plus, Trash2, Volume2, VolumeX } from 'lucide-react';
import { Badge, StatusDot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Banner, Card, EmptyState, SkeletonList } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { Modal } from '@/components/ui/overlay';
import { FormDraftNote } from '@/components/ui/save-chip';
import { useToast } from '@/components/ui/toast';
import { Hint } from '@/components/help/hint';
import { useSignOut } from '@/components/shell/console-shell';
import { shortLoc, useViewer } from '@/components/shell/viewer';
import { SettingsHead } from '../settings-ui';
import { ago, api, ApiError, timeOf } from '@/lib/ui/api';
import { formDraftId, useFormDraft } from '@/lib/ui/use-form-draft';
import { playSound, unlockAudio } from '@/lib/ui/sound';
import { useI18n } from '@/lib/i18n/client';
import { cn } from '@/lib/ui/cn';

type Device = {
  id: string;
  name: string;
  locationCode: string;
  enrolledBy: string;
  enrolledAt: string;
  lastSeenAt?: string | null;
  confirmedScreenSignalAt?: string | null;
  printListenerObservedAt?: string;
  soundOn?: boolean | null;
  visible?: boolean | null;
  battery?: number | null;
  charging?: boolean | null;
  signedIn?: string | null;
  status: 'online' | 'offline' | 'never' | 'revoked';
};
/** What the enrol / edit pop-ups keep on this device when closed by mistake (a name and a location — nothing secret). */
type TabletForm = { name: string; locationCode: string };
const hasRecentScreenSignal = (d: Device) => d.status === 'online' && Boolean(d.confirmedScreenSignalAt);

export default function DevicesPage() {
  const { t, lang } = useI18n();
  const { can, locations, locName } = useViewer();
  const toast = useToast();
  const router = useRouter();
  const [devices, setDevices] = useState<Device[]>([]);
  const [here, setHere] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState('');
  const [enrol, setEnrol] = useState(false);
  const [rename, setRename] = useState<Device | null>(null);
  const [remove, setRemove] = useState<Device | null>(null);

  const load = useCallback(() => api<{ devices: Device[]; thisDevice: string | null }>('/api/foodhub/devices').then((d) => { setDevices(d.devices); setHere(d.thisDevice); setLoaded(true); setErr(''); }).catch((e) => setErr(e instanceof Error ? e.message : String(e))), []);
  useEffect(() => { load(); const id = setInterval(load, 15_000); return () => clearInterval(id); }, [load]);

  const byLoc = useMemo(() => locations.map((l) => ({ ...l, devices: devices.filter((d) => d.locationCode === l.code) })).filter((l) => l.devices.length || can('stores:map')), [locations, devices, can]);
  const offline = devices.filter((d) => !hasRecentScreenSignal(d)).length;
  const manage = can('stores:map');

  // "Lock" is a sign-out on this tablet: the same one as the avatar menu, so the person's drafts are cleared too.
  const lockNow = useSignOut('/kitchen/lock');
  async function doRemove(d: Device) {
    setRemove(null);
    try { await api(`/api/foodhub/devices/${d.id}`, { method: 'DELETE' }); toast.success(t('Tablette retirée', 'Tablet removed'), d.name); await load(); if (d.id === here) router.refresh(); }
    catch (e) { if (!(e instanceof ApiError && e.status === 499)) toast.error(e instanceof Error ? e.message : String(e)); }
  }

  return (
    <div>
      <SettingsHead title={t('Tablettes de cuisine', 'Kitchen tablets')} intro={t('Une tablette enregistrée reste connectée un an et montre l’écran NIP au lieu de la connexion par courriel. Elle envoie un signe de vie toutes les 30 secondes : si elle s’éteint, perd le son ou le réseau pendant le service, la surveillance avertit les gérants — comme Uber quand votre tablette est hors ligne.', 'An enrolled tablet stays connected for a year and shows the PIN screen instead of the email sign-in. It checks in every 30 seconds: if it turns off, loses sound or network during service, the watchtower warns the managers — like Uber when your tablet is offline.')}
        right={manage && !here ? <Hint id="devices.enrol"><Button onClick={() => setEnrol(true)} icon={<Plus className="size-4" />}>{t('Enregistrer cet écran', 'Enrol this screen')}</Button></Hint> : undefined} />
      {err && <Banner tone="stop" className="mb-4">{err}</Banner>}
      {here && (
        <Banner tone="info" className="mb-4" action={<div className="flex flex-wrap gap-2"><Hint id="devices.sound"><Button variant="outline" onClick={() => { unlockAudio(); playSound('order'); }} icon={<Volume2 className="size-4" />}>{t('Tester le son', 'Test sound')}</Button></Hint><Button onClick={lockNow} icon={<Lock className="size-4" />}>{t('Verrouiller (écran NIP)', 'Lock (PIN screen)')}</Button></div>}>
          {t('Cet écran est une tablette de cuisine :', 'This screen is a kitchen tablet:')} <strong>{devices.find((d) => d.id === here)?.name ?? '…'}</strong>
        </Banner>
      )}
      {loaded && offline > 0 && <Banner tone="warn" className="mb-4">{offline === 1 ? t('1 tablette sans signal d’écran récent confirmé.', '1 tablet without a confirmed recent screen signal.') : t(`${offline} tablettes sans signal d’écran récent confirmé.`, `${offline} tablets without a confirmed recent screen signal.`)}</Banner>}

      {!loaded && !err && <SkeletonList count={3} />}
      {loaded && devices.length === 0 && (
        <Card><EmptyState icon={<MonitorSmartphone className="size-6" />} title={t('Aucune tablette enregistrée', 'No tablet enrolled')}
          body={t('Ouvrez Food Hub sur la tablette de la cuisine, connectez-vous, puis enregistrez-la ici.', 'Open Food Hub on the kitchen tablet, sign in, then enrol it here.')}
          action={manage && !here ? <Button onClick={() => setEnrol(true)} icon={<Plus className="size-4" />}>{t('Enregistrer cet écran', 'Enrol this screen')}</Button> : undefined} /></Card>
      )}
      {loaded && devices.length > 0 && (
        <div className="space-y-6">
          {byLoc.filter((l) => l.devices.length > 0).map((l) => (
            <section key={l.code}>
              <h2 className="text-heading mb-3 flex items-center gap-2 text-ink">{shortLoc(l.name)}<span className="text-small font-normal text-ink-3">· {l.devices.length === 1 ? t('1 écran', '1 screen') : t(`${l.devices.length} écrans`, `${l.devices.length} screens`)}</span></h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {l.devices.map((d) => <DeviceCard key={d.id} d={d} here={d.id === here} manage={manage} lang={lang} onRename={() => setRename(d)} onRemove={() => setRemove(d)} />)}
              </div>
            </section>
          ))}
          {byLoc.some((l) => l.devices.length === 0) && (
            <p className="text-small text-ink-3">{t('Sans tablette :', 'No tablet yet:')} {byLoc.filter((l) => l.devices.length === 0).map((l) => shortLoc(l.name)).join(', ')}</p>
          )}
        </div>
      )}

      {enrol && <EnrolDialog locations={locations} onClose={() => setEnrol(false)} onDone={async (name) => { setEnrol(false); toast.success(t('Tablette enregistrée', 'Tablet enrolled'), name); await load(); router.refresh(); }} />}
      {rename && <EditDialog d={rename} locations={locations} onClose={() => setRename(null)} onDone={async (name) => { setRename(null); toast.success(t('Tablette modifiée', 'Tablet updated'), name); await load(); }} />}
      {remove && (
        <Modal size="sm" title={t('Retirer cette tablette ?', 'Remove this tablet?')} onClose={() => setRemove(null)}
          footer={<><Button variant="ghost" size="lg" onClick={() => setRemove(null)}>{t('Annuler', 'Cancel')}</Button><Button variant="danger" size="lg" onClick={() => doRemove(remove)}>{t('Retirer', 'Remove')}</Button></>}>
          <p className="text-sm text-ink-2"><strong className="text-ink">{remove.name}</strong> · {shortLoc(locName(remove.locationCode))}. {t('Elle est déconnectée tout de suite et devra être enregistrée de nouveau. Utilisez ceci si une tablette est perdue ou volée.', 'It is signed out at once and must be enrolled again. Use this if a tablet is lost or stolen.')}</p>
        </Modal>
      )}
    </div>
  );
}

function DeviceCard({ d, here, manage, lang, onRename, onRemove }: { d: Device; here: boolean; manage: boolean; lang: 'fr' | 'en'; onRename: () => void; onRemove: () => void }) {
  const { t, loc } = useI18n();
  const online = hasRecentScreenSignal(d);
  const offline = d.status === 'offline';
  const signalTone = online ? 'go' : offline ? 'stop' : 'wait';
  const signalStatus = online ? t('En ligne', 'Online') : offline ? t('Hors ligne', 'Offline') : t('Signal d’écran à confirmer', 'Screen signal to confirm');
  const Battery = d.charging ? BatteryCharging : (d.battery ?? 1) < 0.25 ? BatteryLow : BatteryMedium;
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
        <div className={cn('grid size-10 shrink-0 place-items-center rounded-md', online ? 'bg-go/10 text-go-2' : offline ? 'bg-stop/10 text-stop' : 'bg-raised text-ink-3')}><MonitorSmartphone className="size-5" /></div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 truncate font-bold text-ink">{d.name}{here && <Badge tone="info">{t('cet écran', 'this screen')}</Badge>}</div>
            <div className="text-small mt-0.5 flex flex-wrap items-center gap-x-1.5 text-ink-3">
              <StatusDot tone={signalTone} pulse={online} />
              <span>{signalStatus}</span>
              {offline && d.lastSeenAt && <><span aria-hidden="true">·</span><time dateTime={d.lastSeenAt}>
                {d.confirmedScreenSignalAt ? ago(d.lastSeenAt, lang) : t(`Dernière observation enregistrée ${ago(d.lastSeenAt, lang)}`, `Last recorded observation ${ago(d.lastSeenAt, lang)}`)}
              </time></>}
            </div>
          </div>
        </div>
      </div>
      {d.confirmedScreenSignalAt && <div className="mt-3 flex flex-wrap gap-1.5">
        {d.soundOn === false ? <Badge tone="stop" icon={<VolumeX className="size-3" />}>{t('Son bloqué', 'Sound blocked')}</Badge> : d.soundOn ? <Badge tone="go" icon={<Volume2 className="size-3" />}>{t('Son actif', 'Sound on')}</Badge> : null}
        {d.visible === false && <Badge tone="wait" icon={<EyeOff className="size-3" />}>{t('Écran caché', 'Screen hidden')}</Badge>}
        {d.visible && <Badge icon={<Eye className="size-3" />}>{t('Visible', 'Visible')}</Badge>}
        {typeof d.battery === 'number' && <Badge tone={d.battery < 0.2 && !d.charging ? 'stop' : 'neutral'} icon={<Battery className="size-3" />}>{Math.round(d.battery * 100)} %</Badge>}
        {d.signedIn && <Badge tone="dark">{d.signedIn}</Badge>}
      </div>}
      {d.printListenerObservedAt && (
        <p className="text-small mt-3 text-ink-3">
          {t('Consultation signalée de la file d’impression Android', 'Android print queue read reported')}{' · '}
          <time dateTime={d.printListenerObservedAt}>{timeOf(d.printListenerObservedAt, loc, true)}</time>
        </p>
      )}
      <div className="text-small mt-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-line pt-3 text-ink-3">
        <span>{t('Par', 'By')} {d.enrolledBy} · {new Date(d.enrolledAt).toLocaleDateString(lang === 'fr' ? 'fr-CA' : 'en-CA')}</span>
        {manage && <span className="flex gap-1"><Hint id="devices.edit"><Button variant="ghost" onClick={onRename} icon={<Pencil className="size-4" />}>{t('Modifier', 'Edit')}</Button></Hint><Hint id="devices.remove"><Button variant="ghost" onClick={onRemove} icon={<Trash2 className="size-4" />}>{t('Retirer', 'Remove')}</Button></Hint></span>}
      </div>
    </Card>
  );
}

function EnrolDialog({ locations, onClose, onDone }: { locations: Array<{ code: string; name: string }>; onClose: () => void; onDone: (name: string) => void }) {
  const { t } = useI18n();
  const { viewer } = useViewer();
  const toast = useToast();
  // The name and location typed are kept on this device until "Enrol" succeeds (there is no code or secret in this form).
  const f = useFormDraft<TabletForm>(formDraftId('device-enrol'), viewer.username, { name: '', locationCode: locations[0]?.code ?? '' });
  // A kept location that is no longer one of yours falls back to the first one (what the list shows).
  const code = locations.some((l) => l.code === f.value.locationCode) ? f.value.locationCode : (locations[0]?.code ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  /** X, backdrop, Esc or Cancel: nothing is sent; what was typed waits for the next opening. */
  function close() {
    if (f.dirty) toast.info(t('Gardé — rouvrez pour terminer', 'Kept — reopen to finish'));
    onClose();
  }
  async function go() {
    setBusy(true); setErr('');
    try { unlockAudio(); const r = await api<{ device: Device }>('/api/foodhub/devices', { method: 'POST', json: { name: f.value.name, locationCode: code } }); f.clear(); onDone(r.device.name); }
    catch (e) { if (!(e instanceof ApiError && e.status === 499)) setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <Modal size="sm" title={t('Enregistrer cet écran', 'Enrol this screen')} subtitle={t('Faites-le sur la tablette elle-même.', 'Do this on the tablet itself.')} onClose={close}
      footer={<><Button variant="ghost" size="lg" onClick={close}>{t('Annuler', 'Cancel')}</Button><Button size="lg" loading={busy} disabled={!code} onClick={go}>{t('Enregistrer', 'Enrol')}</Button></>}>
      <FormDraftNote restored={f.restored} onDiscard={f.discard} />
      <div className="grid gap-3">
        <Field label={t('Nom de la tablette', 'Tablet name')}><Input autoFocus value={f.value.name} onChange={(e) => f.set((v) => ({ ...v, name: e.target.value }))} maxLength={60} placeholder={t('Tablette passe — NDG', 'Pass tablet — NDG')} /></Field>
        <Field label={t('Succursale', 'Location')}><Select value={code} onChange={(e) => f.set((v) => ({ ...v, locationCode: e.target.value }))}>{locations.map((l) => <option key={l.code} value={l.code}>{shortLoc(l.name)}</option>)}</Select></Field>
        <p className="text-xs leading-relaxed text-ink-3">{t('Ensuite, les employés de cette succursale déverrouillent l’écran avec leur NIP. Gardez la tablette branchée, le son au maximum et le navigateur ouvert sur Food Hub.', 'Then staff at this location unlock the screen with their PIN. Keep the tablet plugged in, the volume up and the browser open on Food Hub.')}</p>
        {err && <Banner tone="stop">{err}</Banner>}
      </div>
    </Modal>
  );
}

function EditDialog({ d, locations, onClose, onDone }: { d: Device; locations: Array<{ code: string; name: string }>; onClose: () => void; onDone: (name: string) => void }) {
  const { t } = useI18n();
  const { viewer } = useViewer();
  const toast = useToast();
  // One kept draft per tablet: closing by mistake keeps the new name / location until "Save" succeeds.
  const f = useFormDraft<TabletForm>(formDraftId('device', d.id), viewer.username, { name: d.name, locationCode: d.locationCode });
  const code = locations.some((l) => l.code === f.value.locationCode) ? f.value.locationCode : d.locationCode;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  function close() {
    if (f.dirty) toast.info(t('Gardé — rouvrez pour terminer', 'Kept — reopen to finish'));
    onClose();
  }
  async function go() {
    setBusy(true); setErr('');
    try { const r = await api<{ device: Device | null }>(`/api/foodhub/devices/${d.id}`, { method: 'PATCH', json: { name: f.value.name, locationCode: code } }); f.clear(); onDone(r.device?.name ?? f.value.name); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <Modal size="sm" title={t('Modifier la tablette', 'Edit tablet')} onClose={close} footer={<><Button variant="ghost" size="lg" onClick={close}>{t('Annuler', 'Cancel')}</Button><Button size="lg" loading={busy} onClick={go}>{t('Enregistrer', 'Save')}</Button></>}>
      <FormDraftNote restored={f.restored} onDiscard={f.discard} />
      <div className="grid gap-3">
        <Field label={t('Nom', 'Name')}><Input value={f.value.name} onChange={(e) => f.set((v) => ({ ...v, name: e.target.value }))} maxLength={60} /></Field>
        <Field label={t('Succursale', 'Location')}><Select value={code} onChange={(e) => f.set((v) => ({ ...v, locationCode: e.target.value }))}>{locations.map((l) => <option key={l.code} value={l.code}>{shortLoc(l.name)}</option>)}</Select></Field>
        {err && <Banner tone="stop">{err}</Banner>}
      </div>
    </Modal>
  );
}
