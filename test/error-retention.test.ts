import { describe, expect, test } from "bun:test";
import {
  buildErrorRetentionWhere,
  selectDeadGroupIds,
} from "../src/error.js";
import { containsColumn } from "./helpers/query-chunks.js";

describe("buildErrorRetentionWhere", () => {
  const testDate = new Date("2024-01-01");

  test("without siteId sweeps all sites (no siteId column reference)", () => {
    const where = buildErrorRetentionWhere(testDate);
    expect(containsColumn((where as any).queryChunks, "siteId")).toBe(false);
  });

  test("with siteId scopes to that site (includes siteId column reference)", () => {
    const where = buildErrorRetentionWhere(testDate, "example.com");
    expect(containsColumn((where as any).queryChunks, "siteId")).toBe(true);
  });

  test("with empty string siteId scopes to that site, not all sites", () => {
    // Mirrors buildRetentionWhere: the check is `siteId !== undefined`, not
    // truthiness, so "" must scope rather than silently sweep every site.
    expect(
      containsColumn((buildErrorRetentionWhere(testDate, "") as any).queryChunks, "siteId")
    ).toBe(true);
    expect(
      containsColumn((buildErrorRetentionWhere(testDate) as any).queryChunks, "siteId")
    ).toBe(false);
  });

  test("without siteId still filters by timestamp", () => {
    // The cutoff is the whole point of the sweep: without it, an unscoped
    // call deletes every error ever recorded.
    const where = buildErrorRetentionWhere(testDate);
    expect(containsColumn((where as any).queryChunks, "timestamp")).toBe(true);
  });

  test("with siteId still filters by timestamp", () => {
    // Regression guard: a predicate that drops the timestamp clause when a
    // siteId is given would delete every error that site ever recorded.
    const where = buildErrorRetentionWhere(testDate, "example.com");
    expect(containsColumn((where as any).queryChunks, "timestamp")).toBe(true);
    expect(containsColumn((where as any).queryChunks, "siteId")).toBe(true);
  });
});

describe("selectDeadGroupIds", () => {
  test("a group whose fingerprint has no surviving errors is deleted", () => {
    const groups = [{ id: "g1", siteId: "a.com", fingerprint: "fp1" }];
    expect(selectDeadGroupIds(groups, [])).toEqual(["g1"]);
  });

  test("a group whose fingerprint still has errors is kept", () => {
    const groups = [{ id: "g1", siteId: "a.com", fingerprint: "fp1" }];
    const survivors = [{ siteId: "a.com", fingerprint: "fp1" }];
    expect(selectDeadGroupIds(groups, survivors)).toEqual([]);
  });

  test("survivors under one site do not spare an identical fingerprint on another", () => {
    // The trap in an all-sites sweep. Fingerprints are a hash of the error
    // message and stack, so two sites running the same code produce the same
    // fingerprint. Keying the survivor set on fingerprint alone lets b.com's
    // live errors keep a.com's dead group alive — and, swapped around, would
    // delete a group that still has errors under it.
    const groups = [
      { id: "g-a", siteId: "a.com", fingerprint: "shared-fp" },
      { id: "g-b", siteId: "b.com", fingerprint: "shared-fp" },
    ];
    const survivors = [{ siteId: "b.com", fingerprint: "shared-fp" }];

    expect(selectDeadGroupIds(groups, survivors)).toEqual(["g-a"]);
  });

  test("with no surviving errors at all, every group is dead", () => {
    const groups = [
      { id: "g1", siteId: "a.com", fingerprint: "fp1" },
      { id: "g2", siteId: "b.com", fingerprint: "fp2" },
    ];
    expect(selectDeadGroupIds(groups, [])).toEqual(["g1", "g2"]);
  });

  test("with no groups there is nothing to delete", () => {
    expect(selectDeadGroupIds([], [{ siteId: "a.com", fingerprint: "fp1" }])).toEqual([]);
  });

  test("a siteId and fingerprint that concatenate alike are not confused", () => {
    // Guards the survivor-set key against delimiter collisions: "a:b" + "c"
    // and "a" + "b:c" must not hash to the same bucket.
    const groups = [{ id: "g1", siteId: "a", fingerprint: "b:c" }];
    const survivors = [{ siteId: "a:b", fingerprint: "c" }];

    expect(selectDeadGroupIds(groups, survivors)).toEqual(["g1"]);
  });
});
