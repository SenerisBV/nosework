// Visitor location from a local IP database, for hosts without geo headers.
//
// On Vercel the integrating app reads x-vercel-ip-* headers and passes
// country/region/city to trackPageView(). Off Vercel those headers don't
// exist, so nosework can look the IP up itself in an MMDB file on disk
// (DB-IP "IP to City Lite", CC BY 4.0, or any GeoIP2-City-shaped file).
//
// Privacy: the lookup happens in memory, in this process. No IP leaves the
// server, and nothing here stores the IP; trackPageView() still discards it
// after hashing, exactly as before.
//
// Switched on by NOSEWORK_GEOIP_DB (path to the .mmdb file). Unset, or the
// file missing or unreadable, means "no location": lookups return null and
// never throw, so analytics can't break a page view.

import { stat } from "node:fs/promises";
import { isIP } from "node:net";
import maxmind, { type CityResponse, type Reader } from "maxmind";

export interface Location {
  /** ISO 3166-1 alpha-2, the same value Vercel's x-vercel-ip-country gave. */
  country: string | null;
  countryCode: string | null;
  /** Subdivision code when the file has one, otherwise its English name. */
  region: string | null;
  city: string | null;
}

/** The parts of a GeoIP2-City-shaped record that nosework reads. */
export interface CityRecord {
  country?: { iso_code?: string };
  subdivisions?: Array<{ iso_code?: string; names?: { en?: string } }>;
  city?: { names?: { en?: string } };
}

/**
 * The client address from an X-Forwarded-For style value.
 *
 * Apps pass the raw header; the first entry is the visitor (a single reverse
 * proxy such as Caddy sets exactly one). Returns null for anything that isn't
 * a plain IPv4/IPv6 address.
 */
export function clientIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let ip = (raw.split(",")[0] ?? "").trim();
  if (ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
  return isIP(ip) ? ip : null;
}

/**
 * Map a database record to the columns nosework stores. Pure, for testing.
 *
 * City names in DB-IP sometimes carry a neighbourhood in brackets
 * ("Maastricht (Limmel)"); that is dropped, which matches the city-level
 * names Vercel gave and keeps the stored location coarse.
 */
export function toLocation(record: CityRecord | null | undefined): Location | null {
  if (!record) return null;
  const code = record.country?.iso_code ?? null;
  const sub = record.subdivisions?.[0];
  const region = sub?.iso_code ?? sub?.names?.en ?? null;
  const rawCity = record.city?.names?.en ?? null;
  const city = rawCity ? rawCity.replace(/\s*\([^)]*\)\s*$/, "").trim() || null : null;
  if (!code && !region && !city) return null;
  return { country: code, countryCode: code, region, city };
}

// One reader per process, opened on first use (never at import, so a
// `next build` that imports the route modules doesn't load a 120 MB file).
// The file is replaced monthly; its mtime is checked at most once a minute
// and the reader reopened when it changes, so no restart is needed.
const RECHECK_MS = 60_000;
let reader: Reader<CityResponse> | null = null;
let readerPath: string | null = null;
let readerMtime = 0;
let checkedAt = 0;
let checkedPath: string | null = null;
let opening: Promise<void> | null = null;
let warned = false;

async function refresh(path: string): Promise<void> {
  const info = await stat(path);
  const mtime = info.mtimeMs;
  if (reader && readerPath === path && readerMtime === mtime) return;
  reader = await maxmind.open<CityResponse>(path, { watchForUpdates: false });
  readerPath = path;
  readerMtime = mtime;
}

async function getReader(path: string): Promise<Reader<CityResponse> | null> {
  const now = Date.now();
  // Within the recheck window, answer from what we have, including "nothing"
  // after a failed open, so a missing file costs one stat a minute, not one
  // per request.
  if (checkedPath === path && now - checkedAt < RECHECK_MS) {
    return readerPath === path ? reader : null;
  }
  if (!opening) {
    checkedPath = path;
    opening = refresh(path)
      .catch((error) => {
        // Keep the old reader if there is one; say so once, not per request.
        if (!warned) {
          console.warn(`nosework: GeoIP database unavailable at ${path}:`, error);
          warned = true;
        }
      })
      .finally(() => {
        checkedAt = Date.now();
        opening = null;
      });
  }
  await opening;
  return readerPath === path ? reader : null;
}

/**
 * Look up a visitor's approximate location.
 *
 * `ip` may be a raw X-Forwarded-For value. `databasePath` defaults to
 * NOSEWORK_GEOIP_DB. Returns null when location is off, the address is
 * private or unknown, or anything goes wrong. Never throws.
 */
export async function lookupLocation(
  ip: string | null | undefined,
  databasePath: string | undefined = process.env.NOSEWORK_GEOIP_DB
): Promise<Location | null> {
  if (!databasePath) return null;
  const address = clientIp(ip);
  if (!address) return null;
  try {
    const db = await getReader(databasePath);
    return db ? toLocation(db.get(address) as CityRecord | null) : null;
  } catch {
    return null;
  }
}
