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
  if (saint === ndg) throw new Error("BLOCKED: SAINT_LEONARD and NDG_MAIN must use distinct Clover merchant IDs.");
  if (FORBIDDEN_IDS.has(saint) || FORBIDDEN_IDS.has(ndg)) throw new Error("BLOCKED: a prohibited historical/dormant Clover ID was supplied.");
  return {
    ...template,
    status: "READY_FOR_OWNER_REVIEW_NOT_APPLIED",
    mappings: template.mappings.map((row) => ({
      channel: template.channel,
      ...row,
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
    process.stdout.write(JSON.stringify(payload, null, 2) + "\\n");
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "Payload validation failed") + "\\n");
    process.exitCode = 2;
  }
}
