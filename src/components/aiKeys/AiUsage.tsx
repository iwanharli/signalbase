"use client";
// Rekam jejak pemakaian AI on /ai: every AI call per day, key, project, feature and model, with its estimated cost.
// Filter, group, page through the detail, or download it all as CSV.
import { useMemo, useState } from "react";
import { Select, Skeleton } from "@mantine/core";
import { IconDownload, IconListDetails } from "@tabler/icons-react";
import { rupiah } from "@/lib/ai/summary";
import { totalsBy, USAGE_FEATURE_LABEL, usageCsv, type UsageFeature, type UsageResponse, type UsageRow } from "@/lib/ai/usage";
import { formatNumber } from "@/lib/media/labels";
import { useApi } from "@/lib/useApi";
import { Button } from "../ui/Button";
import { usd } from "./AiKeys";
import c from "../aiSettings/aiSettings.module.css";
import k from "./aiKeys.module.css";

const RANGES = [7, 30, 90, 365] as const;
const GROUPS = [
  { id: "keyName", label: "Per key" }, { id: "projectName", label: "Per proyek" }, { id: "feature", label: "Per fitur" },
  { id: "day", label: "Per hari" }, { id: "model", label: "Per model" },
] as const;
type GroupKey = (typeof GROUPS)[number]["id"];
const PAGE = 50;

export function AiUsage() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const usage = useApi<UsageResponse>(`/api/admin/ai-usage?days=${days}`);
  const [group, setGroup] = useState<GroupKey>("keyName");
  const [filter, setFilter] = useState<{ key: string | null; project: string | null; feature: string | null }>({ key: null, project: null, feature: null });
  const [page, setPage] = useState(0);

  const all = useMemo(() => usage.data?.rows ?? [], [usage.data]);
  const rows = useMemo(() => all.filter((r) =>
    (!filter.key || r.keyName === filter.key) && (!filter.project || r.projectName === filter.project) && (!filter.feature || r.feature === filter.feature)), [all, filter]);
  const options = (pick: (r: UsageRow) => string) => [...new Set(all.map(pick))].sort();
  const totals = totalsBy(rows, group);
  const sum = totals.reduce((t, g) => ({ cost: t.cost + g.cost, calls: t.calls + g.calls, tokens: t.tokens + g.tokens }), { cost: 0, calls: 0, tokens: 0 });
  const label = (v: UsageRow[GroupKey]) => (group === "feature" ? USAGE_FEATURE_LABEL[v as UsageFeature] : String(v));
  const idr = usage.data ? rupiah(sum.cost, "USD", usage.data.usdToIdr) : "";
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));

  const download = () => {
    const blob = new Blob([usageCsv(rows)], { type: "text/csv;charset=utf-8" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `pemakaian-ai-${days}-hari.csv` });
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const setF = (patch: Partial<typeof filter>) => { setFilter((f) => ({ ...f, ...patch })); setPage(0); };

  return (
    <section className={c.card} id="usage">
      <header className={c.cardHead}>
        <div>
          <h3>Rekam jejak pemakaian AI</h3>
          <p>Semua panggilan AI (kategorisasi, Label AI, Ringkasan, laporan, judul isu) per hari, key, proyek, fitur, dan model. Biaya diperkirakan dari token dengan harga model.</p>
        </div>
        <Button variant="secondary" size="sm" icon={IconDownload} onClick={download} disabled={!rows.length}>Unduh CSV</Button>
      </header>

      <div className={k.toolbar}>
        <div className={c.presets} role="group" aria-label="Rentang waktu">
          {RANGES.map((d) => <button key={d} type="button" data-active={days === d || undefined} onClick={() => { setDays(d); setPage(0); }}>{d} hari</button>)}
        </div>
        <Select size="xs" w={190} clearable placeholder="Semua key" data={options((r) => r.keyName)} value={filter.key} onChange={(v) => setF({ key: v })} />
        <Select size="xs" w={190} clearable searchable placeholder="Semua proyek" data={options((r) => r.projectName)} value={filter.project} onChange={(v) => setF({ project: v })} />
        <Select size="xs" w={170} clearable placeholder="Semua fitur" value={filter.feature} onChange={(v) => setF({ feature: v })}
          data={[...new Set(all.map((r) => r.feature))].map((f) => ({ value: f, label: USAGE_FEATURE_LABEL[f] }))} />
      </div>

      {!usage.data ? <Skeleton h={220} radius="lg" /> : <>
        <dl className={c.totals}>
          <div><dt>Biaya {days} hari</dt><dd>{usd(sum.cost)} {idr}</dd></div>
          <div><dt>Panggilan</dt><dd>{formatNumber(sum.calls)}</dd></div>
          <div><dt>Token</dt><dd>{formatNumber(sum.tokens)}</dd></div>
        </dl>

        <div className={c.presets} role="group" aria-label="Kelompokkan">
          {GROUPS.map((g) => <button key={g.id} type="button" data-active={group === g.id || undefined} onClick={() => setGroup(g.id)}>{g.label}</button>)}
        </div>
        <div className={k.scroll}>
          <table className={c.table}>
            <thead><tr><th>{GROUPS.find((g) => g.id === group)!.label.replace("Per ", "")}</th><th>Biaya</th><th>Bagian</th><th>Panggilan</th><th>Token</th></tr></thead>
            <tbody>
              {totals.map((t) => (
                <tr key={String(t.key)}>
                  <td><b>{label(t.key)}</b></td>
                  <td>{usd(t.cost)}</td>
                  <td><span className={k.share}><i style={{ width: `${sum.cost ? (t.cost / sum.cost) * 100 : 0}%` }} /></span></td>
                  <td>{formatNumber(t.calls)}</td>
                  <td>{formatNumber(t.tokens)}</td>
                </tr>
              ))}
              {!totals.length && <tr><td colSpan={5} className={k.dim}>Belum ada pemakaian di rentang ini.</td></tr>}
            </tbody>
          </table>
        </div>

        {!!rows.length && (
          <details className={k.history}>
            <summary><IconListDetails size={14} /> Rincian ({formatNumber(rows.length)} baris)</summary>
            <div className={k.scroll}>
              <table className={c.table}>
                <thead><tr><th>Tanggal</th><th>Key</th><th>Proyek</th><th>Fitur</th><th>Model</th><th>Token masuk</th><th>Token keluar</th><th>Panggilan</th><th>Pencarian</th><th>Biaya</th></tr></thead>
                <tbody>
                  {rows.slice(page * PAGE, (page + 1) * PAGE).map((r, i) => (
                    <tr key={`${r.day}-${r.keyId}-${r.projectId}-${r.feature}-${r.model}-${i}`}>
                      <td>{r.day}</td><td>{r.keyName}</td><td>{r.projectName}</td><td>{USAGE_FEATURE_LABEL[r.feature]}</td><td><code>{r.model}</code></td>
                      <td>{formatNumber(r.input)}</td><td>{formatNumber(r.output)}</td><td>{formatNumber(r.calls)}</td><td>{r.searches ? formatNumber(r.searches) : "—"}</td><td>{usd(r.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className={c.actions}>
                <Button size="sm" variant="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
                <span className={k.dim}>Halaman {page + 1} dari {pages}</span>
                <Button size="sm" variant="secondary" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Berikutnya</Button>
              </div>
            )}
          </details>
        )}
      </>}
    </section>
  );
}
