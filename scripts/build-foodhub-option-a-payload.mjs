import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const read = path => JSON.parse(readFileSync(resolve(here, path), "utf8"));
const index = read("../lib/foodhub/option-a-references.json");
const brands = read("../data/actual/brands.json");
const inventory = read("../data/actual/platform-stores-uber.json");
const digest = value => createHash("sha256").update(value).digest("hex");
const fold = value => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const FORBIDDEN_IDS = new Set(["YJ4W50YPJQSQ1", "RNVTBYMCKXEJ1"]);

export function buildOptionAPayload({ saintLeonardMerchantId, ndgMainMerchantId } = {}) {
  const saint = typeof saintLeonardMerchantId === "string" ? saintLeonardMerchantId.trim() : "";
  const ndg = typeof ndgMainMerchantId === "string" ? ndgMainMerchantId.trim() : "";
  if (!saint || !ndg) throw new Error("BLOCKED: both distinct verified Clover merchant IDs are required.");
  if (saint.toUpperCase() === ndg.toUpperCase()) throw new Error("BLOCKED: SAINT_LEONARD and NDG_MAIN must use distinct Clover merchant IDs.");
  if (FORBIDDEN_IDS.has(saint.toUpperCase()) || FORBIDDEN_IDS.has(ndg.toUpperCase())) throw new Error("BLOCKED: a prohibited historical/dormant Clover ID was supplied.");
  if ([saint, ndg].some(id => !/^[a-z0-9]{1,32}$/i.test(id) || /^\d+$/.test(id))) {
    throw new Error("BLOCKED: use Clover dashboard merchant IDs, not processor numbers or placeholders.");
  }

  // Reconcile each provider ID with the same kitchen, brand and label used by screen capture.
  // Never construct a review packet from test fixtures, row order or a fuzzy name match.
  const seen = new Set();
  function kitchen(rows, expected, locationCode, cloverMerchantId) {
    if (!Array.isArray(rows) || rows.length !== expected) throw new Error("BLOCKED: incomplete Option A inventory.");
    return rows.map(row => {
      const id = String(row.store_id ?? "").trim().toLowerCase();
      const ref = index[digest(id)];
      const label = String(row.name_on_uber ?? "").trim();
      if (!ref || seen.has(id) || ref.locationCode !== locationCode || row.location_code !== locationCode ||
          !label || digest(id + "|label|" + fold(label)) !== ref.label) {
        throw new Error("BLOCKED: unrecognized, duplicate or inconsistent Option A store. Reconcile the inventory.");
      }
      seen.add(id);
      const matches = brands.filter(name => digest(id + "|brand|" + name) === ref.brand);
      if (matches.length !== 1) throw new Error("BLOCKED: no unique approved catalog brand for this store.");
      return {
        channel: "uber_eats", channelStoreId: id, platformStoreName: label,
        brandName: matches[0], locationCode, cloverMerchantId, autoAccept: false,
      };
    });
  }
  const mappings = [
    ...kitchen(inventory.stores, 7, "SAINT_LEONARD", saint),
    ...kitchen(inventory.ndg_not_mapped?.stores, 9, "NDG_MAIN", ndg),
  ];
  if (Object.keys(index).length !== seen.size) throw new Error("BLOCKED: unexpected Option A reference count.");
  return { schemaVersion: 1, status: "READY_FOR_OWNER_REVIEW_NOT_APPLIED", channel: "uber_eats", mappings };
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
