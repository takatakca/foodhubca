import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import source from "../data/actual/platform-stores-uber.json";
import brands from "../data/actual/brands.json";
import template from "../data/actual/option-a-live-apply-payload.template.json";
import { optionARoute } from "../lib/foodhub/screen-kitchen";
import { buildOptionAPayload } from "../scripts/build-foodhub-option-a-payload.mjs";

const REGISTER = "YJ4W50YPJQSQ1";
const verified = { ndg6284MerchantId: REGISTER };
const legacy = { saintLeonardMerchantId: "SAINTTEST0001", ndgMainMerchantId: "NDGTEST000001" };
const cli = "scripts/build-foodhub-option-a-payload.mjs";
const root = resolve(__dirname, "..");
const run = (env: Record<string, string | undefined>, working = root) =>
  spawnSync(process.execPath, [join(working, cli)], { encoding: "utf8", env: { NODE_ENV: "test", ...env } });

describe("FoodHub single-register packet (offline only)", () => {
  it("keeps the historical fixture separate from the approved inventory", () => {
    expect(template.status).toBe("REFERENCE_ONLY_BLOCKED_PENDING_CLOVER_IDS_AND_OWNER_GET");
    expect(template.mappings).toHaveLength(16);
    expect(template.mappings.filter(x => x.locationCode === "SAINT_LEONARD")).toHaveLength(7);
    expect(template.mappings.filter(x => x.locationCode === "NDG_MAIN")).toHaveLength(9);
    expect(new Set(template.mappings.map(x => x.channelStoreId)).size).toBe(16);
    expect(template.mappings.every(x => x.cloverMerchantId === null && x.channelStoreId && x.brandName)).toBe(true);
  });

  it("matches every approved ID, source label and brand to the one authorized kitchen and register", () => {
    const result = buildOptionAPayload(verified);
    const stores = [...source.stores, ...source.ndg_not_mapped.stores];
    expect(result.mappings).toHaveLength(16);
    expect(new Set(result.mappings.map(row => row.channelStoreId))).toEqual(new Set(stores.map(row => row.store_id)));
    expect(result.status).toBe("READY_FOR_OWNER_REVIEW_NOT_APPLIED");
    for (const row of result.mappings) {
      expect(row).toMatchObject({ channel: "uber_eats", locationCode: "NDG_6284", cloverMerchantId: REGISTER, autoAccept: false });
      expect(row.channelStoreId).not.toMatch(/^synthetic/i);
      expect(row.platformStoreName).toBe(stores.find(item => item.store_id === row.channelStoreId)?.name_on_uber);
      expect(optionARoute(row)).toMatchObject({ brandName: row.brandName, locationCode: row.locationCode });
    }
    expect(buildOptionAPayload({ ndg6284MerchantId: " " + REGISTER + " " })).toEqual(result);
  });

  it("rejects missing, split, mixed and unauthorized inputs including the dormant register", () => {
    const invalid: unknown[] = [undefined, {}, legacy, { ...verified, ...legacy }, { ...verified, locationCode: "NDG_MAIN" },
      ...["", "RNVTBYMCKXEJ1", "123456789", "TEST_FAKE", REGISTER.toLowerCase(), legacy.ndgMainMerchantId].map(ndg6284MerchantId => ({ ndg6284MerchantId }))];
    for (const input of invalid) {
      expect(() => buildOptionAPayload(input as Parameters<typeof buildOptionAPayload>[0])).toThrow(/BLOCKED/);
    }
  });

  it("accepts only the new CLI configuration and keeps invalid packet contents out of stdout", () => {
    const current = { FOODHUB_CLOVER_NDG_6284_ID: REGISTER };
    const old = { FOODHUB_CLOVER_SAINT_LEONARD_ID: legacy.saintLeonardMerchantId, FOODHUB_CLOVER_NDG_MAIN_ID: legacy.ndgMainMerchantId };
    const good = run(current);
    expect(good.status).toBe(0);
    expect(JSON.parse(good.stdout)).toEqual(buildOptionAPayload(verified));
    for (const env of [old, { ...old, ...current }, { FOODHUB_CLOVER_NDG_6284_ID: "RNVTBYMCKXEJ1" }]) {
      const rejected = run(env);
      expect(rejected.status).toBe(2);
      expect(rejected.stdout).toBe("");
      expect(rejected.stderr).not.toContain("RNVTBYMCKXEJ1");
    }
  });

  it.each(["source kitchen", "label", "duplicate", "missing store", "catalog"])("still rejects a changed %s", problem => {
    const folder = mkdtempSync(join(tmpdir(), "foodhub-order-packet-"));
    try {
      for (const sub of ["scripts", "lib/foodhub", "data/actual"]) mkdirSync(join(folder, sub), { recursive: true });
      for (const name of [cli, "lib/foodhub/option-a-references.json"]) copyFileSync(join(root, name), join(folder, name));
      const changed = structuredClone(source);
      if (problem === "source kitchen") changed.stores[0].location_code = "NDG_6284";
      if (problem === "label") changed.stores[0].name_on_uber += " different";
      if (problem === "duplicate") changed.stores[1] = changed.stores[0];
      if (problem === "missing store") changed.ndg_not_mapped.stores.pop();
      writeFileSync(join(folder, "data/actual/platform-stores-uber.json"), JSON.stringify(changed));
      writeFileSync(join(folder, "data/actual/brands.json"), JSON.stringify(problem === "catalog" ? [] : brands));
      const result = run({ FOODHUB_CLOVER_NDG_6284_ID: REGISTER }, folder);
      expect(result.status).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.stderr).toMatch(/BLOCKED.*(inventory|catalog|inconsistent)/);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });
});
