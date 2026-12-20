import { describe, expect, it } from "vitest";
import template from "../data/actual/option-a-live-apply-payload.template.json";
import { buildOptionAPayload } from "../scripts/build-foodhub-option-a-payload.mjs";

const SAINT = "TEST_SAINT_LEONARD_MERCHANT";
const NDG = "TEST_NDG_MAIN_MERCHANT";

describe("FoodHub Option A apply packet (offline only)", () => {
  it("contains exactly seven Saint-Léonard and nine NDG_MAIN Uber stores", () => {
    expect(template.status).toBe("REFERENCE_ONLY_BLOCKED_PENDING_CLOVER_IDS_AND_OWNER_GET");
    expect(template.mappings).toHaveLength(16);
    expect(template.mappings.filter((x) => x.locationCode === "SAINT_LEONARD")).toHaveLength(7);
    expect(template.mappings.filter((x) => x.locationCode === "NDG_MAIN")).toHaveLength(9);
    expect(new Set(template.mappings.map((x) => x.channelStoreId)).size).toBe(16);
    expect(template.mappings.every((x) => x.cloverMerchantId === null)).toBe(true);
    expect(template.mappings.every((x) => x.channelStoreId && x.brandName)).toBe(true);
  });

  it("builds a complete payload only from two distinct synthetic/verified IDs", () => {
    const result = buildOptionAPayload({ saintLeonardMerchantId: SAINT, ndgMainMerchantId: NDG });
    expect(result.status).toBe("READY_FOR_OWNER_REVIEW_NOT_APPLIED");
    expect(result.mappings.filter((x) => x.locationCode === "SAINT_LEONARD").every((x) => x.cloverMerchantId === SAINT)).toBe(true);
    expect(result.mappings.filter((x) => x.locationCode === "NDG_MAIN").every((x) => x.cloverMerchantId === NDG)).toBe(true);
    expect(result.mappings.every((x) => x.channel === "uber_eats")).toBe(true);
  });

  it("fails closed when IDs are missing, equal, historical or dormant", () => {
    expect(() => buildOptionAPayload({ saintLeonardMerchantId: SAINT, ndgMainMerchantId: SAINT.toLowerCase() })).toThrow(/distinct/);
    expect(() => buildOptionAPayload({ saintLeonardMerchantId: " yj4w50ypjqsq1 ", ndgMainMerchantId: NDG })).toThrow(/prohibited/);
    expect(() => buildOptionAPayload({})).toThrow(/both distinct verified/);
    expect(() => buildOptionAPayload({ saintLeonardMerchantId: SAINT, ndgMainMerchantId: SAINT })).toThrow(/distinct/);
    expect(() => buildOptionAPayload({ saintLeonardMerchantId: "YJ4W50YPJQSQ1", ndgMainMerchantId: NDG })).toThrow(/prohibited/);
    expect(() => buildOptionAPayload({ saintLeonardMerchantId: SAINT, ndgMainMerchantId: "RNVTBYMCKXEJ1" })).toThrow(/prohibited/);
  });
});
