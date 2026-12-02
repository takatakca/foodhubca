'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/form';
import { Modal } from '@/components/ui/overlay';
import { useViewer } from '@/components/shell/viewer';
import { useI18n } from '@/lib/i18n/client';
import { api } from '@/lib/ui/api';

type Proposal = { channelStoreId: string; storeId: string; brandName: string; locationCode: string; merchantId: string | null; revision: string };

export function DoorDashReceiptReview({ id, reference, onProcessed }: {
  id: string; reference: string | null; onProcessed: (done: boolean, detail?: string | null) => void;
}) {
  const { t } = useI18n();
  const { locName } = useViewer();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'read' | 'confirm' | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');

  async function review() {
    setOpen(true);
    setChecked(false);
    setProposal(null);
    setError('');
    setBusy('read');
    try {
      const { proposal: candidate } = await api<{ proposal?: Proposal }>(`/api/foodhub/inbox?doorDashReceiptProposal=${encodeURIComponent(id)}`);
      if (!candidate || ![candidate.channelStoreId, candidate.storeId, candidate.brandName, candidate.locationCode, candidate.revision]
        .every((v) => typeof v === 'string' && v.trim()) || (candidate.merchantId !== null && !(typeof candidate.merchantId === 'string' && candidate.merchantId.trim()))) {
        throw new Error();
      }
      setProposal(candidate);
    } catch {
      setError(t('Impossible de vérifier une destination unique. Consultez la liaison du magasin, puis relisez la proposition.', 'A unique destination could not be verified. Check the store mapping and reload the proposal.'));
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    if (!proposal || !checked || busy) return;
    setBusy('confirm');
    setError('');
    try {
      const { locationCode, merchantId, revision } = proposal;
      const { entry } = await api<{ entry?: { id: string; status: string; lastError?: string | null; result?: string | null } }>('/api/foodhub/inbox', {
        method: 'POST', json: { confirmDoorDashReceiptId: id, confirmedDoorDashRoute: { locationCode, merchantId, revision } },
      });
      if (entry?.id !== id || !['received', 'processing', 'done', 'failed'].includes(entry.status)) throw new Error();
      setOpen(false);
      onProcessed(entry.status === 'done', entry.status === 'done' ? entry.result : entry.lastError);
    } catch {
      setProposal(null);
      setChecked(false);
      setError(t('Reprise non confirmée. Vérifiez l’état de la commande et relisez la destination avant de réessayer.', 'Replay unconfirmed. Check the order status and reload the destination before trying again.'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" loading={busy === 'read'} onClick={review}>{t('Vérifier la destination', 'Review destination')}</Button>
      {open && <Modal title={t('Destination d’origine DoorDash', 'Original DoorDash destination')} onClose={() => setOpen(false)} dismissable={busy !== 'confirm'}>
        <div className="space-y-4 text-left">
          {reference && <p className="text-small text-ink-2">{t('Commande DoorDash', 'DoorDash order')} <span className="font-mono">{reference}</span></p>}
          {busy === 'read' && <p role="status">{t('Lecture de la liaison actuelle…', 'Reading the current mapping…')}</p>}
          {error && <p role="alert" className="text-small text-stop">{error}</p>}
          {proposal && <>
            <p>{t('Comparez la liaison actuelle avec les justificatifs de cette commande au moment de sa réception.', 'Compare the current mapping with the records for this order at the time it was received.')}</p>
            <dl className="grid gap-2 rounded-lg border border-line p-3 text-small">
              <div><dt className="text-ink-2">{t('Magasin DoorDash', 'DoorDash store')}</dt><dd className="break-all">{proposal.brandName} · {proposal.channelStoreId}</dd></div>
              <div><dt className="text-ink-2">{t('Cuisine', 'Kitchen')}</dt><dd>{locName(proposal.locationCode)}</dd></div>
              <div><dt className="text-ink-2">{proposal.merchantId ? t('Compte marchand de la caisse Clover', 'Clover register merchant account') : t('Destination', 'Destination')}</dt>
                <dd className="break-all">{proposal.merchantId ?? t('Food Hub uniquement', 'Food Hub only')}</dd></div>
            </dl>
            <Checkbox checked={checked} onChange={setChecked} disabled={busy === 'confirm'} label={proposal.merchantId
              ? t('J’ai vérifié la commande dans DoorDash et dans la caisse Clover d’origine. Elle reste à préparer une seule fois dans cette cuisine.', 'I checked the order in the original DoorDash store and Clover register. It is still outstanding and should be prepared once in this kitchen.')
              : t('J’ai vérifié la commande dans le magasin DoorDash d’origine et dans Food Hub. Elle reste à préparer une seule fois dans cette cuisine, uniquement via Food Hub.', 'I checked the order in the original DoorDash store and Food Hub. It is still outstanding and should be prepared once in this kitchen through Food Hub only.')} />
            <Button disabled={!checked} loading={busy === 'confirm'} onClick={confirm}>{t('Confirmer et reprendre la commande', 'Confirm and replay order')}</Button>
          </>}
          {error && <Button variant="outline" onClick={review}>{t('Relire la destination', 'Reload destination')}</Button>}
        </div>
      </Modal>}
    </>
  );
}
