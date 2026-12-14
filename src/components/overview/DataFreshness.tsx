"use client";
import { Skeleton } from "@mantine/core";
import dayjs from "dayjs";
import "dayjs/locale/id";
import relativeTime from "dayjs/plugin/relativeTime";
import type { Freshness, FreshnessStatus } from "@/lib/media/freshness";
import { formatNumber, sourceLabel } from "@/lib/media/labels";
import { useApi } from "@/lib/useApi";
import classes from "./overview.module.css";

dayjs.extend(relativeTime);

const STATUS_LABEL: Record<FreshnessStatus, string> = { ok: "Lancar", late: "Terlambat", stopped: "Berhenti" };

/** Staff, whole bank: when the collector last brought data in, per platform, so a stalled platform shows at a glance. */
export function DataFreshness() {
  const { data, error } = useApi<{ platforms: Freshness[]; at: string }>("/api/admin/freshness");
  if (error) return null;
  const troubled = data?.platforms.filter((p) => p.status !== "ok").length ?? 0;
  return (
    <section className={classes.panel} data-freshness>
      <header className={classes.panelHead}>
        <div>
          <h3>Kesegaran data collector</h3>
          <p>{!data ? "Memeriksa…" : troubled ? `${troubled} sumber tidak lancar` : "Semua sumber lancar"} · data terakhir yang masuk ke bank, per platform</p>
        </div>
      </header>
      <div className={classes.fresh}>
        {!data && Array.from({ length: 7 }, (_, i) => <Skeleton key={i} h={54} radius="md" />)}
        {data?.platforms.map((p) => (
          <div key={p.source} className={classes.freshItem} data-status={p.status}
            title={p.lastAt ? `Terakhir masuk ${dayjs(p.lastAt).format("D MMM HH:mm")}` : "Tidak ada data masuk dalam 4 hari terakhir"}>
            <b><i />{p.source === "online" ? "Media online" : sourceLabel(p.source)}</b>
            <span>{p.lastAt ? dayjs(p.lastAt).locale("id").fromNow() : "> 4 hari"} · {STATUS_LABEL[p.status]}</span>
            <small>{formatNumber(p.lastDay)} masuk / 24 jam</small>
          </div>
        ))}
      </div>
    </section>
  );
}
