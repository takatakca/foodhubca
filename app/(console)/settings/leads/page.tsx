'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Globe, Mail, MapPin, Phone, RefreshCw, Search } from 'lucide-react';
import { Badge, type Tone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Banner, Card, EmptyState } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/form';
import { Segmented } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { useViewer } from '@/components/shell/viewer';
import { SettingsHead } from '../settings-ui';
import { TechDetails } from '../tech-details';
import { ago, api, timeOf } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { cn } from '@/lib/ui/cn';

type Status = 'new' | 'contacted' | 'won' | 'lost';
type Lead = {
  id: string; at: string; restaurant: string; contact: string; email: string; phone: string; city: string; province?: string; address?: string; website?: string;
  platforms: string[]; brands?: number; message?: string; lang: 'fr' | 'en'; source: string; status: Status; notes: string; updatedAt: string; updatedBy?: string;
};
type Filter = 'open' | Status | 'all';
type LeadQueue = { leads: Lead[]; supportEmail: 'set' | null; emailConfigured: boolean };

const STATUS_TONE: Record<Status, Tone> = { new: 'brand', contacted: 'info', won: 'go', lost: 'neutral' };
const PLATFORM: Record<string, string> = { uber: 'Uber Eats', doordash: 'DoorDash', skip: 'SkipTheDishes', tgtg: 'Too Good To Go', direct: 'Direct', phone: 'Phone' };

export default function LeadsPage() {
  const { t, lang: selectedLang } = useI18n();
  const lang = selectedLang === 'es' ? 'fr' : selectedLang;
  const { can } = useViewer();
  const toast = useToast();
  const [leads, setLeads] = useState<Lead[]>([]);
  const [mail, setMail] = useState<Omit<LeadQueue, 'leads'> | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('open');
  const [open, setOpen] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const { leads: incoming, ...mail } = await api<LeadQueue>('/api/foodhub/restaurant-leads');
      setLeads((current) => {
        const currentById = new Map(current.map((lead) => [lead.id, lead]));
        return incoming.map((lead) => {
          // A status or note save can finish after this read took its snapshot.
          const saved = currentById.get(lead.id);
          return saved && saved.updatedAt > lead.updatedAt ? saved : lead;
        });
      });
      setMail(mail);
      setErr('');
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setRefreshing(false);
    }
  }, []);
  useEffect(() => { if (can('admin')) void load(); }, [load, can]);

  const statusLabel = (s: Status) => ({ new: t('Nouvelle', 'New'), contacted: t('Contactée', 'Contacted'), won: t('Gagnée', 'Won'), lost: t('Perdue', 'Lost') })[s];
  const platformLabel = (p: string) => (p === 'direct' ? t('Commande directe', 'Direct ordering') : p === 'phone' ? t('Téléphone', 'Phone') : PLATFORM[p] ?? p);
  const count = (s: Status) => leads.filter((l) => l.status === s).length;

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return leads
      .filter((l) => (filter === 'all' ? true : filter === 'open' ? l.status === 'new' || l.status === 'contacted' : l.status === filter))
      .filter((l) => !s || `${l.restaurant} ${l.contact} ${l.email} ${l.phone} ${l.city} ${l.notes}`.toLowerCase().includes(s))
      .sort((a, b) => b.at.localeCompare(a.at));
  }, [leads, q, filter]);

  async function patch(id: string, p: { status?: Status; notes?: string }) {
    try {
      const r = await api<{ lead: Lead }>('/api/foodhub/restaurant-leads', { method: 'POST', json: { id, ...p } });
      setLeads((cur) => cur.map((l) => (l.id === id && r.lead.updatedAt >= l.updatedAt ? r.lead : l)));
      if (p.status) toast.success(t('Statut mis à jour', 'Status updated'), `${r.lead.restaurant} · ${statusLabel(r.lead.status)}`);
      else toast.success(t('Note enregistrée', 'Note saved'));
      return true;
    } catch (e) {
      toast.error(t('Échec', 'Failed'), e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  function changeDraft(id: string, note: string | undefined, savedDraft?: string) {
    setDrafts((current) => {
      if (savedDraft !== undefined && current[id] !== savedDraft) return current;
      const next = { ...current };
      if (note === undefined) delete next[id];
      else next[id] = note;
      return next;
    });
  }

  if (!can('admin')) return <div><SettingsHead title={t('Demandes de restaurants', 'Restaurant leads')} /><Banner tone="info">{t('Seul le propriétaire voit les demandes de restaurants.', 'Only the owner sees restaurant leads.')}</Banner></div>;

  return (
    <div>
      <SettingsHead title={t('Demandes de restaurants', 'Restaurant leads')}
        intro={t('Consultez les demandes de Food Hub et d’ON2GO, modifiez leur statut et ajoutez vos notes de suivi privées.', 'Review requests from Food Hub and ON2GO, update their status and keep private follow-up notes.')}
        right={<Button variant="outline" icon={<RefreshCw aria-hidden />} loading={refreshing} onClick={async () => {
          if (await load()) toast.success(t('Demandes actualisées', 'Leads refreshed'));
        }}>{t('Actualiser les demandes', 'Refresh leads')}</Button>} />
      {err && <Banner tone="stop" className="mb-4">
        {mail
          ? t('L’actualisation a échoué. La liste affiche les dernières demandes chargées.', 'Could not refresh. The list shows the last leads loaded.')
          : t('Impossible de charger les demandes. Réessayez avec le bouton d’actualisation.', 'Could not load leads. Use the refresh button to try again.')}
        <TechDetails>{err}</TechDetails>
      </Banner>}
      {mail && !mail.emailConfigured && <Banner tone="warn" className="mb-4">
        {t('L’envoi de courriels n’est pas configuré. Les avis au soutien et les accusés de réception sont désactivés. Actualisez cette liste pour donner suite aux demandes enregistrées.',
          'Email sending is not configured. Support alerts and applicant acknowledgments are off. Refresh this list to follow up on saved leads.')}
      </Banner>}
      {mail?.emailConfigured && !mail.supportEmail && <Banner tone="warn" className="mb-4">
        {t('Ajoutez une adresse de soutien pour recevoir les avis. Le service d’envoi reste configuré pour les accusés de réception aux restaurants.',
          'Set a support email address to receive alerts. The sender is still configured for applicant acknowledgments.')}
        <TechDetails>FOODHUB_SUPPORT_EMAIL</TechDetails>
      </Banner>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-3" />
          <Input inputSize="sm" type="search" className="w-64 pl-8" aria-label={t('Chercher une demande', 'Search leads')} placeholder={t('Restaurant, contact, ville, note', 'Restaurant, contact, city, note')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Segmented size="sm" value={filter} onChange={setFilter} options={[
          { key: 'open', label: `${t('À suivre', 'To follow')} (${count('new') + count('contacted')})` },
          { key: 'new', label: `${statusLabel('new')} (${count('new')})` },
          { key: 'contacted', label: `${statusLabel('contacted')} (${count('contacted')})` },
          { key: 'won', label: `${statusLabel('won')} (${count('won')})` },
          { key: 'lost', label: `${statusLabel('lost')} (${count('lost')})` },
          { key: 'all', label: `${t('Toutes', 'All')} (${leads.length})` },
        ]} />
      </div>

      <Card>
        <ul className="divide-y divide-line">
          {rows.map((l) => {
            const expanded = open === l.id;
            return (
              <li key={l.id} className={cn('px-5 py-3.5', l.status === 'lost' && 'opacity-70')}>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="min-w-[220px] flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-bold text-ink">
                      {l.restaurant}
                      <Badge tone={STATUS_TONE[l.status]}>{statusLabel(l.status)}</Badge>
                      <Badge>{l.lang.toUpperCase()}</Badge>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-small text-ink-3">
                      <span>{l.contact}</span>
                      <a className="inline-flex min-h-6 items-center gap-1 underline-offset-2 hover:underline" href={`mailto:${l.email}`}><Mail className="size-3" />{l.email}</a>
                      <a className="inline-flex min-h-6 items-center gap-1 underline-offset-2 hover:underline" href={`tel:${l.phone}`}><Phone className="size-3" />{l.phone}</a>
                      <span className="inline-flex items-center gap-1"><MapPin className="size-3" />{l.address ? `${l.address}, ` : ''}{l.city}{l.province ? ` · ${l.province}` : ''}</span>
                      {l.website && <a className="inline-flex min-h-6 items-center gap-1 underline-offset-2 hover:underline" href={l.website} target="_blank" rel="noopener noreferrer"><Globe className="size-3" />{l.website.replace(/^https?:\/\//, '')}</a>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {l.platforms.map((p) => <Badge key={p} tone="neutral">{platformLabel(p)}</Badge>)}
                    {l.brands ? <Badge tone="violet">{l.brands} {t(l.brands > 1 ? 'marques' : 'marque', l.brands > 1 ? 'brands' : 'brand')}</Badge> : null}
                  </div>
                  <div className="w-36 text-small text-ink-3" title={timeOf(l.at, lang === 'fr' ? 'fr-CA' : 'en-CA', true)}>{t('Reçue', 'Received')} {ago(l.at, lang)}</div>
                  <Select selectSize="sm" aria-label={t('Statut', 'Status')} value={l.status} onChange={(e) => patch(l.id, { status: e.target.value as Status })}>
                    {(['new', 'contacted', 'won', 'lost'] as Status[]).map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                  </Select>
                  <Button size="sm" variant="outline" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : l.id)}>{expanded ? t('Fermer', 'Close') : t('Détails et notes', 'Details & notes')}</Button>
                </div>
                {expanded && <LeadDetails lead={l} draft={drafts[l.id]} onDraftChange={(notes) => changeDraft(l.id, notes === l.notes ? undefined : notes)} onSave={async (notes) => {
                  if (await patch(l.id, { notes })) changeDraft(l.id, undefined, notes);
                }} />}
              </li>
            );
          })}
        </ul>
        {rows.length === 0 && (mail || !err) && <EmptyState
          title={mail ? t('Aucune demande ici', 'No leads here') : t('Chargement…', 'Loading…')}
          body={mail && filter === 'open' && !q ? t('Actualisez la liste pour rechercher de nouvelles demandes.', 'Refresh the list to check for new leads.') : undefined} />}
      </Card>
    </div>
  );
}

function LeadDetails({ lead, draft, onDraftChange, onSave }: {
  lead: Lead; draft?: string; onDraftChange: (notes: string | undefined) => void; onSave: (notes: string) => Promise<void>;
}) {
  const { t, lang: selectedLang } = useI18n();
  const lang = selectedLang === 'es' ? 'fr' : selectedLang;
  const [busy, setBusy] = useState(false);
  const notes = draft ?? lead.notes;
  const dirty = notes !== lead.notes;
  return (
    <div className="mt-3 grid gap-4 rounded-md bg-sunken p-4 md:grid-cols-2">
      <div className="text-body">
        <h3 className="mb-1 text-small font-semibold text-ink-2">{t('Message du restaurant', 'Message from the restaurant')}</h3>
        <p className="whitespace-pre-wrap text-ink">{lead.message || <span className="text-ink-3">{t('Aucun message.', 'No message.')}</span>}</p>
        <p className="mt-3 text-small text-ink-3">
          {t('Reçue le', 'Received on')} {timeOf(lead.at, lang === 'fr' ? 'fr-CA' : 'en-CA', true)} · {t('source', 'source')} {lead.source}
          {lead.updatedBy && <> · {t('modifiée par', 'updated by')} {lead.updatedBy} {ago(lead.updatedAt, lang)}</>}
        </p>
      </div>
      <div>
        <label className="flex flex-col gap-1.5">
          <span className="text-small font-semibold text-ink-2">{t('Notes internes', 'Internal notes')}</span>
          <Textarea rows={4} value={notes} onChange={(e) => onDraftChange(e.target.value)} placeholder={t('Appel du 21 oct. : intéressé par Uber Eats et la commande directe…', 'Call on Oct 21: interested in Uber Eats and direct ordering…')} />
        </label>
        <div className="mt-2 flex justify-end gap-2">
          <Button size="sm" variant="ghost" disabled={!dirty || busy} onClick={() => onDraftChange(undefined)}>{t('Annuler', 'Cancel')}</Button>
          <Button size="sm" loading={busy} disabled={!dirty} onClick={async () => { setBusy(true); try { await onSave(notes); } finally { setBusy(false); } }}>{t('Enregistrer la note', 'Save note')}</Button>
        </div>
      </div>
    </div>
  );
}
