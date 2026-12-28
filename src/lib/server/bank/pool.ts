import { Pool, type PoolClient } from "pg";

// Read-only connections to the source database: the raw social media and online news collection.
// Two pools, so slow aggregate work can never starve requests that must answer quickly:
//  - "main": the public API (KIPERMAS and other apps) and the panel's lists, filters and counts.
//  - "analytics": Ringkasan insights, the background warmer and exact counts — scans that can take tens of seconds.
//    Its requests wait in line (long connection timeout) instead of failing, and it never takes the main pool's slots.
// Kept on globalThis so dev hot reloads don't open new pools each time.
type PoolName = "main" | "analytics";
const globalRef = globalThis as unknown as { bankPools?: Partial<Record<PoolName, Pool>> };

// 28 Des 2026: the source allows 100 connections (3 reserved) and had 30 open, 9 of them Signalbase's; main went from 6 to
// 10 after API requests failed waiting for a free one. Opening a connection takes ±1.6 s (remote, TLS), so idle ones are
// kept a minute instead of pg's 10 s.
const SETTINGS: Record<PoolName, { max: number; connectionTimeoutMillis: number }> = {
  main: { max: 10, connectionTimeoutMillis: 10_000 },
  analytics: { max: 3, connectionTimeoutMillis: 180_000 },
};

function pool(name: PoolName) {
  const connectionString = process.env.SOURCE_DATABASE_URL;
  if (!connectionString) throw new Error("SOURCE_DATABASE_URL belum diatur");
  const pools = (globalRef.bankPools ??= {});
  pools[name] ??= new Pool({
    connectionString,
    ...SETTINGS[name],
    idleTimeoutMillis: 60_000,
    statement_timeout: 25_000,
    ssl: { rejectUnauthorized: false },
    // The source stores post/news times and created_at as Jakarta wall-clock time without a zone, while its server runs in
    // UTC: with a UTC session, every `ts <= now()` hid the newest 7 hours (and CURRENT_DATE lagged until 07:00 WIB).
    options: "-c default_transaction_read_only=on -c timezone=Asia/Jakarta",
  });
  return pools[name];
}

/** Pool for requests that must answer quickly (public API, panel lists). */
export const bankPool = () => pool("main");

/** Pool for slow aggregate scans (insights, warm-ups, exact counts). */
export const analyticsPool = () => pool("analytics");

/** Runs `fn` on one analytics connection with a longer statement timeout. */
/** Longest a query run for a page request may take: under Cloudflare's 100 s origin limit, so a slow one still gets a
 *  JSON error (and the page its message) instead of the proxy's error page. Background jobs may wait longer. */
export const REQUEST_TIMEOUT_MS = 85_000;

export async function withLongTimeout<T>(ms: number, fn: (client: PoolClient) => Promise<T>) {
  const client = await analyticsPool().connect();
  try {
    await client.query(`SET statement_timeout = ${Math.floor(ms)}`);
    return await fn(client);
  } finally {
    await client.query("RESET statement_timeout").catch(() => {});
    client.release();
  }
}
