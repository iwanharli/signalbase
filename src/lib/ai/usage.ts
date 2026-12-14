// The AI usage record (shared by panel and server): every AI call Signalbase pays or passes on, per Jakarta day, key,
// project, feature and model, with its estimated cost. Built from the per-feature tables (TokenUsage, LabelAiUsage,
// AiUsageLog), each tagged with the key that paid.
import { priceFor, SEARCH_PRICE, tokenCost, type Price } from "./pricing";

export const USAGE_FEATURES = ["kategorisasi", "label", "ringkasan", "laporan", "isu", "uji"] as const;
export type UsageFeature = (typeof USAGE_FEATURES)[number];
export const USAGE_FEATURE_LABEL: Record<UsageFeature, string> = {
  kategorisasi: "Kategorisasi AI", label: "Label AI", ringkasan: "Ringkasan AI", laporan: "Laporan", isu: "Judul isu", uji: "Uji koneksi",
};
/** AiUsageLog.purpose → feature. */
export const PURPOSE_FEATURE: Record<string, UsageFeature> = { summary: "ringkasan", report: "laporan", isu: "isu", test: "uji" };

/** One line of the record. `cost`: USD, estimated from tokens (and web searches) at the model's price. */
export type UsageRow = {
  day: string; keyId: string | null; keyName: string; projectId: string | null; projectName: string; feature: UsageFeature; model: string;
  input: number; cached: number; output: number; calls: number; searches: number; cost: number;
};
export type UsageResponse = { from: string; to: string; currency: "USD"; usdToIdr: number | null; rows: UsageRow[] };

/** Cost of a row as the database gives it: a stored cost (AiUsageLog), or tokens and searches at the model's price. */
export const rowCost = (r: { model: string; input: number; cached: number; output: number; searches: number; cost: number | null }, fallback: Price) =>
  r.cost ?? tokenCost(r, priceFor(r.model, fallback)) + r.searches * SEARCH_PRICE;

/** Totals of rows grouped by a field, largest cost first. */
export function totalsBy<K extends keyof UsageRow>(rows: UsageRow[], key: K) {
  const map = new Map<UsageRow[K], { key: UsageRow[K]; cost: number; calls: number; tokens: number; rows: UsageRow[] }>();
  for (const r of rows) {
    const t = map.get(r[key]) ?? { key: r[key], cost: 0, calls: 0, tokens: 0, rows: [] };
    t.cost += r.cost; t.calls += r.calls; t.tokens += r.input + r.output; t.rows.push(r);
    map.set(r[key], t);
  }
  return [...map.values()].sort((a, b) => b.cost - a.cost);
}

const csvCell = (v: string | number | null) => {
  const s = v == null ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The record as CSV for a spreadsheet. */
export function usageCsv(rows: UsageRow[]) {
  const head = ["tanggal", "key", "proyek", "fitur", "model", "token_masuk", "token_cache", "token_keluar", "panggilan", "pencarian_web", "biaya_usd"];
  const lines = rows.map((r) => [r.day, r.keyName, r.projectName, USAGE_FEATURE_LABEL[r.feature], r.model, r.input, r.cached, r.output, r.calls, r.searches, r.cost.toFixed(6)]);
  return [head, ...lines].map((l) => l.map(csvCell).join(",")).join("\n");
}

/** Rises between consecutive balance snapshots of one currency: top-ups (or credit granted). */
export function topUps(points: { currency: string; total: number; at: Date | string }[]) {
  const out: { at: string; currency: string; amount: number; total: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const amount = Math.round((b.total - a.total) * 1e4) / 1e4;
    if (a.currency === b.currency && amount > 0) out.push({ at: new Date(b.at).toISOString(), currency: b.currency, amount, total: b.total });
  }
  return out;
}

/** Drops between consecutive snapshots of one currency: what the provider actually charged. */
export function balanceSpent(points: { currency: string; total: number }[]) {
  let spent = 0;
  for (let i = 1; i < points.length; i++) if (points[i].currency === points[i - 1].currency) spent += Math.max(0, points[i - 1].total - points[i].total);
  return Math.round(spent * 1e4) / 1e4;
}

/** Why a key's users must wait now, or null: credit below its floor, or today's/this month's cost at its cap. */
export function keyHoldReason(k: { name: string; minBalance: number | null; dailyBudget: number | null; monthlyBudget: number | null },
  now: { balance: { currency: string; total: number } | null; today: number; month: number }) {
  const usd = (n: number) => `USD ${n.toFixed(2)}`;
  if (k.minBalance != null && now.balance && now.balance.total < k.minBalance) {
    return `Menunggu: saldo key "${k.name}" ${now.balance.currency} ${now.balance.total.toFixed(2)} di bawah batas ${k.minBalance.toFixed(2)}. Isi saldo, lalu berjalan lagi sendiri.`;
  }
  if (k.dailyBudget != null && now.today >= k.dailyBudget) return `Menunggu: biaya key "${k.name}" hari ini ${usd(now.today)} mencapai batas harian ${usd(k.dailyBudget)}. Lanjut besok.`;
  if (k.monthlyBudget != null && now.month >= k.monthlyBudget) return `Menunggu: biaya key "${k.name}" bulan ini ${usd(now.month)} mencapai batas bulanan ${usd(k.monthlyBudget)}. Lanjut bulan depan.`;
  return null;
}
