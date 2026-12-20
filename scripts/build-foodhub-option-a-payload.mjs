import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const templatePath = resolve(here, "../data/actual/option-a-live-apply-payload.template.json");
const template = JSON.parse(readFileSync(templatePath, "utf8"));
const FORBIDDEN_IDS = new Set(["YJ4W50YPJQSQ1", "RNVTBYMCKXEJ1"]);

export function buildOptionAPayload({ saintLeonardMerchantId, ndgMainMerchantId } = {}) {
  const saint = typeof saintLeonardMerchantId === "string" ? saintLeonardMerchantId.trim() : "";
  const ndg = typeof ndgMainMerchantId === "string" ? ndgMainMerchantId.trim() : "";
  if (!saint || !ndg) throw new Error("BLOCKED: both distinct verified Clover merchant IDs are required.");
  if (saint.toUpperCase() === ndg.toUpperCase()) throw new Error("BLOCKED: SAINT_LEONARD and NDG_MAIN must use distinct Clover merchant IDs.");
  if (FORBIDDEN_IDS.has(saint.toUpperCase()) || FORBIDDEN_IDS.has(ndg.toUpperCase())) throw new Error("BLOCKED: a prohibited historical/dormant Clover ID was supplied.");
  const rows = template.mappings;
  if (template.channel !== "uber_eats" || !Array.isArray(rows) || rows.length !== 16 ||
      rows.filter(row => row.locationCode === "SAINT_LEONARD").length !== 7 ||
      rows.filter(row => row.locationCode === "NDG_MAIN").length !== 9 ||
      rows.some(row => !row.channelStoreId?.trim() || !row.brandName?.trim() || row.cloverMerchantId !== null) ||
      new Set(rows.map(row => row.channelStoreId.trim().toLowerCase())).size !== 16) {
    throw new Error("BLOCKED: unexpected Option A template. Reconcile all 16 stores before review.");
  }
  return {
    ...template,
    status: "READY_FOR_OWNER_REVIEW_NOT_APPLIED",
    mappings: template.mappings.map((row) => ({
      ...row,
      channel: template.channel,
      cloverMerchantId: row.locationCode === "SAINT_LEONARD" ? saint : ndg,
    })),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const payload = buildOptionAPayload({
      saintLeonardMerchantId: process.env.FOODHUB_CLOVER_SAINT_LEONARD_ID,
      ndgMainMerchantId: process.env.FOODHUB_CLOVER_NDG_MAIN_ID,
    });
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "Payload validation failed") + "\n");
    process.exitCode = 2;
  }
}
