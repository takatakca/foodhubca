import { approvalGate } from '@/lib/foodhub/auth';
import { isChannelKey } from '@/lib/foodhub/adapters';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { refreshCases } from '@/lib/foodhub/recon/automation';
import { deleteImport, importStatement, listImports } from '@/lib/foodhub/recon/engine';
import { STATEMENT_UPLOAD_BYTES, STATEMENT_UPLOAD_MIB } from '@/lib/foodhub/recon/upload-limit';
import { withFinance } from '@/lib/foodhub/recon/http';
import { FIELD_LABELS, type ColumnMapping } from '@/lib/foodhub/recon/statements';
import type { ChannelKey } from '@/lib/foodhub/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = withFinance('analytics:view', async (req) => {
  const channels = (new URL(req.url).searchParams.get('channels') || '').split(',').filter(isChannelKey);
  return ok({ imports: (await listImports()).map((d) => d.data).filter((i) => !channels.length || channels.includes(i.channel)), fields: FIELD_LABELS });
});

// { fileName, contentBase64, channel?, mapping? } — CSV or .xlsx exported from the platform portal.
export const POST = withFinance('finance:edit', async (req, _ctx, actor) => {
  const gate = await approvalGate(req, actor, 'money.edit');
  if (gate) return gate;
  const b = await readJson(req);
  if (!b.fileName || !b.contentBase64) return fail('Choose a CSV or Excel file.');
  const bytes = new Uint8Array(Buffer.from(String(b.contentBase64), 'base64'));
  if (bytes.length > STATEMENT_UPLOAD_BYTES) return fail(`File too large (max ${STATEMENT_UPLOAD_MIB} MB) — split the export by week or month.`);
  const channel = b.channel && isChannelKey(String(b.channel)) ? (String(b.channel) as ChannelKey) : null;
  const mapping = b.mapping && typeof b.mapping === 'object' ? (b.mapping as ColumnMapping) : undefined;
  const out = await importStatement({ fileName: String(b.fileName), bytes, channel, mapping, actor });
  // Columns to confirm is a normal answer (HTTP 200, ok: true), not an error.
  if (!out.ok) { const { ok: _imported, ...ask } = out; return ok({ ...ask, imported: false }); }
  const cases = await refreshCases(90, actor);
  return ok({ imported: true, import: out.import, cases });
});

export const DELETE = withFinance('finance:edit', async (req, _ctx, actor) => {
  const gate = await approvalGate(req, actor, 'money.edit');
  if (gate) return gate;
  const id = new URL(req.url).searchParams.get('id');
  if (!id || !(await deleteImport(id, actor))) return fail('Import not found', 404);
  await refreshCases(90, actor);
  return ok();
});
