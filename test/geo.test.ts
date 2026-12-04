import { describe, expect, test } from "bun:test";
import { clientIp, lookupLocation, toLocation } from "../src/geo.js";

describe("clientIp", () => {
  test("takes the first X-Forwarded-For entry", () => {
    expect(clientIp("203.0.113.7, 10.0.0.1")).toBe("203.0.113.7");
  });
  test("accepts IPv6 and unwraps IPv4-mapped IPv6", () => {
    expect(clientIp("2001:db8::1")).toBe("2001:db8::1");
    expect(clientIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });
  test("rejects empty and non-address values", () => {
    expect(clientIp(null)).toBeNull();
    expect(clientIp("")).toBeNull();
    expect(clientIp("unknown")).toBeNull();
    expect(clientIp("203.0.113.7:443")).toBeNull();
  });
});

describe("toLocation", () => {
  test("maps a DB-IP record: ISO country, subdivision name, city", () => {
    expect(
      toLocation({
        country: { iso_code: "NL" },
        subdivisions: [{ names: { en: "Limburg" } }],
        city: { names: { en: "Maastricht (Limmel)" } },
      })
    ).toEqual({ country: "NL", countryCode: "NL", region: "Limburg", city: "Maastricht" });
  });
  test("prefers a subdivision code when the file has one (GeoIP2 shape)", () => {
    expect(
      toLocation({
        country: { iso_code: "US" },
        subdivisions: [{ iso_code: "CA", names: { en: "California" } }],
        city: { names: { en: "San Jose" } },
      })
    ).toEqual({ country: "US", countryCode: "US", region: "CA", city: "San Jose" });
  });
  test("null for missing or empty records", () => {
    expect(toLocation(null)).toBeNull();
    expect(toLocation({})).toBeNull();
  });
});

describe("lookupLocation without a database", () => {
  test("returns null when no path is configured", async () => {
    expect(await lookupLocation("8.8.8.8", undefined)).toBeNull();
  });
  test("returns null, not an error, when the file is missing", async () => {
    expect(await lookupLocation("8.8.8.8", "/nonexistent/geo.mmdb")).toBeNull();
  });
});

// Against a real file, only when one is provided (it's ~120 MB, not in git):
//   NOSEWORK_TEST_GEOIP_DB=/path/dbip-city-lite.mmdb bun test test/geo.test.ts
const realDb = process.env.NOSEWORK_TEST_GEOIP_DB;
describe.skipIf(!realDb)("lookupLocation with a real database", () => {
  test("finds a public IPv4 address", async () => {
    const loc = await lookupLocation("8.8.8.8", realDb);
    expect(loc?.country).toBe("US");
    expect(loc?.city).toBeTruthy();
  });
  test("finds a public IPv6 address from a forwarded header", async () => {
    const loc = await lookupLocation("2a02:a440::1, 127.0.0.1", realDb);
    expect(loc?.countryCode).toBe("NL");
  });
  test("private addresses have no location", async () => {
    expect(await lookupLocation("192.168.178.91", realDb)).toBeNull();
  });
});
