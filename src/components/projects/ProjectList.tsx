"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Modal, Skeleton } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconEye, IconKey, IconListDetails, IconPlugConnected, IconPlus, IconRobot, IconSearch, IconShieldOff, IconX } from "@tabler/icons-react";
import { api } from "@/lib/api-client";
import { formatNumber } from "@/lib/media/labels";
import { useApi } from "@/lib/useApi";
import { Button, ButtonGroup, StatusPill } from "../ui/Button";
import { CopyKeyButton } from "./CopyKeyButton";
import { formatDate, fromNow } from "@/lib/dates";
import { isRecentlyUsed, scopeRestrictions, useProvinceNames, type ProjectRow } from "./shared";
import { projectPath, projectSettingsPath } from "@/lib/activeProject";
import classes from "./projectList.module.css";
import { Tip } from "../ui/Tip";
import { useRole } from "../shell/RoleContext";
import type { ProjectCount } from "@/app/api/admin/projects/counts/route";

type Filter = "active" | "revoked";

/** The media browser as this key sees it, on the first media type it may read. */
const viewHref = (key: ProjectRow) => projectPath(key.id, `/media/${key.scope.types[0] ?? "social"}`);

function AiCell({ apiKey }: { apiKey: ProjectRow }) {
  const ai = apiKey.classifier;
  if (!ai) return <span className={classes.muted}>—</span>;
  // Paused by the system (e.g. no active client), whether or not the switch is on.
  const autoPaused = !!ai.lastError?.startsWith("Dijeda otomatis");
  const tone = autoPaused ? "warning" : ai.lastError ? "danger" : ai.enabled ? "success" : "warning";
  return (
    <Tip label={ai.lastError ?? `${ai.providerName} · ${formatNumber(ai.processed)} item`}>
      <span className={classes.aiCell}>
        <StatusPill tone={tone}>{autoPaused ? "Dijeda otomatis" : ai.lastError ? "Error" : ai.enabled ? "Aktif" : "Dijeda"}</StatusPill>
        <small>{formatNumber(ai.processed)} item</small>
      </span>
    </Tip>
  );
}

/** Items the project reads from the source bank over the last 30 days (social posts and news). */
function DataCell({ count }: { count?: ProjectCount }) {
  if (!count) return <span className={classes.muted}>—</span>;
  if ("pending" in count) {
    const shares = Object.values(count.matching);
    const done = shares.length ? Math.round((shares.reduce((a, b) => a + b, 0) / shares.length) * 100) : null;
    return <Tip label="Jumlah sedang dihitung; angka muncul otomatis."><span className={classes.muted}>{done !== null && done < 100 ? `Mencocokkan ${done}%` : "Menghitung…"}</span></Tip>;
  }
  const total = (count.social ?? 0) + (count.online ?? 0);
  return (
    <Tip label="Post dan berita yang cocok dengan keyword proyek, 30 hari terakhir">
      <span className={classes.aiCell}>
        <b className={classes.count}>{formatNumber(total)}</b>
        <small>{count.social !== null && `${formatNumber(count.social)} sosmed`}{count.social !== null && count.online !== null && " · "}{count.online !== null && `${formatNumber(count.online)} berita`}</small>
      </span>
    </Tip>
  );
}

function KeyRow({ apiKey, provinceName, onRevoke, callsToday, count }: { apiKey: ProjectRow; provinceName: (code: string) => string; onRevoke: (key: ProjectRow) => void; callsToday?: number; count?: ProjectCount }) {
  const revoked = !!apiKey.revokedAt;
  const recent = isRecentlyUsed(apiKey);
  const restrictions = scopeRestrictions(apiKey.scope, provinceName);
  const href = projectSettingsPath(apiKey.id);

  return (
    <div className={classes.row} role="row" data-revoked={revoked || undefined}>
      <div className={classes.nameCell} role="cell">
        <span className={classes.icon} data-live={(!revoked && recent) || undefined}><IconPlugConnected size={17} /></span>
        <Link href={href} className={classes.name}>
          <b>{apiKey.name}</b>
          <code>{apiKey.prefix}••••</code>
        </Link>
      </div>

      <div className={classes.cell} role="cell" data-label="Kata kunci">
        {apiKey.keywords.length
          ? <span className={classes.chips}>{apiKey.keywords.slice(0, 2).map((w) => <span key={w} className={classes.chip} title={w}>{w}</span>)}{apiKey.keywords.length > 2 && <span className={classes.more}>+{apiKey.keywords.length - 2}</span>}</span>
          : <span className={classes.muted}>Semua</span>}
      </div>

      <div className={classes.cell} role="cell" data-label="Data 30 hari">
        {revoked ? <span className={classes.muted}>—</span> : <DataCell count={count} />}
      </div>

      <div className={classes.cell} role="cell" data-label="Cakupan">
        {restrictions.length ? <Tip label={restrictions.join(" · ")}><span className={classes.clamp}>{restrictions.join(" · ")}</span></Tip> : <span className={classes.muted}>Tanpa batasan</span>}
      </div>

      <div className={classes.cell} role="cell" data-label="AI"><AiCell apiKey={apiKey} /></div>

      <div className={classes.cell} role="cell" data-label="Instansi">
        {apiKey.clients?.length
          ? <Tip label={apiKey.clients.map((c) => `${c.name}${c.active ? "" : " (tidak aktif)"}`).join(", ")}>
              <span className={classes.chips}>
                {apiKey.clients.slice(0, 2).map((c) => <span key={c.id} className={classes.chip} data-off={!c.active || undefined}>{c.name}</span>)}
                {apiKey.clients.length > 2 && <span className={classes.more}>+{apiKey.clients.length - 2}</span>}
              </span>
            </Tip>
          : <span className={classes.muted}>Belum ada</span>}
      </div>

      <div className={classes.cell} role="cell" data-label="Terakhir dipakai">
        {revoked
          ? <StatusPill tone="neutral">Dicabut {formatDate(apiKey.revokedAt!).split(",")[0]}</StatusPill>
          : apiKey.lastUsedAt ? <Tip label={formatDate(apiKey.lastUsedAt)}><span className={classes.aiCell}>{fromNow(apiKey.lastUsedAt)}{callsToday ? <small>{formatNumber(callsToday)} panggilan hari ini</small> : null}</span></Tip> : <span className={classes.muted}>Belum pernah</span>}
      </div>

      <div className={classes.actions} role="cell">
        {!revoked && <Button size="sm" variant="secondary" icon={IconEye} href={viewHref(apiKey)}>Data</Button>}
        <Button size="sm" variant="secondary" icon={IconListDetails} href={href}>Detail Proyek</Button>
        {!revoked && <ButtonGroup>
          <CopyKeyButton keyId={apiKey.id} copyable={apiKey.copyable} iconOnly />
          <Button size="sm" variant="dangerOutline" iconOnly icon={IconShieldOff} onClick={() => onRevoke(apiKey)}>Cabut proyek</Button>
        </ButtonGroup>}
      </div>
    </div>
  );
}

function RevokeModal({ apiKey, onCancel, onConfirm, busy }: { apiKey: ProjectRow | null; onCancel: () => void; onConfirm: () => void; busy: boolean }) {
  return (
    <Modal opened={!!apiKey} onClose={onCancel} centered radius={20} padding={0} withCloseButton={false}
      overlayProps={{ backgroundOpacity: 0.55, blur: 6 }} transitionProps={{ transition: "pop", duration: 200 }}>
      {apiKey && (
        <div className={classes.confirm}>
          <span className={classes.confirmIcon}><IconShieldOff size={22} /></span>
          <b>Cabut proyek &ldquo;{apiKey.name}&rdquo;?</b>
          <p>Aplikasi yang memakai proyek ini langsung tidak bisa mengakses data. Tindakan ini tidak bisa dibatalkan.</p>
          <div className={classes.confirmActions}>
            <Button variant="secondary" block onClick={onCancel}>Batal</Button>
            <Button variant="danger" block icon={IconShieldOff} onClick={onConfirm} loading={busy}>{busy ? "Mencabut…" : "Cabut proyek"}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Today's API calls per project (/api/admin/usage). */
type Usage = { day: string; perKey: Record<string, number> };

/** /projects — every project as a row; creating and editing happen on their own pages. */
export function ProjectList() {
  const role = useRole(); // viewers are read-only: no "Buat proyek"
  const keys = useApi<ProjectRow[]>("/api/admin/projects");
  const usage = useApi<Usage>("/api/admin/usage");
  const counts = useApi<Record<string, ProjectCount>>("/api/admin/projects/counts");
  // A long keyword list is counted in the background: ask again until every number is in.
  const countsPending = !!counts.data && Object.values(counts.data).some((c) => "pending" in c);
  const reloadCounts = counts.reload;
  useEffect(() => {
    if (!countsPending) return;
    const timer = setTimeout(() => void reloadCounts(), 20_000);
    return () => clearTimeout(timer);
  }, [countsPending, counts.data, reloadCounts]);
  const provinceName = useProvinceNames();
  const [filter, setFilter] = useState<Filter>("active");
  const [search, setSearch] = useState("");
  const [revoking, setRevoking] = useState<ProjectRow | null>(null);
  const [busy, setBusy] = useState(false);

  const all = useMemo(() => keys.data ?? [], [keys.data]);
  const active = all.filter((k) => !k.revokedAt);
  const revoked = all.filter((k) => k.revokedAt);
  const usedToday = active.filter(isRecentlyUsed).length;
  const withAi = active.filter((k) => k.classifier?.enabled).length;

  const term = search.trim().toLowerCase();
  const rows = (filter === "active" ? active : revoked).filter((k) =>
    !term || k.name.toLowerCase().includes(term) || k.prefix.toLowerCase().includes(term) || k.keywords.some((w) => w.includes(term)));

  const confirmRevoke = async () => {
    if (!revoking) return;
    setBusy(true);
    try {
      await api(`/api/admin/projects/${revoking.id}`, { method: "DELETE" });
      notifications.show({ color: "gray", message: `Proyek "${revoking.name}" dicabut` });
      setRevoking(null);
      keys.reload();
    } catch (err) {
      notifications.show({ color: "red", message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={classes.page}>
      <header className={classes.hero}>
        <div className={classes.heroGrid} aria-hidden />
        <div className={classes.heroText}>
          <span className={classes.badge}><IconKey size={13} />Pemantauan & API</span>
          <h1>Pro<em>yek</em></h1>
          <p>Proyek dibuat dan diatur admin: keyword, cakupan data, dan kategorisasi AI. Berikan proyek ke instansi di halaman Pengguna; tiap instansi mendapat kunci API sendiri. Kunci di sini adalah kunci internal proyek.</p>
        </div>
        <div className={classes.heroSide}>
          <div className={classes.stats}>
            <div><b>{keys.data ? active.length : "—"}</b><span>Aktif</span></div>
            <div><b>{keys.data ? usedToday : "—"}</b><span>Dipakai 24 jam</span></div>
            <div><b>{keys.data ? withAi : "—"}</b><span>Dengan AI</span></div>
          </div>
          {role !== "viewer" && <Button variant="primary" icon={IconPlus} href="/projects/new">Buat proyek</Button>}
        </div>
      </header>

      <section className={classes.list} role="table" aria-label="Daftar proyek">
        <div className={classes.toolbar}>
          <div className={classes.tabs} role="tablist">
            {([["active", "Aktif", active.length], ["revoked", "Dicabut", revoked.length]] as const).map(([id, label, n]) => (
              <button key={id} type="button" role="tab" aria-selected={filter === id} data-active={filter === id || undefined} onClick={() => setFilter(id)}>
                {label}<span>{n}</span>
              </button>
            ))}
          </div>
          <label className={classes.search}>
            <IconSearch size={15} />
            <input value={search} onChange={(e) => setSearch(e.currentTarget.value)} placeholder="Cari nama, prefix, atau kata kunci" />
            {search && <button type="button" onClick={() => setSearch("")} aria-label="Hapus pencarian"><IconX size={14} /></button>}
          </label>
        </div>

        <div className={classes.head} role="row">
          <span role="columnheader">Proyek</span><span role="columnheader">Kata kunci</span><span role="columnheader">Data 30 hari</span><span role="columnheader">Cakupan</span>
          <span role="columnheader"><IconRobot size={13} />AI</span><span role="columnheader">Instansi</span><span role="columnheader">Terakhir dipakai</span><span role="columnheader">Aksi</span>
        </div>

        {!keys.data ? (
          Array.from({ length: 3 }, (_, i) => <div key={i} className={classes.skeletonRow}><Skeleton h={22} radius="md" /></div>)
        ) : rows.length ? (
          rows.map((k) => <KeyRow key={k.id} apiKey={k} provinceName={provinceName} onRevoke={setRevoking} callsToday={usage.data?.perKey[k.id]} count={counts.data?.[k.id]} />)
        ) : (
          <div className={classes.empty}>
            <IconKey size={24} />
            <b>{term ? "Tidak ada proyek yang cocok" : filter === "active" ? "Belum ada proyek aktif" : "Belum ada proyek yang dicabut"}</b>
            {!term && filter === "active" && role !== "viewer" && <Button variant="primary" size="sm" icon={IconPlus} href="/projects/new">Buat proyek</Button>}
          </div>
        )}
      </section>

      <RevokeModal apiKey={revoking} onCancel={() => setRevoking(null)} onConfirm={confirmRevoke} busy={busy} />
    </div>
  );
}
