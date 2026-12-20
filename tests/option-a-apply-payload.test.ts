import { describe, expect, it } from "vitest";
import source from "../data/actual/platform-stores-uber.json";
import { optionARoute } from "../lib/foodhub/screen-kitchen";
import type { ChannelStore } from "../lib/foodhub/types";
import template from "../data/actual/option-a-live-apply-payload.template.json";
import { buildOptionAPayload } from "../scripts/build-foodhub-option-a-payload.mjs";

const SAINT = "SAINTTEST0001";
const NDG = "NDGTEST000001";

describe("FoodHub Option A apply packet (offline only)", () => {
  it("keeps the synthetic test template separate from owner review", () => {
    expect(template.status).toBe("REFERENCE_ONLY_BLOCKED_PENDING_CLOVER_IDS_AND_OWNER_GET");
    expect(template.mappings).toHaveLength(16);
    expect(template.mappings.filter((x) => x.locationCode === "SAINT_LEONARD")).toHaveLength(7);
    expect(template.mappings.filter((x) => x.locationCode === "NDG_MAIN")).toHaveLength(9);
    expect(new Set(template.mappings.map((x) => x.channelStoreId)).size).toBe(16);
    expect(template.mappings.every((x) => x.cloverMerchantId === null)).toBe(true);
    expect(template.mappings.every((x) => x.channelStoreId && x.brandName)).toBe(true);
  });

  it("matches all 16 approved provider records, never test placeholders", () => {
    const result = buildOptionAPayload({ saintLeonardMerchantId: SAINT, ndgMainMerchantId: NDG });
    const stores = [...source.stores, ...source.ndg_not_mapped.stores];
    expect(result.mappings).toHaveLength(16);
    expect(new Set(result.mappings.map(row => row.channelStoreId))).toEqual(new Set(stores.map(row => row.store_id)));
    for (const row of result.mappings) {
      expect(row.autoAccept).toBe(false);
      expect(row.channelStoreId).not.toMatch(/^synthetic/i);
      const store = stores.find(item => item.store_id === row.channelStoreId);
      expect(row.locationCode).toBe(store?.location_code);
      expect(row.platformStoreName).toBe(store?.name_on_uber);
      const mapping: ChannelStore = { ...row, id: row.channelStoreId, online: false, meta: {} };
      expect(optionARoute(mapping)).toMatchObject({ brandName: row.brandName, locationCode: row.locationCode });
    }
    expect(result.status).toBe("READY_FOR_OWNER_REVIEW_NOT_APPLIED");
    expect(result.mappings.filter((x) => x.locationCode === "SAINT_LEONARD").every((x) => x.cloverMerchantId === SAINT)).toBe(true);
    expect(result.mappings.filter((x) => x.locationCode === "NDG_MAIN").every((x) => x.cloverMerchantId === NDG)).toBe(true);
    expect(result.mappings.every((x) => x.channel === "uber_eats")).toBe(true);
  });

  it("fails closed when IDs are missing, equal, historical or dormant", () => {
    expect(() => buildOptionAPayload({ saintLeonardMerchantId: SAINT, ndgMainMerchantId: SAINT.toLowerCase() })).toThrow(/distinct/);
    expect(() => buildOptionAPayload({ saintLeonardMerchantId: " yj4w50ypjqsq1 ", ndgMainMerchantId: NDG })).toThrow(/prohibited/);
    for (const invalid of ["123456789", "TEST_FAKE", "A".repeat(33)]) {
      expect(() => buildOptionAPayload({ saintLeonardMerchantId: invalid, ndgMainMerchantId: NDG })).toThrow(/dashboard/);
    }
    expect(() => buildOptionAPayload({})).toThrow(/both distinct verified/);
    expect(() => buildOptionAPayload({ saintLeonardMerchantId: SAINT, ndgMainMerchantId: SAINT })).toThrow(/distinct/);
    expect(() => buildOptionAPayload({ saintLeonardMerchantId: "YJ4W50YPJQSQ1", ndgMainMerchantId: NDG })).toThrow(/prohibited/);
    expect(() => buildOptionAPayload({ saintLeonardMerchantId: SAINT, ndgMainMerchantId: "RNVTBYMCKXEJ1" })).toThrow(/prohibited/);
  });
});
