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
const REGISTER = "YJ4W50YPJQSQ1";

export function buildOptionAPayload(input = {}) {
  // An old dual-kitchen invocation must fail instead of silently changing its destination.
  if (!input || typeof input !== "object" || Object.keys(input).length !== 1 ||
      !Object.hasOwn(input, "ndg6284MerchantId") || typeof input.ndg6284MerchantId !== "string" ||
      input.ndg6284MerchantId.trim() !== REGISTER) {
    throw new Error("BLOCKED: supply only the verified NDG_6284 merchant ID.");
  }

  // Source kitchens describe the approved inventory. Fulfilment is a separate owner decision.
  // Never construct a review packet from test fixtures, row order or a fuzzy name match.
  const seen = new Set();
  function sourceGroup(rows, expected, originalLocation) {
    if (!Array.isArray(rows) || rows.length !== expected) throw new Error("BLOCKED: incomplete Option A inventory.");
    return rows.map(row => {
      const id = String(row.store_id ?? "").trim().toLowerCase();
      const ref = index[digest(id)];
      const label = String(row.name_on_uber ?? "").trim();
      if (!ref || seen.has(id) || ref.locationCode !== originalLocation || row.location_code !== originalLocation ||
          !label || digest(id + "|label|" + fold(label)) !== ref.label) {
        throw new Error("BLOCKED: unrecognized, duplicate or inconsistent Option A store. Reconcile the inventory.");
      }
      seen.add(id);
      const matches = brands.filter(name => digest(id + "|brand|" + name) === ref.brand);
      if (matches.length !== 1) throw new Error("BLOCKED: no unique approved catalog brand for this store.");
      return {
        channel: "uber_eats", channelStoreId: id, platformStoreName: label,
        brandName: matches[0], locationCode: "NDG_6284", cloverMerchantId: REGISTER, autoAccept: false,
      };
    });
  }
  const mappings = [
    ...sourceGroup(inventory.stores, 7, "SAINT_LEONARD"),
    ...sourceGroup(inventory.ndg_not_mapped?.stores, 9, "NDG_MAIN"),
  ];
  if (Object.keys(index).length !== seen.size) throw new Error("BLOCKED: unexpected Option A reference count.");
  return { schemaVersion: 1, status: "READY_FOR_OWNER_REVIEW_NOT_APPLIED", channel: "uber_eats", mappings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.env.FOODHUB_CLOVER_SAINT_LEONARD_ID || process.env.FOODHUB_CLOVER_NDG_MAIN_ID) {
      throw new Error("BLOCKED: remove the obsolete split-kitchen inputs from this invocation.");
    }
    const payload = buildOptionAPayload({ ndg6284MerchantId: process.env.FOODHUB_CLOVER_NDG_6284_ID });
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "Payload validation failed") + "\n");
    process.exitCode = 2;
  }
}
