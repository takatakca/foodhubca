'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BatteryCharging, BatteryLow, BatteryMedium, Eye, EyeOff, Lock, MonitorSmartphone, Pencil, Plus, Trash2, Volume2, VolumeX } from 'lucide-react';
import { Badge, StatusDot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Banner, Card, SkeletonList } from '@/components/ui/card';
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

type Device = { id: string; name: string; locationCode: string; enrolledBy: string; enrolledAt: string; lastSeenAt?: string | null; soundOn?: boolean | null; visible?: boolean | null; battery?: number | null; charging?: boolean | null; signedIn?: string | null; status: 'online' | 'offline' | 'never' | 'revoked' };
type DeviceList = { devices: Device[]; thisDevice: string | null };
type DeviceRead = { sequence: number; snapshot: DeviceList | null; checkedAt: string | null; failed: boolean };
const POLL_MS = 15_000;

/** What the enrol / edit pop-ups keep on this device when closed by mistake (a name and a location — nothing secret). */
type TabletForm = { name: string; locationCode: string };

export default function DevicesPage() {
  const { t, lang: selectedLang, loc } = useI18n();
  const lang = selectedLang === 'es' ? 'fr' : selectedLang;
  const { can, locations, locName } = useViewer();
  const toast = useToast();
  const router = useRouter();
  const sequence = useRef(0);
  const [read, setRead] = useState<DeviceRead>({ sequence: 0, snapshot: null, checkedAt: null, failed: false });
  const devices = read.snapshot?.devices;
  const here = read.snapshot?.thisDevice;
  const fresh = Boolean(read.snapshot) && !read.failed;
  const [enrol, setEnrol] = useState(false);
  const [enrolCode, setEnrolCode] = useState<string | undefined>(undefined);
  const [rename, setRename] = useState<Device | null>(null);
  const [remove, setRemove] = useState<Device | null>(null);

  const load = useCallback(async () => {
    const request = ++sequence.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 2 * POLL_MS);
    try {
      const snapshot = await api<DeviceList>('/api/foodhub/devices', { signal: controller.signal });
      if (!Array.isArray(snapshot?.devices) || (snapshot.thisDevice !== null && typeof snapshot.thisDevice !== 'string')) {
        throw new Error('Incomplete tablet inventory');
      }
      const checkedAt = new Date().toISOString();
      setRead((prev) => request > prev.sequence ? { sequence: request, snapshot, checkedAt, failed: false } : prev);
    } catch (error) {
      const accessDenied = error instanceof ApiError && (error.status === 401 || error.status === 403);
      setRead((prev) => {
        if (request <= prev.sequence) return prev;
        if (accessDenied) return { sequence: request, snapshot: null, checkedAt: null, failed: true };
        return { ...prev, sequence: request, failed: true };
      });
    } finally {
      window.clearTimeout(timeout);
    }
  }, []);
  useEffect(() => { void load(); const id = setInterval(load, POLL_MS); return () => clearInterval(id); }, [load]);

  const byLoc = useMemo(() => locations.map((l) => ({ ...l, devices: (devices ?? []).filter((d) => d.locationCode === l.code) })), [locations, devices]);
  const offline = devices?.filter((d) => d.status !== 'online').length ?? 0;
  const manage = can('stores:map');
  const pairTitle = t('Jumeler l’application Android', 'Pair the Android app');
  const [pairLocation, setPairLocation] = useState<string | null>(null);
  const pairKitchen = manage && devices && locations.find((l) => l.code === pairLocation);
  if (pairLocation !== null && !pairKitchen) setPairLocation(null);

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
        right={fresh && manage && !here ? <Hint id="devices.enrol"><Button onClick={() => setEnrol(true)} icon={<Plus className="size-4" />}>{t('Enregistrer cet écran', 'Enrol this screen')}</Button></Hint> : undefined} />
      {read.failed && <Banner tone="warn" className="mb-4">
        {read.checkedAt ? <>
          {t('L’état actuel des tablettes est indisponible.', 'Current tablet status is unavailable.')} {t('Dernière lecture réussie', 'Last successful check')} · <time dateTime={read.checkedAt}>{timeOf(read.checkedAt, loc, true)}</time>.
        </> : t('La liste des tablettes est indisponible.', 'The tablet list is unavailable.')} {t('Nouvel essai automatique.', 'Retrying automatically.')}
      </Banner>}
      {here && (
        <Banner tone="info" className="mb-4" action={<div className="flex flex-wrap gap-2"><Hint id="devices.sound"><Button variant="outline" onClick={() => { unlockAudio(); playSound('order'); }} icon={<Volume2 className="size-4" />}>{t('Tester le son', 'Test sound')}</Button></Hint><Button onClick={lockNow} icon={<Lock className="size-4" />}>{t('Verrouiller (écran NIP)', 'Lock (PIN screen)')}</Button></div>}>
          {read.failed ? t('Dernière tablette identifiée sur cet écran', 'Last tablet identified on this screen') : t('Cet écran est une tablette de cuisine :', 'This screen is a kitchen tablet:')} <strong>{devices?.find((d) => d.id === here)?.name ?? '…'}</strong>
        </Banner>
      )}
      {fresh && offline > 0 && <Banner tone="warn" className="mb-4">{offline === 1 ? t('1 tablette hors ligne ou jamais vue.', '1 tablet offline or never seen.') : t(`${offline} tablettes hors ligne ou jamais vues.`, `${offline} tablets offline or never seen.`)}</Banner>}

      {!devices && !read.failed && <SkeletonList count={3} />}
      {fresh && devices && (
        <div className="space-y-6" data-testid="tablets-by-kitchen">
          {byLoc.map((l) => (
            <section key={l.code}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-heading flex items-center gap-2 text-ink">{shortLoc(l.name)}<span className="text-small font-normal text-ink-3">· {l.devices.length === 0 ? t('aucune tablette', 'no tablet') : l.devices.length === 1 ? t('1 écran', '1 screen') : t(`${l.devices.length} écrans`, `${l.devices.length} screens`)}</span></h2>
                {manage && <Button variant="outline" onClick={() => setPairLocation(l.code)} aria-label={`${pairTitle} · ${l.name}`}>{pairTitle}</Button>}
              </div>
              {l.devices.length === 0 ? (
                <Card className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-ink">{t('Aucune tablette enregistrée', 'No tablet enrolled')}</div>
                      <div className="text-small mt-0.5 flex items-center gap-1.5 text-ink-3"><StatusDot tone="neutral" />{t('Jamais connectée · ouvrez cette page sur la tablette de cette cuisine', 'Never connected · open this page on this kitchen’s tablet')}</div>
                    </div>
                    {manage && !here && <Button onClick={() => { setEnrolCode(l.code); setEnrol(true); }} icon={<Plus className="size-4" />}>{t('Enregistrer cet écran ici', 'Enrol this screen here')}</Button>}
                  </div>
                </Card>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {l.devices.map((d) => <DeviceCard key={d.id} d={d} stale={read.failed} here={fresh && d.id === here} manage={manage} lang={lang} onRename={() => setRename(d)} onRemove={() => setRemove(d)} />)}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
      {!fresh && devices && devices.length > 0 && (
        <div className="space-y-6">
          {byLoc.filter((l) => l.devices.length > 0).map((l) => (
            <section key={l.code}>
              <h2 className="text-heading mb-3 text-ink">{shortLoc(l.name)}</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {l.devices.map((d) => <DeviceCard key={d.id} d={d} stale={read.failed} here={false} manage={manage} lang={lang} onRename={() => setRename(d)} onRemove={() => setRemove(d)} />)}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* A failed poll hides the actions, but keep an issued code until expiry. Access loss clears the snapshot and the dialog. */}
      {pairKitchen && <PairDialog key={pairKitchen.code} title={pairTitle} kitchen={pairKitchen} fresh={fresh} onClose={() => setPairLocation(null)} />}
      {enrol && <EnrolDialog locations={locations} initialCode={enrolCode} onClose={() => { setEnrol(false); setEnrolCode(undefined); }} onDone={async (name) => { setEnrol(false); setEnrolCode(undefined); toast.success(t('Tablette enregistrée', 'Tablet enrolled'), name); await load(); router.refresh(); }} />}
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

/** The manager's browser is never enrolled by this action. Keep the one-time code only in the open dialog. */
function PairDialog({ title, kitchen, fresh, onClose }: { title: string; kitchen: { name: string; code: string; address?: string }; fresh: boolean; onClose: () => void }) {
  const { t, loc } = useI18n();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pair, setPair] = useState<{ code: string; expiresAt: string } | null>(null);
  useEffect(() => {
    if (!pair) return;
    const timer = window.setTimeout(onClose, Math.max(0, Date.parse(pair.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [pair, onClose]);

  async function generate() {
    if (!fresh || busy || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ code: string; expiresAt: string; locationCode: string }>('/api/foodhub/devices/pair-code', {
        method: 'POST', json: { locationCode: kitchen.code, name: name.trim() },
      });
      if (result.locationCode !== kitchen.code || !/^[A-Z2-9]{8}$/.test(result.code) || !(Date.parse(result.expiresAt) > Date.now())) {
        throw new Error(t('Code indisponible. Vérifiez la cuisine et réessayez.', 'Code unavailable. Check the kitchen and try again.'));
      }
      setPair({ code: result.code, expiresAt: result.expiresAt });
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 499)) setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }
  return (
    <Modal size="sm" title={title} onClose={onClose}
      footer={<>
        <Button variant="ghost" size="lg" onClick={onClose}>{pair ? t('Fermer', 'Close') : t('Annuler', 'Cancel')}</Button>
        {!pair && <Button size="lg" loading={busy} disabled={!fresh || !name.trim()} onClick={generate}>{t('Créer le code', 'Create code')}</Button>}
      </>}>
      <div className="grid gap-3">
        <p><strong>{kitchen.name}</strong> · {kitchen.code}{kitchen.address && <span className="block text-small text-ink-2">{kitchen.address}</span>}</p>
        {pair ? <div role="status" className="grid gap-3">
          <p>{t('Sur la tablette', 'On the tablet')} <strong>{name.trim()}</strong>, {t('ouvrez FoodHub → Réglages → Code tablette et saisissez ce code.', 'open FoodHub → Settings → Tablet code and enter this code.')}</p>
          <code className="rounded-md bg-sunken p-3 text-center text-2xl font-bold tracking-widest text-ink">{pair.code}</code>
          <p>{t('Usage unique. Expire à', 'Single use. Expires at')} <time dateTime={pair.expiresAt}>{timeOf(pair.expiresAt, loc, true)}</time>.</p>
          <p>{t('Vérifiez ensuite que la tablette apparaît en ligne dans cette cuisine.', 'Then check that the tablet appears online in this kitchen.')}</p>
        </div> : <>
          <Field label={t('Nom de la tablette', 'Tablet name')} required><Input maxLength={60} value={name} disabled={busy} onChange={(e) => setName(e.target.value)} /></Field>
          <p className="text-small text-ink-2">{t('Vérifiez la cuisine et ouvrez Réglages → Code tablette dans l’application. Le code de 8 caractères est valable 15 minutes pour une seule tablette. Pour l’écran NIP, utilisez « Enregistrer cet écran ».', 'Check the kitchen and open Settings → Tablet code in the app. The 8-character code is valid for 15 minutes for one tablet. For the PIN screen, use “Enrol this screen”.')}</p>
          {!fresh && <Banner tone="warn">{t('Vérification des tablettes en cours. Patientez avant de créer le code.', 'Checking tablet status. Wait before creating a code.')}</Banner>}
          {error && <Banner tone="stop">{error}</Banner>}
        </>}
      </div>
    </Modal>
  );
}

function DeviceCard({ d, stale, here, manage, lang, onRename, onRemove }: { d: Device; stale: boolean; here: boolean; manage: boolean; lang: 'fr' | 'en'; onRename: () => void; onRemove: () => void }) {
  const { t, loc } = useI18n();
  const online = !stale && d.status === 'online';
  const tone = stale ? 'neutral' : online ? 'go' : 'stop';
  const Battery = d.charging ? BatteryCharging : (d.battery ?? 1) < 0.25 ? BatteryLow : BatteryMedium;
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className={cn('grid size-10 shrink-0 place-items-center rounded-md', stale ? 'bg-sunken text-ink-3' : online ? 'bg-go/10 text-go-2' : 'bg-stop/10 text-stop')}><MonitorSmartphone className="size-5" /></div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 truncate font-bold text-ink">{d.name}{here && <Badge tone="info">{t('cet écran', 'this screen')}</Badge>}</div>
            <div className="text-small mt-0.5 flex items-center gap-1.5 text-ink-3"><StatusDot tone={tone} pulse={online} />{stale ? t('État non vérifié', 'Status unverified') : online ? t('En ligne', 'Online') : d.status === 'never' ? t('Jamais vue', 'Never seen') : `${t('Hors ligne', 'Offline')} · ${ago(d.lastSeenAt, lang)}`}</div>
          </div>
        </div>
      </div>
      {online && <div className="mt-3 flex flex-wrap gap-1.5">
        {d.soundOn === false ? <Badge tone="stop" icon={<VolumeX className="size-3" />}>{t('Son bloqué', 'Sound blocked')}</Badge> : d.soundOn ? <Badge tone="go" icon={<Volume2 className="size-3" />}>{t('Son actif', 'Sound on')}</Badge> : null}
        {d.visible === false && <Badge tone="wait" icon={<EyeOff className="size-3" />}>{t('Écran caché', 'Screen hidden')}</Badge>}
        {d.visible && <Badge icon={<Eye className="size-3" />}>{t('Visible', 'Visible')}</Badge>}
        {typeof d.battery === 'number' && <Badge tone={d.battery < 0.2 && !d.charging ? 'stop' : 'neutral'} icon={<Battery className="size-3" />}>{Math.round(d.battery * 100)} %</Badge>}
        {d.signedIn && <Badge tone="dark">{d.signedIn}</Badge>}
      </div>}
      {!online && d.lastSeenAt && (
        <div className="text-small mt-3 text-ink-2">
          <p>{t('Dernier signal', 'Last heartbeat')} · <time dateTime={d.lastSeenAt}>{timeOf(d.lastSeenAt, loc, true)}</time></p>
          <p>{[
            d.soundOn == null ? null : d.soundOn ? t('son actif', 'sound on') : t('son bloqué', 'sound blocked'),
            d.visible == null ? null : d.visible ? t('écran visible', 'screen visible') : t('écran caché', 'screen hidden'),
            typeof d.battery === 'number' ? t(`batterie à ${Math.round(d.battery * 100)} %`, `battery at ${Math.round(d.battery * 100)}%`) : null,
            d.charging ? t('en charge', 'charging') : null,
            d.signedIn ? t(`session de ${d.signedIn}`, `${d.signedIn} signed in`) : null,
          ].filter(Boolean).join(' · ')}</p>
        </div>
      )}
      <div className="text-small mt-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-line pt-3 text-ink-3">
        <span>{t('Par', 'By')} {d.enrolledBy} · {new Date(d.enrolledAt).toLocaleDateString(lang === 'fr' ? 'fr-CA' : 'en-CA')}</span>
        {manage && <span className="flex gap-1"><Hint id="devices.edit"><Button variant="ghost" onClick={onRename} icon={<Pencil className="size-4" />}>{t('Modifier', 'Edit')}</Button></Hint><Hint id="devices.remove"><Button variant="ghost" onClick={onRemove} icon={<Trash2 className="size-4" />}>{t('Retirer', 'Remove')}</Button></Hint></span>}
      </div>
    </Card>
  );
}

function EnrolDialog({ locations, initialCode, onClose, onDone }: { locations: Array<{ code: string; name: string }>; initialCode?: string; onClose: () => void; onDone: (name: string) => void }) {
  const { t } = useI18n();
  const { viewer } = useViewer();
  const toast = useToast();
  // The name and location typed are kept on this device until "Enrol" succeeds (there is no code or secret in this form).
  const f = useFormDraft<TabletForm>(formDraftId('device-enrol'), viewer.username, { name: '', locationCode: initialCode && locations.some((l) => l.code === initialCode) ? initialCode : (locations[0]?.code ?? '') });
  // A kept location that is no longer one of yours falls back to the first one (what the list shows).
  const code = initialCode && locations.some((l) => l.code === initialCode) ? initialCode : locations.some((l) => l.code === f.value.locationCode) ? f.value.locationCode : (locations[0]?.code ?? '');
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
