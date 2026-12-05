'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChevronRight, Link2, Lock, Pencil, Plus, Radar, ShieldCheck, Trash2 } from 'lucide-react';
import { Badge, PlatformMark, PlatformTag, platformOf } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { Banner, Card, CardHeader, EmptyState, PageHeader } from '@/components/ui/card';
import { Field, Input, Select, Switch } from '@/components/ui/form';
import { Modal } from '@/components/ui/overlay';
import { Table, Td, Th, Tr } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { FormDraftNote } from '@/components/ui/save-chip';
import { Hint } from '@/components/help/hint';
import { ExtraBrandPriceNotice, useExtraBrandPriceConfirm } from '@/components/billing/extra-brand-price';
import { shortLoc, useViewer } from '@/components/shell/viewer';
import { StoresTabs } from '../stores-tabs';
import { StoreStatus } from '@/components/stores/store-status';
import { storeStatusEvidence } from '@/lib/foodhub/store-availability/status-evidence';
import { api, ApiError } from '@/lib/ui/api';
import { formDraftId, useFormDraft } from '@/lib/ui/use-form-draft';
import { useI18n } from '@/lib/i18n/client';
import { countEn, countFr, enWord, frWord } from '@/lib/ui/count-label';
import type { ChannelStore } from '@/lib/foodhub/types';

type Form = { id?: string; explicitDestination?: true; channel: string; channelStoreId: string; brandName: string; locationCode: string; cloverMerchantId: string; destinationCloverLocation?: string; uberAddressEvidence?: string; autoAccept: boolean; doNotTouch: boolean; platformStoreId?: string; menuLocked?: boolean; menuLockedReason?: string };
/** Whether Food Hub may change this store's menu (menu/lock.ts): built-in and environment locks cannot be lifted here. */
type MenuLock = { locked: boolean; source?: 'built_in' | 'env' | 'store'; reason?: string; reasonFr?: string };
type StoreRow = ChannelStore & { menuLock?: MenuLock; removalVersion?: string };
/** The link form being shown: its draft id (one per store, per discovered Uber store, or 'new') and starting values. */
type OpenForm = { draftId: string; initial: Form; sourceLocation?: string; lock?: MenuLock };
type OrderManager = 'foodhub' | 'pending' | 'other' | 'unknown';
type UberSuggestion = { id: string; name: string; address?: string; suggestedBrand?: string; suggestedLocation?: string; suggestedClover?: string; confirmedByPlatform?: boolean; orderManager?: OrderManager };
type Pick = { storeId: string; name: string; address?: string; brandName: string; locationCode: string; cloverMerchantId: string; confirmedByPlatform: boolean; orderManager?: OrderManager; include: boolean };
type CloverMerchant = { id: string; name: string | null; isDefault: boolean };
type UberResult = { ok: boolean; message: string; orderManager?: OrderManager | null; disconnected?: boolean; mappingConflict?: boolean };
type Known = import('@/lib/foodhub/known-stores').KnownStore;

export function MappingView() {
  const { t } = useI18n();
  const { locations, brands, locName } = useViewer();
  const params = useSearchParams();
  const toast = useToast();
  const confirm = useConfirm();
  const checkPrice = useExtraBrandPriceConfirm();
  const [stores, setStores] = useState<StoreRow[] | null>(null);
  const [form, setForm] = useState<OpenForm | null>(null);
  /** Stores disconnected less than 6 s ago: hidden, and only removed on the server once "Undo" is no longer offered. */
  const [leaving, setLeaving] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const uberConnectionBusy = useRef(false);
  const [uberConnectionAction, setUberConnectionAction] = useState<'activate' | 'check' | 'enable' | `disconnect:${string}` | null>(null);
  const uberConnectionWorking = uberConnectionAction !== null;
  const [discovered, setDiscovered] = useState<UberSuggestion[]>([]);
  const [connectId, setConnectId] = useState('');
  const [connectActive, setConnectActive] = useState(false);
  const connectRequest = useRef(0);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [results, setResults] = useState<Record<string, UberResult>>({});
  const [cloverMerchants, setCloverMerchants] = useState<CloverMerchant[]>([]);
  const [checks, setChecks] = useState<Record<string, UberResult & { integrationEnabled?: boolean | null }>>({});
  const [known, setKnown] = useState<Array<Known & { brandName: string; locationCode: string }>>([]);

  const [knownUnavailable, setKnownUnavailable] = useState(false);
  const knownRequest = useRef(0);

  const load = useCallback(() => {
    const request = ++knownRequest.current;
    api<{ stores: Known[]; evidenceVersion?: number }>('/api/foodhub/stores/known').then((d) => {
      if (request !== knownRequest.current) return;
      // After a server rollback the older response labels historical suggestions as confirmed.
      const current = d.evidenceVersion === 1;
      setKnown(current ? d.stores.map((k) => ({ ...k, brandName: k.suggestedBrand ?? '', locationCode: k.suggestedLocation ?? '' })) : []);
      setKnownUnavailable(!current);
    }).catch(() => {
      if (request !== knownRequest.current) return;
      setKnown([]);
      setKnownUnavailable(true);
    });
    return api<{ stores: StoreRow[] }>('/api/foodhub/stores').then((d) => setStores(d.stores)).catch((e) => toast.error(e.message));
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const request = ++connectRequest.current;
    const err = params.get('uber_error');
    if (err) toast.error('Uber Eats', err);
    const id = params.get('uber_connect');
    if (!id) return;
    setConnectId(id);
    setConnectActive(false);
    setPicks([]);
    setResults({});
    setCloverMerchants([]);
    let current = true;
    api<{ stores: UberSuggestion[]; evidenceVersion?: number; error: string | null; active: boolean; cloverMerchants?: CloverMerchant[] }>(`/api/foodhub/uber-connect/session?id=${id}`)
      .then((d) => {
        if (!current || connectRequest.current !== request) return;
        if (d.error) toast.error(d.error);
        setConnectActive(d.active === true);
        setCloverMerchants(d.cloverMerchants ?? []);
        setPicks(d.stores.map((x) => {
          const matched = d.evidenceVersion === 1 && x.confirmedByPlatform === true;
          return { storeId: x.id, name: x.name, address: x.address, brandName: x.suggestedBrand || '', locationCode: matched ? x.suggestedLocation || '' : '', cloverMerchantId: matched ? x.suggestedClover || '' : '', confirmedByPlatform: matched, orderManager: x.orderManager, include: Boolean(matched && x.suggestedBrand && x.suggestedLocation) };
        }));
      })
      .catch((e) => { if (current) toast.error(e.message); });
    return () => { current = false; };
  }, [params, toast]);

  const blank = (): Form => ({ channel: '', channelStoreId: '', explicitDestination: true, brandName: '', locationCode: '', cloverMerchantId: '', autoAccept: true, doNotTouch: false });

  /**
   * Disconnect without an "are you sure?": the row goes away at once with 6 s to take it back, and the store is only
   * removed on the server when that window closes (until then its orders keep flowing as before).
   */
  function remove(s: StoreRow) {
    const name = `${s.brandName} · ${platformOf(s.channel).label} · ${locName(s.locationCode)}`;
    const version = s.removalVersion;
    if (!version) {
      toast.warn(t('Retrait indisponible sur cette version', 'Disconnect unavailable on this version'),
        t('Rechargez la page lorsque la mise à jour de Food Hub sera en ligne.', 'Reload this page once the Food Hub update is online.'));
      return;
    }
    const back = () => setLeaving((l) => l.filter((x) => x !== s.id));
    setLeaving((l) => [...l, s.id]);
    toast.undo(t(`Débranchement prévu · ${name}`, `Disconnect pending · ${name}`), back, {
      body: t('Après le retrait, les commandes de ce magasin arriveront sans cuisine ni caisse Clover attitrée.', 'After disconnection, orders from this store will have no assigned kitchen or Clover register.'),
      onCommit: async () => {
        try {
          await api(`/api/foodhub/stores/remove?id=${encodeURIComponent(s.id)}`, {
            method: 'DELETE', headers: { 'If-Match': `"${version}"` }, keepalive: true,
          });
          setStores((all) => all && all.filter((x) => x.id !== s.id));
          toast.success(t(`${name} débranché`, `${name} disconnected`));
        } catch (e) {
          if (e instanceof ApiError && e.body.code === 'mapping_changed') {
            toast.warn(t('La liaison a changé', 'The store mapping changed'),
              t('Vérifiez la cuisine et la caisse dans la fiche actualisée avant de la débrancher.', 'Review the kitchen and register on the updated store before disconnecting it.'));
          } else if (e instanceof ApiError && e.status === 404) {
            toast.error(t('Retrait indisponible sur cette version', 'Disconnect unavailable on this version'),
              t('La version du serveur a changé. Rechargez la liste avant de réessayer.', 'The server version changed. Reload the list before trying again.'));
          } else if (!(e instanceof ApiError && e.status === 499)) {
            toast.error(t(`Retrait non confirmé · ${name}`, `Disconnect unconfirmed · ${name}`), e instanceof Error ? e.message : String(e));
          }
        } finally {
          await load();
          back();
        }
      },
    });
  }
  async function discover() {
    setBusy('discover');
    setDiscovered([]);
    try {
      const d = await api<{ stores: UberSuggestion[]; evidenceVersion?: number }>('/api/foodhub/stores/discover', { method: 'POST', json: { channel: 'uber_eats' } });
      setDiscovered(d.stores.map((store) => d.evidenceVersion === 1 ? store : { id: store.id, name: store.name, address: store.address }));
      if (!d.stores.length) toast.info(t('Uber n’a renvoyé aucun magasin.', 'Uber returned no store.'));
    }
    catch (e) {
      if (e instanceof ApiError && e.body.code === 'incomplete_uber_store_list') {
        toast.error(t('Liste de magasins Uber incomplète', 'Incomplete Uber store list'), t('Relancez la découverte avant de choisir une cuisine.', 'Run discovery again before choosing a kitchen.'));
      } else {
        toast.error(e instanceof Error ? e.message : String(e));
      }
    } finally { setBusy(''); }
  }

  function activationMovesKitchen(pick: Pick) {
    return stores?.some((store) => store.channel === 'uber_eats' && store.channelStoreId === pick.storeId && store.locationCode !== pick.locationCode) ?? false;
  }

  async function activate() {
    if (uberConnectionBusy.current || !connectActive) return;
    const request = connectRequest.current;
    const chosen = picks.filter((p) => p.include);
    if (chosen.some((p) => !p.brandName || !p.locationCode)) { toast.warn(t('Choisissez une marque et une cuisine pour chaque magasin coché.', 'Pick a brand and a kitchen for every selected store.')); return; }
    if (chosen.some((p) => activationMovesKitchen(p) && !p.cloverMerchantId)) {
      toast.warn(t('Choisissez le marchand Clover de destination pour chaque magasin qui change de cuisine.', 'Choose the destination Clover merchant for each store moving to another kitchen.'));
      return;
    }
    const confirmed = await checkPrice(chosen.map((p) => ({ brandName: p.brandName, channel: 'uber_eats', merchantId: p.cloverMerchantId })));
    if (!confirmed || uberConnectionBusy.current || connectRequest.current !== request) return;
    uberConnectionBusy.current = true;
    setUberConnectionAction('activate');
    try {
      const d = await api<{ results: Array<{ storeId: string } & UberResult> }>('/api/foodhub/uber-connect/activate', { method: 'POST', json: { id: connectId, stores: chosen.map((p) => ({ storeId: p.storeId, brandName: p.brandName, locationCode: p.locationCode, cloverMerchantId: p.cloverMerchantId || undefined })) } });
      if (connectRequest.current !== request) return;
      setResults((all) => ({ ...all, ...Object.fromEntries(d.results.map((r) => [r.storeId, r])) }));
      const okN = d.results.filter((r) => r.ok).length;
      const elsewhere = d.results.filter((r) => r.orderManager === 'other').length;
      if (okN === d.results.length && !elsewhere) toast.success(t(`${okN}/${d.results.length} ${frWord(d.results.length, 'magasin Uber activé', 'magasins Uber activés')}`, `${okN}/${d.results.length} Uber ${enWord(d.results.length, 'store')} activated`));
      else toast.warn(t(`${okN}/${d.results.length} ${frWord(okN, 'activé', 'activés')}${elsewhere ? ` — ${elsewhere} encore chez UrbanPiper` : ''}`, `${okN}/${d.results.length} activated${elsewhere ? ` — ${elsewhere} still on UrbanPiper` : ''}`), t('Le détail est sous chaque magasin.', 'Details are under each store.'));
      window.history.replaceState(null, '', '/stores/mapping');
      load();
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); } finally {
      uberConnectionBusy.current = false;
      setUberConnectionAction(null);
    }
  }

  /** "Disconnect from Uber": DELETE pos_data for one store (offboarding), with the merchant login of this session. */
  async function disconnect(p: Pick) {
    if (uberConnectionBusy.current || !connectActive) return;
    const request = connectRequest.current;
    const yes = await confirm({
      title: t(`Débrancher ${p.name} d’Uber ?`, `Disconnect ${p.name} from Uber?`), tone: 'danger', confirmLabel: t('Débrancher', 'Disconnect'),
      body: t('Uber cessera d’envoyer les commandes et les appels de menu de ce magasin à Food Hub. Pour le rebrancher, il faudra une nouvelle activation.', 'Uber stops sending this store’s orders and menu calls to Food Hub. Linking it again needs a new activation.'),
    });
    if (!yes || uberConnectionBusy.current || connectRequest.current !== request) return;
    uberConnectionBusy.current = true;
    setUberConnectionAction(`disconnect:${p.storeId}`);
    try {
      const d = await api<{ message: string; mappingConflict?: boolean }>('/api/foodhub/uber-connect/disconnect', { method: 'POST', json: { id: connectId, storeId: p.storeId } });
      if (connectRequest.current !== request) return;
      const message = d.mappingConflict
        ? t('Uber a accepté le débranchement. Vérifiez la liaison enregistrée dans Food Hub.', 'Uber accepted the disconnect. Review the saved Food Hub link.')
        : d.message;
      setResults((all) => ({ ...all, [p.storeId]: { ok: true, message, disconnected: true, mappingConflict: d.mappingConflict } }));
      setPicks((all) => all.map((x) => (x.storeId === p.storeId ? { ...x, orderManager: 'unknown', include: false } : x)));
      const before = stores?.find((s) => s.channel === 'uber_eats' && s.channelStoreId === p.storeId);
      if (before) setChecks((all) => ({
        ...all, [before.id]: { ok: true, orderManager: 'unknown', integrationEnabled: null, message },
      }));
      if (d.mappingConflict) toast.warn(message, p.name);
      else toast.success(t('Débranché d’Uber', 'Disconnected from Uber'), p.name);
      load();
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); } finally {
      uberConnectionBusy.current = false;
      setUberConnectionAction(null);
    }
  }

  /** "Check with Uber": who receives each store's orders now; enable = also switch the order webhooks on where off. */
  async function checkUber(enable = false) {
    if (uberConnectionBusy.current) return;
    uberConnectionBusy.current = true;
    setUberConnectionAction(enable ? 'enable' : 'check');
    try {
      const d = await api<{ rows: Array<{ storeId: string; integrationEnabled: boolean | null } & UberResult> }>('/api/foodhub/uber-connect/check', { method: 'POST', json: { enable } });
      setChecks(Object.fromEntries(d.rows.map((r) => [r.storeId, r])));
      const mine = d.rows.filter((r) => r.orderManager === 'foodhub').length;
      toast.info(t(`${mine}/${d.rows.length} ${frWord(d.rows.length, 'magasin', 'magasins')} Uber ${frWord(mine, 'envoie ses', 'envoient leurs')} commandes à Food Hub`, `${mine}/${d.rows.length} Uber ${enWord(d.rows.length, 'store')} send their orders to Food Hub`));
      load();
    } catch (e) { if (!(e instanceof ApiError && e.status === 499)) toast.error(e instanceof Error ? e.message : String(e)); } finally {
      uberConnectionBusy.current = false;
      setUberConnectionAction(null);
    }
  }

  async function linkKnown(k: Known & { brandName: string; locationCode: string }) {
    if (!k.brandName || !k.locationCode) { toast.warn(t('Choisissez la marque et la cuisine.', 'Pick the brand and the kitchen.')); return; }
    if (!(await checkPrice({ brandName: k.brandName, channel: k.channel }))) return;
    setBusy(`known-${k.storeId}`);
    try { await api('/api/foodhub/stores/create', { method: 'POST', json: { channel: k.channel, channelStoreId: k.storeId, brandName: k.brandName, locationCode: k.locationCode, autoAccept: true } }); toast.success(t(`${k.name} relié`, `${k.name} linked`)); load(); }
    catch (e) { if (!(e instanceof ApiError && e.status === 499)) toast.error(e instanceof Error ? e.message : String(e)); } finally { setBusy(''); }
  }
  /** "Tout relier": every row with a brand and a kitchen, one after the other (each brand's extra price is confirmed first). */
  async function linkAllKnown() {
    const ready = known.filter((k) => !k.mapped && k.brandName && k.locationCode) as Array<Known & { brandName: string; locationCode: string }>;
    if (!ready.length) { toast.warn(t('Choisissez la marque et la cuisine.', 'Pick the brand and the kitchen.')); return; }
    setBusy('known-all');
    let ok = 0;
    try {
      for (const k of ready) {
        if (!(await checkPrice({ brandName: k.brandName, channel: k.channel }))) continue;
        try { await api('/api/foodhub/stores/create', { method: 'POST', json: { channel: k.channel, channelStoreId: k.storeId, brandName: k.brandName, locationCode: k.locationCode, autoAccept: true } }); ok++; }
        catch (e) { if (e instanceof ApiError && e.status === 499) break; toast.error(k.name, e instanceof Error ? e.message : String(e)); }
      }
      if (ok) toast.success(t(`${countFr(ok, 'magasin relié', 'magasins reliés')}`, `${countEn(ok, 'store')} linked`));
      load();
    } finally { setBusy(''); }
  }
  function editStore(store: StoreRow, locationCode = store.locationCode) {
    const moving = locationCode !== store.locationCode;
    setForm({
      draftId: formDraftId('store-link', moving ? `${store.id}:move:${locationCode}` : store.id),
      sourceLocation: store.locationCode,
      lock: store.menuLock,
      initial: {
        id: store.id, channel: store.channel, channelStoreId: store.channelStoreId, brandName: store.brandName, locationCode,
        cloverMerchantId: moving ? '' : store.cloverMerchantId ?? '', autoAccept: store.autoAccept,
        doNotTouch: store.meta?.doNotTouch === true,
        platformStoreId: typeof store.meta?.platformStoreId === 'string' ? store.meta.platformStoreId : '',
        menuLocked: Boolean(store.menuLock?.locked),
        menuLockedReason: typeof store.meta?.menuLockedReason === 'string' ? store.meta.menuLockedReason : '',
      },
    });
  }
  function openDiscovered(store: UberSuggestion) {
    const existing = stores?.find((row) => row.channel === 'uber_eats' && row.channelStoreId === store.id);
    if (existing) { editStore(existing); return; }
    setForm({
      draftId: formDraftId('store-link', `uber-${store.id}`),
      initial: { ...blank(), channel: 'uber_eats', channelStoreId: store.id, brandName: store.suggestedBrand ?? '', locationCode: store.confirmedByPlatform ? store.suggestedLocation ?? '' : '', cloverMerchantId: '', uberAddressEvidence: JSON.stringify([store.id, store.address ?? null, store.confirmedByPlatform ? store.suggestedLocation ?? null : null]) },
    });
  }

  function moveKnown(k: Known) {
    const store = stores?.find((s) => s.id === k.mapped?.id);
    if (store) editStore(store, k.confirmedByPlatform && k.expectedLocation ? k.expectedLocation : store.locationCode);
  }
  const unlinked = known.filter((k) => !k.mapped);
  const kitchenReviews = known.filter((k) => k.locationMismatch || k.historicalLocationMismatch);
  const unresolved = known.filter((k) => k.mapped && k.address && !k.confirmedByPlatform && !k.historicalLocationMismatch);
  const shown = (stores ?? []).filter((s) => !leaving.includes(s.id));

  return (
    <div>
      <PageHeader title={t('Restaurants', 'Restaurants')} tabs={<StoresTabs className="mb-0" />} subtitle={t('Reliez chaque magasin de chaque plateforme à une marque, une cuisine et une caisse Clover.', 'Link every platform store to a brand, a kitchen and a Clover register.')}
        right={<><Hint id="mapping.uber"><a href="/api/foodhub/uber-connect/start" className={buttonClass('brand', 'md')}><Link2 className="size-4" />{t('Brancher Uber Eats', 'Connect Uber Eats')}</a></Hint><Hint id="mapping.add"><Button variant="outline" onClick={() => setForm({ draftId: formDraftId('store-link'), initial: blank() })} icon={<Plus className="size-4" />}>{t('Ajouter un magasin', 'Add a store')}</Button></Hint></>} />

      {connectId && picks.length > 0 && (
        <Card className="mb-5 border-uber/40">
          <CardHeader icon={<PlatformMark channel="uber_eats" size="sm" />} title={t(`Magasins de votre compte Uber Eats (${picks.length})`, `Stores on your Uber Eats account (${picks.length})`)} subtitle={t('La marque vient du nom Uber. La cuisine et sa caisse sont proposées quand l’adresse reçue correspond à une seule cuisine active. Vérifiez chaque magasin avant de l’activer.', 'The brand comes from the Uber name. A kitchen and register are suggested when the supplied address matches one active kitchen. Review each store before activating it.')}
            right={<Hint id="mapping.activate"><Button variant="brand" loading={uberConnectionAction === 'activate'} disabled={uberConnectionWorking || !connectActive || !picks.some((p) => p.include)} onClick={activate}>{t('Activer et relier', 'Activate & link')}</Button></Hint>} />
          <Table cards>
            <thead><tr><Th><span className="sr-only">{t('Choisir', 'Pick')}</span></Th><Th>{t('Magasin Uber', 'Uber store')}</Th><Th>{t('Marque', 'Brand')}</Th><Th>{t('Cuisine', 'Kitchen')}</Th><Th>Clover</Th><Th>{t('Commandes vont à', 'Orders go to')}</Th><Th><span className="sr-only">{t('Résultat', 'Result')}</span></Th></tr></thead>
            <tbody>{picks.map((p, i) => {
              const upd = (patch: Partial<Pick>) => setPicks((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              const r = results[p.storeId];
              return (<Fragment key={p.storeId}>
                <Tr>
                  <Td label={t('Activer', 'Activate')}><input type="checkbox" className="size-5" aria-label={t(`Activer ${p.name}`, `Activate ${p.name}`)} checked={p.include} onChange={(e) => upd({ include: e.target.checked })} /></Td>
                  <Td primary><div className="font-semibold">{p.name}</div><UberAddress address={p.address} confirmedByPlatform={p.confirmedByPlatform} /></Td>
                  <Td label={t('Marque', 'Brand')}><Select selectSize="sm" aria-label={t(`Marque de ${p.name}`, `${p.name} brand`)} value={p.brandName} onChange={(e) => upd({ brandName: e.target.value })}><option value="">—</option>{brands.map((b) => <option key={b}>{b}</option>)}</Select></Td>
                  <Td label={t('Cuisine', 'Kitchen')}><Select selectSize="sm" aria-label={t(`Cuisine de ${p.name}`, `${p.name} kitchen`)} value={p.locationCode} onChange={(e) => upd({ locationCode: e.target.value, cloverMerchantId: '' })}><option value="">—</option>{locations.map((l) => <option key={l.code} value={l.code}>{shortLoc(l.name)}</option>)}</Select></Td>
                  <Td label="Clover"><Select selectSize="sm" value={p.cloverMerchantId} onChange={(e) => upd({ cloverMerchantId: e.target.value })} aria-label="Clover"><option value="">{activationMovesKitchen(p) ? t('Choisir la caisse de destination', 'Choose the destination register') : t('par défaut', 'default')}</option>{cloverMerchants.map((m) => <option key={m.id} value={m.id}>{m.name ? `${m.name} · ${m.id}` : m.id}{m.isDefault ? t(' (défaut)', ' (default)') : ''}</option>)}</Select></Td>
                  <Td label={t('Commandes vont à', 'Orders go to')}><ManagerBadge value={r?.orderManager ?? p.orderManager} /></Td>
                  <Td>{r?.disconnected
                    ? <Badge tone={r.mappingConflict ? 'wait' : 'neutral'} title={r.message}>{r.mappingConflict ? t('Liaison à vérifier', 'Review link') : t('Débranché', 'Disconnected')}</Badge>
                    : r && <Badge tone={r.ok ? (r.orderManager === 'other' ? 'wait' : 'go') : 'stop'} title={r.message}>{r.ok ? t('activé', 'activated') : t('échec', 'failed')}</Badge>}
                    {((r?.orderManager ?? p.orderManager) === 'foodhub' || (r?.orderManager ?? p.orderManager) === 'pending') && (
                      <Button variant="ghost" size="sm" className="text-stop" loading={uberConnectionAction === `disconnect:${p.storeId}`} disabled={uberConnectionWorking || !connectActive} onClick={() => disconnect(p)}>{t('Débrancher d’Uber', 'Disconnect from Uber')}</Button>
                    )}</Td>
                </Tr>
                {r && <tr><td colSpan={7} className={`px-4 pb-3 text-small ${r.ok ? 'text-ink-2' : 'text-stop-2'}`}>{r.message}</td></tr>}
              </Fragment>);
            })}</tbody>
          </Table>
        </Card>
      )}

      {knownUnavailable && <Banner tone="warn" className="mb-5">{t('Les adresses Uber sont indisponibles. Actualisez la page pour reprendre la vérification.', 'Uber address records are unavailable. Refresh the page to check again.')}</Banner>}

      {unresolved.length > 0 && (
        <Banner tone="warn" className="mb-5">
          <strong>{t('Adresses Uber à rapprocher', 'Uber addresses to match')}</strong>
          <ul>{unresolved.map((store) => <li key={store.storeId}>{store.name} · {store.address}</li>)}</ul>
        </Banner>
      )}

      {kitchenReviews.length > 0 && (
        <Banner tone="warn" className="mb-5">
          <strong>{t(`Cuisines à rapprocher pour ${countFr(kitchenReviews.length, 'magasin Uber', 'magasins Uber')}`, `Reconcile kitchen records for ${countEn(kitchenReviews.length, 'Uber store')}`)}</strong>
          <ul className="mt-2 space-y-1.5">{kitchenReviews.map((k) => (
            <li key={k.storeId} className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-ink">{k.name}</span><span className="font-mono text-micro text-ink-3">{k.storeId}</span>
              <span>{t('Cuisine actuelle', 'Mapped kitchen')} · {shortLoc(locName(k.mapped?.locationCode))}</span>
              {k.recordedLocation && <span>{t('Selon le registre historique', 'From the historical register')} · <strong>{shortLoc(locName(k.recordedLocation))}</strong></span>}
              {k.confirmedByPlatform && k.expectedLocation
                ? <span>{t('Selon l’adresse Uber', 'From the Uber address')} · <strong>{shortLoc(locName(k.expectedLocation))}</strong></span>
                : k.address
                  ? <span>{t('Adresse Uber à rapprocher', 'Uber address to match')} · {k.address}</span>
                  : <span>{t('Adresse Uber indisponible', 'Uber address unavailable')}</span>}
              <Button size="sm" variant="outline" disabled={!stores?.some((s) => s.id === k.mapped?.id)} onClick={() => moveKnown(k)}>{k.confirmedByPlatform && k.locationMismatch ? t('Déplacer', 'Move') : t('Vérifier la liaison', 'Review mapping')}</Button>
            </li>
          ))}</ul>
        </Banner>
      )}

      {unlinked.length > 0 && (
        <Card className="mb-5">
          <CardHeader icon={<PlatformMark channel="uber_eats" size="sm" />} title={t(`Vos magasins Uber Eats à relier (${unlinked.length}/${known.length})`, `Your Uber Eats stores to link (${unlinked.length}/${known.length})`)}
            subtitle={t('Vérifiez la marque et la cuisine de chaque magasin avant de le relier.', 'Check each store’s brand and kitchen before linking it.')}
            right={<Button variant="primary" loading={busy === 'known-all'} disabled={!unlinked.some((k) => k.brandName && k.locationCode)} onClick={linkAllKnown}>{t('Tout relier', 'Link all')}</Button>} />
          <Table cards>
            <thead><tr><Th>{t('Magasin Uber', 'Uber store')}</Th><Th>{t('Marque', 'Brand')}</Th><Th>{t('Cuisine', 'Kitchen')}</Th><Th><span className="sr-only">{t('Relier', 'Link')}</span></Th></tr></thead>
            <tbody>{unlinked.map((k) => {
              const upd = (patch: Partial<Known & { brandName: string; locationCode: string }>) => setKnown((all) => all.map((x) => (x.storeId === k.storeId ? { ...x, ...patch } : x)));
              return (
                <Tr key={k.storeId}>
                  <Td primary><div className="font-semibold">{k.name}</div><div className="font-mono text-micro text-ink-3">{k.storeId}</div><KnownAddress store={k} /></Td>
                  <Td label={t('Marque', 'Brand')}><Select selectSize="sm" aria-label={t(`Marque de ${k.name}`, `${k.name} brand`)} value={k.brandName} onChange={(e) => upd({ brandName: e.target.value })}><option value="">—</option>{brands.map((b) => <option key={b}>{b}</option>)}</Select></Td>
                  <Td label={t('Cuisine', 'Kitchen')}><Select selectSize="sm" aria-label={t(`Cuisine de ${k.name}`, `${k.name} kitchen`)} value={k.locationCode} onChange={(e) => upd({ locationCode: e.target.value })}><option value="">{t('— choisir —', '— choose —')}</option>{locations.map((l) => <option key={l.code} value={l.code}>{shortLoc(l.name)}</option>)}</Select></Td>
                  <Td align="right"><Button size="sm" variant="outline" loading={busy === `known-${k.storeId}`} disabled={!k.brandName || !k.locationCode} onClick={() => linkKnown(k)}>{t('Relier', 'Link')}</Button></Td>
                </Tr>
              );
            })}</tbody>
          </Table>
        </Card>
      )}

      <Card>
        <CardHeader title={t(`Magasins branchés (${shown.length})`, `Connected stores (${shown.length})`)} right={<>
          <Button variant="outline" size="sm" loading={uberConnectionAction === 'check'} disabled={uberConnectionWorking} onClick={() => checkUber(false)} icon={<ShieldCheck className="size-4" />}>{t('Vérifier chez Uber', 'Check with Uber')}</Button>
          {Object.values(checks).some((c) => c.integrationEnabled === false) && <Button variant="brand" size="sm" loading={uberConnectionAction === 'enable'} disabled={uberConnectionWorking} onClick={() => checkUber(true)}>{t('Activer les commandes Uber', 'Switch Uber orders on')}</Button>}
          <Button variant="outline" size="sm" loading={busy === 'discover'} onClick={discover} icon={<Radar className="size-4" />}>{t('Découvrir les magasins Uber', 'Discover Uber stores')}</Button>
        </>} />
        {discovered.length > 0 && (
          <div className="mx-5 mb-4 rounded-lg border border-line bg-raised">
            {discovered.map((d) => (
              <div key={d.id} className="flex items-center gap-3 border-b border-line px-4 py-2 last:border-0">
                <div className="min-w-0 flex-1"><div className="text-body font-semibold">{d.name}</div><div className="truncate font-mono text-small text-ink-3">{d.id}</div><UberAddress address={d.address} confirmedByPlatform={d.confirmedByPlatform === true} /></div>
                <Button size="sm" variant="outline" onClick={() => openDiscovered(d)}>{t('Utiliser', 'Use')}</Button>
              </div>
            ))}
          </div>
        )}
        {stores && shown.length === 0 ? <EmptyState icon={<Link2 className="size-6" />} title={t('Aucun magasin branché', 'No store connected')} body={t('Ajoutez le numéro de chaque magasin, ou branchez Uber Eats en un clic.', 'Add each store’s number, or connect Uber Eats in one click.')} action={<Button variant="outline" onClick={() => setForm({ draftId: formDraftId('store-link'), initial: blank() })} icon={<Plus className="size-4" />}>{t('Ajouter un magasin', 'Add a store')}</Button>} /> : (
          <Table cards>
            <thead><tr><Th>{t('Marque', 'Brand')}</Th><Th>{t('Plateforme', 'Platform')}</Th><Th>{t('Cuisine', 'Kitchen')}</Th><Th>{t('Numéro du magasin', 'Store number')}</Th><Th>Clover</Th><Th>{t('Accepte seul', 'Auto-accept')}</Th><Th>{t('Statut', 'Status')}</Th><Th><span className="sr-only">{t('Actions', 'Actions')}</span></Th></tr></thead>
            <tbody>
              {shown.map((s) => {
                const knownStore = known.find((k) => k.mapped?.id === s.id);
                return (
                  <Tr key={s.id}>
                    <Td primary className="font-semibold">{s.brandName}</Td>
                    <Td label={t('Plateforme', 'Platform')}><PlatformTag channel={s.channel} /></Td>
                    <Td label={t('Cuisine', 'Kitchen')} className="text-ink-2">{shortLoc(locName(s.locationCode))}</Td>
                    <Td label={t('Numéro', 'Number')} className="max-w-48 font-mono text-small" title={s.channelStoreId}>
                      <div className="truncate">{s.channelStoreId}</div>
                      {knownStore && <KnownAddress store={knownStore} />}
                      {s.meta?.platformStoreId ? <div className="truncate text-micro text-ink-3">#{String(s.meta.platformStoreId)}</div> : null}
                      {s.menuLock?.locked && <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-wait/15 px-2 py-0.5 font-sans text-micro font-bold text-wait-2" title={t(s.menuLock.reasonFr ?? s.menuLock.reason ?? '', s.menuLock.reason ?? '')}><Lock className="size-3" />{t('Menu verrouillé', 'Menu locked')}</span>}
                    </Td>
                    <Td label="Clover" className="font-mono text-small text-ink-3">{s.cloverMerchantId || t('par défaut', 'default')}</Td>
                    <Td label={t('Accepte seul', 'Auto-accept')}>{s.autoAccept ? <span aria-label={t('oui', 'yes')}>✓</span> : <span aria-label={t('non', 'no')}>—</span>}</Td>
                    <Td label={t('Statut', 'Status')}>
                      <div className="flex flex-wrap gap-1">
                        <StoreStatus status={storeStatusEvidence(s)} />
                        {s.channel === 'uber_eats' && <ManagerBadge value={(checks[s.id]?.orderManager ?? (s.meta?.uberPos as { orderManager?: OrderManager } | undefined)?.orderManager) || undefined} title={checks[s.id]?.message} />}
                        {s.meta?.doNotTouch === true && <Badge tone="neutral" title={t('Food Hub n’envoie ni menu ni rupture à ce magasin.', 'Food Hub sends this store no menu and no 86.')}>{t('ne pas toucher', 'do not touch')}</Badge>}
                      </div>
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      <button type="button" className="inline-flex size-11 items-center justify-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink" onClick={() => editStore(s)} aria-label={t('Modifier', 'Edit')}><Pencil className="size-4" /></button>
                      <Hint id="mapping.disconnect"><button type="button" className="inline-flex size-11 items-center justify-center rounded-md text-ink-3 hover:bg-sunken hover:text-stop" onClick={() => remove(s)} aria-label={t(`Débrancher ${s.brandName} de ${locName(s.locationCode)} sur ${platformOf(s.channel).label}`, `Disconnect ${s.brandName} from ${locName(s.locationCode)} on ${platformOf(s.channel).label}`)}><Trash2 className="size-4" /></button></Hint>
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      {form && <StoreLinkForm key={form.draftId} {...form} onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />}
    </div>
  );
}

function UberAddress({ address, confirmedByPlatform }: { address?: string; confirmedByPlatform: boolean }) {
  const { t } = useI18n();
  return (
    <div className="whitespace-normal break-words text-small text-ink-2">
      {address
        ? <>{confirmedByPlatform ? t('Adresse Uber rapprochée', 'Uber address matched') : t('Adresse Uber à rapprocher', 'Uber address to match')} · {address}</>
        : t('Adresse Uber indisponible — vérifiez la cuisine avant de la choisir.', 'Uber address unavailable — verify the kitchen before selecting it.')}
    </div>
  );
}

function KnownAddress({ store }: { store: Known }) {
  const { t } = useI18n();
  const { locName } = useViewer();
  const showRegister = store.recordedLocation && (!store.confirmedByPlatform || store.recordedLocation !== store.expectedLocation);
  return (
    <div className="whitespace-normal font-sans text-small text-ink-2">
      {store.address
        ? <span className={store.confirmedByPlatform ? 'text-go-2' : undefined}>{store.confirmedByPlatform ? t('Adresse Uber confirmée', 'Uber address matched') : t('Adresse Uber à rapprocher', 'Uber address to match')} · {store.address}</span>
        : t('Adresse Uber indisponible', 'Uber address unavailable')}
      {showRegister && <div>{t('Registre historique', 'Historical register')} · {shortLoc(locName(store.recordedLocation))}</div>}
    </div>
  );
}

/** Who receives an Uber store's orders (from Uber's pos_data): Food Hub, pending, or still another integration. */
function ManagerBadge({ value, title }: { value?: OrderManager | null; title?: string }) {
  const { t } = useI18n();
  if (!value || value === 'unknown') return title ? <Badge tone="neutral" title={title}>{t('non confirmé', 'not confirmed')}</Badge> : <span className="text-small text-ink-3">—</span>;
  if (value === 'foodhub') return <Badge tone="go" title={title}>Food Hub ✓</Badge>;
  if (value === 'pending') return <Badge tone="wait" title={title}>{t('vers Food Hub (en cours)', 'moving to Food Hub')}</Badge>;
  return <Badge tone="stop" title={title ?? t('Une autre intégration (UrbanPiper) reçoit encore les commandes.', 'Another integration (UrbanPiper) still receives the orders.')}>{t('autre intégration (UrbanPiper)', 'other integration (UrbanPiper)')}</Badge>;
}

/**
 * Connect a store / edit a connection. What is typed is kept on this tablet (closing by mistake, a reload or a crash
 * loses nothing) and only sent by the form's own button; a successful save forgets the draft.
 */
function StoreLinkForm({ draftId, initial, sourceLocation, lock, onClose, onSaved }: OpenForm & { onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const { viewer, locations, brands } = useViewer();
  const toast = useToast();
  const draft = useFormDraft<Form>(draftId, viewer.username, initial);
  // Older creation drafts saved the first catalog entries even when nobody chose them.
  const creating = !initial.id;
  const creationForm: Form = creating && !draft.value.explicitDestination
    ? {
      ...draft.value, explicitDestination: true, brandName: '', locationCode: '', cloverMerchantId: '', destinationCloverLocation: undefined,
      channel: !initial.channel && draft.value.channel === 'uber_eats' ? '' : draft.value.channel,
    }
    : draft.value;
  // Apply current address evidence after the creation guard; an older discovery cannot restore its destination.
  const form: Form = initial.uberAddressEvidence && creationForm.uberAddressEvidence !== initial.uberAddressEvidence
    ? { ...creationForm, locationCode: initial.locationCode, cloverMerchantId: '', destinationCloverLocation: undefined, uberAddressEvidence: initial.uberAddressEvidence }
    : creationForm;
  const setForm = draft.set;
  const movingUber = form.channel === 'uber_eats' && Boolean(sourceLocation) && form.locationCode !== sourceLocation;
  // Require a choice for the destination kitchen, including when restoring an older draft.
  const cloverMerchantId = movingUber && form.destinationCloverLocation !== form.locationCode ? '' : form.cloverMerchantId;
  const validDestination = creating
    ? brands.includes(form.brandName) && locations.some((l) => l.code === form.locationCode)
    : Boolean(form.brandName && form.locationCode);
  const canSave = Boolean(form.channel && form.channelStoreId.trim()) && validDestination && (!movingUber || Boolean(cloverMerchantId.trim()));
  const [saving, setSaving] = useState(false);
  const checkPrice = useExtraBrandPriceConfirm();
  // Built-in / environment locks are shown, never offered as a switch (the server refuses to lift them anyway).
  const fixedLock = Boolean(lock?.locked && lock.source !== 'store');

  const ID_HINT: Record<string, string> = {
    uber_eats: t('UUID du magasin Uber (utilisez « Découvrir »)', 'Uber store UUID (use “Discover”)'),
    doordash: t('merchant_supplied_id convenu avec DoorDash', 'merchant_supplied_id agreed with DoorDash'),
    skip: t('posLocationId enregistré chez JET Connect', 'posLocationId registered with JET Connect'),
    tgtg: t('Identifiant du magasin TGTG', 'TGTG store id'),
  };

  /** X, backdrop, Esc or Cancel: nothing is sent, what was typed stays for next time. */
  function close() {
    if (draft.dirty) toast.info(t('Gardé — rouvrez pour terminer', 'Kept — reopen to finish'));
    onClose();
  }

  function changePlatform(channel: string) {
    // A typed provider ID can be kept when choosing the first platform, but never reused across platforms.
    setForm(form.channel ? { ...form, channel, channelStoreId: '', platformStoreId: '' } : { ...form, channel });
  }

  function changeKitchen(locationCode: string) {
    const next = { ...form, locationCode };
    if (creating) {
      next.cloverMerchantId = '';
      next.destinationCloverLocation = undefined;
    } else if (sourceLocation && form.channel === 'uber_eats') {
      next.cloverMerchantId = locationCode === sourceLocation ? initial.cloverMerchantId : '';
      next.destinationCloverLocation = undefined;
    }
    setForm(next);
  }

  async function save() {
    if (!canSave) return;
    if (!(await checkPrice({ brandName: form.brandName, channel: form.channel, merchantId: cloverMerchantId, storeId: form.id }))) return;
    setSaving(true);
    const payload = {
      id: initial.id, channel: form.channel, channelStoreId: form.channelStoreId, brandName: form.brandName,
      locationCode: form.locationCode, cloverMerchantId, autoAccept: form.autoAccept, doNotTouch: form.doNotTouch,
      platformStoreId: form.platformStoreId, menuLocked: fixedLock ? undefined : form.menuLocked, menuLockedReason: form.menuLockedReason,
    };
    try { await api(creating ? '/api/foodhub/stores/create' : '/api/foodhub/stores', { method: 'POST', json: payload }); draft.clear(); toast.success(t('Magasin branché', 'Store connected')); onSaved(); }
    catch (e) { if (!(e instanceof ApiError && e.status === 499)) toast.error(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  }

  return (
    <Modal title={form.id ? t('Modifier le branchement', 'Edit the connection') : t('Brancher un magasin', 'Connect a store')} onClose={close}
      footer={<><Button variant="ghost" size="lg" onClick={close}>{t('Annuler', 'Cancel')}</Button><Button size="lg" loading={saving} disabled={!canSave} onClick={save}>{t('Enregistrer', 'Save')}</Button></>}>
      <FormDraftNote restored={draft.restored} onDiscard={draft.discard} />
      <div className="space-y-4">
        <Field label={t('Plateforme', 'Platform')}><Select required value={form.channel} onChange={(e) => changePlatform(e.target.value)} disabled={Boolean(form.id)}><option value="">{t('Choisir la plateforme', 'Choose the platform')}</option>{[['uber_eats', 'Uber Eats'], ['doordash', 'DoorDash'], ['skip', 'SkipTheDishes'], ['tgtg', 'Too Good To Go']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label={t('Identifiant du magasin', 'Store id')} hint={ID_HINT[form.channel]}><Input value={form.channelStoreId} onChange={(e) => setForm({ ...form, channelStoreId: e.target.value })} className="font-mono" /></Field>
        <fieldset className="min-w-0 space-y-3 rounded-lg border border-line-2 bg-brand-soft/30 px-4 pb-4">
          <legend className="px-1 text-small font-bold text-ink">{t('Destination des commandes', 'Order destination')}</legend>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('Marque', 'Brand')}><Select required value={form.brandName} onChange={(e) => setForm({ ...form, brandName: e.target.value })}><option value="">{t('Choisir la marque', 'Choose the brand')}</option>{brands.map((b) => <option key={b}>{b}</option>)}</Select></Field>
            <Field label={t('Cuisine', 'Kitchen')}><Select required value={form.locationCode} onChange={(e) => changeKitchen(e.target.value)}><option value="">{t('Choisir la cuisine', 'Choose the kitchen')}</option>{locations.map((l) => <option key={l.code} value={l.code}>{shortLoc(l.name)}</option>)}</Select></Field>
          </div>
          <Field label={movingUber ? t('Marchand Clover de destination (requis)', 'Destination Clover merchant (required)') : t('Marchand Clover (optionnel)', 'Clover merchant (optional)')}
            hint={movingUber ? t('Vérifiez la caisse de cette cuisine dans le tableau de bord Clover et saisissez son identifiant marchand.', 'Check this kitchen’s register in the Clover dashboard and enter its merchant ID.') : t('Laissez vide pour utiliser la caisse par défaut. L’identifiant d’une autre caisse se trouve dans son adresse Clover, après /m/.', 'Leave blank to use the default register. You can find another register’s ID after /m/ in its Clover dashboard address.')}>
            <Input value={cloverMerchantId} disabled={creating && !form.locationCode} required={movingUber} onChange={(e) => setForm({ ...form, cloverMerchantId: e.target.value, destinationCloverLocation: form.locationCode })} className="font-mono" />
          </Field>
        </fieldset>
        <Hint id="mapping.autoaccept"><Switch checked={form.autoAccept} onChange={(v) => setForm({ ...form, autoAccept: v })} label={t('Accepter automatiquement', 'Accept automatically')} description={t('Seulement si Clover a bien reçu la commande. La cuisine doit quand même appuyer sur « Vu ».', 'Only when Clover received the order. The kitchen still taps “Seen”.')} /></Hint>
        <details className="group rounded-lg border border-line" open={Boolean(initial.id || fixedLock)}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-3 text-small font-semibold text-ink-2 hover:bg-sunken [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 shrink-0 group-open:rotate-90" aria-hidden />
            {t('Numéro de plateforme et protections du menu', 'Platform number and menu protections')}
            {(fixedLock || form.menuLocked || form.doNotTouch) && <Lock className="size-4 text-ink-3" aria-label={t('Menu protégé', 'Menu protected')} />}
          </summary>
          <div className="space-y-4 border-t border-line p-3">
            <Field label={t('Numéro du magasin chez la plateforme (optionnel)', 'Platform store number (optional)')} hint={t('Ex. le numéro de magasin DoorDash (différent du merchant_supplied_id). Sert à reconnaître le magasin, p. ex. pour le verrou du menu.', 'E.g. the DoorDash store number (not the merchant_supplied_id). Used to recognise the store, e.g. for the menu lock.')}><Input value={form.platformStoreId ?? ''} onChange={(e) => setForm({ ...form, platformStoreId: e.target.value })} className="font-mono" inputMode="numeric" /></Field>
            {fixedLock
              ? <Banner tone="warn"><strong className="inline-flex items-center gap-1"><Lock className="size-4" />{t('Menu verrouillé en permanence', 'Menu locked for good')}</strong> — {t('Food Hub ne change jamais le menu de ce magasin (publication, rupture, retour en stock). Les commandes et les pauses fonctionnent normalement.', 'Food Hub never changes this store’s menu (publish, 86, back in stock). Orders and pauses work as usual.')} <span className="text-ink-3">{t(lock?.reasonFr ?? lock?.reason ?? '', lock?.reason ?? '')}</span></Banner>
              : <>
                <Switch checked={Boolean(form.menuLocked)} onChange={(v) => setForm({ ...form, menuLocked: v })} label={t('Ne jamais changer le menu de ce magasin', 'Never change this store’s menu')} description={t('Aucune publication, aucune rupture (86) et aucun retour en stock n’est envoyé — ni par l’équipe, ni par Clover, ni par une minuterie. Les commandes et les pauses fonctionnent normalement.', 'No publish, no 86 and no back-in-stock is ever sent — not by staff, Clover or a timer. Orders and pauses work as usual.')} />
                {form.menuLocked && <Field label={t('Pourquoi (optionnel)', 'Why (optional)')}><Input value={form.menuLockedReason ?? ''} onChange={(e) => setForm({ ...form, menuLockedReason: e.target.value })} maxLength={200} /></Field>}
              </>}
            <Switch checked={Boolean(form.doNotTouch)} onChange={(v) => setForm({ ...form, doNotTouch: v })} label={t('Ne pas toucher au menu de ce magasin', 'Do not touch this store’s menu')} description={t('Food Hub ne lui envoie jamais de menu, d’heures de fériés ni de rupture (ex. : encore chez UrbanPiper, menu spécial). Les commandes et la pause continuent.', 'Food Hub never sends it a menu, holiday hours or an 86 (e.g. still on UrbanPiper, a special menu). Orders and pause keep working.')} />
            <p className="text-small text-ink-3">{t('Une rupture de stock signalée par Clover s’applique à la cuisine si tous ses magasins utilisent la même caisse.', 'A stock change from Clover applies to a kitchen when all its stores use the same register.')}</p>
          </div>
        </details>
        <ExtraBrandPriceNotice brandName={form.brandName} channel={form.channel} merchantId={cloverMerchantId} storeId={form.id} />
        {form.channel === 'tgtg' && <Banner tone="info">{t('Too Good To Go n’a pas d’API publique : TAKATAK reçoit seulement ce que TGTG envoie.', 'Too Good To Go has no public API: TAKATAK only receives what TGTG sends.')}</Banner>}
      </div>
    </Modal>
  );
}
