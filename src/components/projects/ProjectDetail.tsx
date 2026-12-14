"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CopyButton, Modal, Skeleton, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconUsers,
  IconAdjustmentsHorizontal, IconAlertTriangle, IconArrowLeft, IconChartBar, IconCheck, IconClock, IconCopy, IconDeviceFloppy, IconEye, IconId, IconPlugConnected, IconRefresh, IconRobot, IconShieldLock, IconShieldOff, IconTag, IconTags,
} from "@tabler/icons-react";
import { api, post } from "@/lib/api-client";
import { keyScopeSchema, labelImpact, type KeyScope } from "@/lib/media/keyScope";
import { formatNumber } from "@/lib/media/labels";
import { useApi } from "@/lib/useApi";
import { Button, StatusPill } from "../ui/Button";
import { BalanceCard } from "../aiUsage/BalanceCard";
import { ClassifierResults, ProjectClassifier } from "../classifier/ProjectClassifier";
import { LabelAiSettings } from "../labels/LabelAiSettings";
import { useRole } from "../shell/RoleContext";
import { Segmented } from "../ui/controls";
import { KeyAccess, type KeyAccessRules } from "./KeyAccess";
import { CopyKeyButton } from "./CopyKeyButton";
import { SectionLayout, SectionNav, SectionPanel, type SectionItem } from "./SettingsSections";
import { KeywordTable } from "./KeywordTable";
import { ManualLabelSettings } from "../labels/ManualLabelSettings";
import { DataToggle, keyInputClasses, ScopeParams } from "./ScopeFields";
import { formatDate, fromNow } from "@/lib/dates";
import { scopeRestrictions, useProvinceNames } from "./shared";
import { projectPath } from "@/lib/activeProject";
import classes from "./projects.module.css";
import { BalanceUsage } from "../aiUsage/BalanceUsage";
import { AiCosts } from "../aiUsage/AiCosts";
import { SaveConfirm, type SaveRequest, type SettingChange } from "./SaveConfirm";
import { groupNames, parseKeywordGroups, type KeywordGroups } from "@/lib/media/keywordGroups";

type KeyDetail = {
  /** API calls today and over the last 7 days. */
  calls: { today: number; week: number };
  id: string; name: string; prefix: string; createdBy: string | null; createdAt: string; lastUsedAt: string | null; revokedAt: string | null; scope: KeyScope; keywordGroups: KeywordGroups; copyable: boolean; access: KeyAccessRules;
  classifier: { enabled: boolean; labelledOnly: boolean; providerName: string; model: string; processed: number; lastError: string | null; lastRunAt: string | null } | null;
  /** Clients given this project (set on the Pengguna page); aiPaused: it has clients and none is active. */
  clients: { id: string; name: string; active: boolean }[]; aiPaused: boolean;
  /** How the media pages look for this project (filter drawer). */
  display: { analyzedFilter: boolean; relevanceFilter: boolean };
};
type Tab = "keywords" | "scope" | "ai" | "labels" | "access" | "general" | "danger";
const TABS: Tab[] = ["keywords", "scope", "ai", "labels", "access", "general", "danger"];
/** Tab names of the earlier layout, still in links and bookmarks. */
const OLD_TABS: Record<string, Tab> = { overview: "keywords", identity: "general", security: "access" };
/** The two views of the Kategorisasi AI and Label sections (?view=). */
type AiView = "results" | "settings";
type LabelView = "list" | "ai";
const AI_VIEWS = [{ value: "results", label: "Progres & hasil" }, { value: "settings", label: "Pengaturan" }] as const;
const LABEL_VIEWS = [{ value: "list", label: "Daftar & progres" }, { value: "ai", label: "Pengaturan AI" }] as const;
/** Sections with their own draft, each saved with its own button. */
type DraftSection = "general" | "keywords" | "scope";

const sameScope = (a: KeyScope, b: KeyScope) => JSON.stringify(a) === JSON.stringify(b);
const sameKeywords = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);

function aiStatus(ai: KeyDetail["classifier"]) {
  if (!ai) return { state: "off", text: "Belum diatur" };
  if (ai.lastError) return { state: "error", text: "Error" };
  return { state: ai.enabled ? "on" : "paused", text: `${ai.enabled ? "Aktif" : "Dijeda"} · ${formatNumber(ai.processed)} item` };
}

/** Kategorisasi AI → Progres & hasil: status, provider, the provider balance and costs. */
function AiOverview({ detail, onLabelledOnly, labelledBusy, onSettings }: {
  detail: KeyDetail; onLabelledOnly: (on: boolean) => void; labelledBusy: boolean; onSettings?: () => void;
}) {
  const ai = detail.classifier;
  if (!ai) {
    return (
      <div className={classes.aiEmpty}>
        <span className={classes.aiEmptyIcon}><IconRobot size={22} /></span>
        <b>Kategorisasi AI belum diatur</b>
        <p>Beri setiap post dan berita dalam cakupan proyek ini satu kategori, misalnya 8 Quick Win Kapolri, memakai Claude, DeepSeek, atau penyedia lain.</p>
        {onSettings && <Button variant="primary" icon={IconRobot} onClick={onSettings}>Siapkan kategorisasi AI</Button>}
      </div>
    );
  }
  const status = aiStatus(ai);
  return (
    <div className={classes.aiOverview}>
      <div className={classes.aiStrip}>
        <div className={classes.aiIdentity}>
          <span className={classes.aiIcon} data-state={status.state}><IconRobot size={18} /></span>
          <div>
            <div className={classes.aiTitle}>
              <b>{ai.providerName}</b>
              <StatusPill tone={status.state === "on" ? "success" : status.state === "error" ? "danger" : "warning"}>{ai.lastError ? "Error" : ai.enabled ? "Aktif" : "Dijeda"}</StatusPill>
            </div>
            <span>{ai.model} · {formatNumber(ai.processed)} item · {ai.lastRunAt ? `jalan ${fromNow(ai.lastRunAt)}` : "belum pernah jalan"}</span>
          </div>
        </div>
        <BalanceCard keyId={detail.id} onDark compact />
        <div className={classes.aiActions}>
          <Button size="sm" onDark variant="secondary" icon={IconEye} href={projectPath(detail.id, `/media/${detail.scope.types[0] ?? "social"}`)}>Lihat hasil</Button>
        </div>
      </div>
      {ai.lastError && <div className={classes.warning}><IconAlertTriangle size={17} />{ai.lastError}</div>}
      <DataToggle title="Hanya yang sudah dikategorisasi" checked={ai.labelledOnly} disabled={!!detail.revokedAt || labelledBusy} onChange={onLabelledOnly}
        description="Aplikasi dan halaman proyek hanya menerima item yang sudah diberi kategori oleh AI. Tersimpan otomatis." />
      <BalanceUsage keyId={detail.id} />
      <AiCosts keyId={detail.id} />
    </div>
  );
}

/** /projects/[id]/settings — a project's settings, grouped in a side sub-menu; each section saves on its own. */
export function ProjectDetail({ keyId }: { keyId: string }) {
  const router = useRouter();
  const detail = useApi<KeyDetail>(`/api/admin/projects/${keyId}`);
  const provinceName = useProvinceNames();
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get("tab") ?? "";
  const tab: Tab = TABS.includes(requestedTab as Tab) ? requestedTab as Tab : OLD_TABS[requestedTab] ?? "keywords";
  const setTab = (next: Tab, view?: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    if (view) url.searchParams.set("view", view); else url.searchParams.delete("view");
    window.history.pushState(null, "", url);
  };
  // Viewers read the settings but change nothing: no AI settings views.
  const canEdit = useRole() !== "viewer";
  const [name, setName] = useState("");
  const [scope, setScope] = useState<KeyScope | null>(null);
  const [busy, setBusy] = useState(false);
  const [quickBusy, setQuickBusy] = useState(false);
  /** Settings that save at once (switches): media page filters and "only categorised". */
  const saveNow = async (url: string, body: unknown, message: string) => {
    setQuickBusy(true);
    try {
      await post(url, body, "PUT");
      await detail.reload();
      notifications.show({ color: "teal", message });
    } catch (e) {
      notifications.show({ color: "red", message: (e as Error).message });
    } finally {
      setQuickBusy(false);
    }
  };
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [rotated, setRotated] = useState<string | null>(null);

  const draftKey = `signalbase:key-draft:${keyId}`;
  const initialized = useRef(false);
  // Restore only drafts based on this exact saved configuration.
  // This also preserves edits when browser Back leaves the page.

  useEffect(() => {
    if (!detail.data) return;
    if (!initialized.current) {
      initialized.current = true;
      try {
        const raw = sessionStorage.getItem(draftKey);
        if (raw) {
          const draft = JSON.parse(raw);
          const parsed = keyScopeSchema.safeParse(draft.scope);
          if (!detail.data.revokedAt && draft.base === JSON.stringify([detail.data.name, detail.data.scope]) && typeof draft.name === "string" && parsed.success) {
            setName(draft.name);
            setScope(parsed.data);
            notifications.show({ color: "blue", message: "Perubahan yang belum disimpan dipulihkan dari sesi ini." });
            return;
          }
          sessionStorage.removeItem(draftKey);
        }
      } catch { /* Storage may be unavailable; the navigation guard still works. */ }
    }
    setName(detail.data.name);
    setScope(detail.data.scope);
    setGroups(detail.data.keywordGroups ?? {});
  }, [detail.data, draftKey]);

  const data = detail.data;
  const revoked = !!data?.revokedAt;
  const ready = !!data && !!scope;

  const [confirmSave, setConfirmSave] = useState<(SaveRequest & { section: DraftSection }) | null>(null);
  // Keyword groups: how the Kata kunci section sorts and counts the list; no effect on the data or the AI.
  const [groups, setGroups] = useState<KeywordGroups>({});

  const nameChanged = ready && name.trim() !== data.name;
  const keywordsChanged = ready && !sameKeywords(scope.keywords, data.scope.keywords);
  // Everything in the scope except the keywords, which have their own section.
  const paramsChanged = ready && !sameScope({ ...scope, keywords: [] }, { ...data.scope, keywords: [] });
  const groupsChanged = ready && JSON.stringify(parseKeywordGroups(groups, scope.keywords)) !== JSON.stringify(data.keywordGroups ?? {});
  const changed: Record<DraftSection, boolean> = { general: nameChanged, keywords: keywordsChanged || groupsChanged, scope: paramsChanged };
  const dirty = changed.general || changed.keywords || changed.scope;
  const restrictions = scope ? scopeRestrictions(scope, provinceName) : [];

  useEffect(() => {
    if (!dirty || revoked) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const onLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
      const next = new URL(link.href, window.location.href);
      if (next.pathname === window.location.pathname && next.search === window.location.search) return;
      if (!window.confirm("Ada perubahan yang belum disimpan. Tinggalkan halaman dan buang perubahan?")) {
        event.preventDefault(); event.stopPropagation();
      } else {
        try { sessionStorage.removeItem(draftKey); } catch { /* Storage is optional. */ }
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", onLink, true);
    return () => { window.removeEventListener("beforeunload", beforeUnload); document.removeEventListener("click", onLink, true); };
  }, [dirty, revoked, draftKey]);

  useEffect(() => {
    if (!ready) return;
    try {
      if (dirty && !revoked) sessionStorage.setItem(draftKey, JSON.stringify({ base: JSON.stringify([data.name, data.scope]), name, scope }));
      else sessionStorage.removeItem(draftKey);
    } catch { /* Editing remains available when session storage is disabled. */ }
  }, [ready, dirty, revoked, draftKey, data, name, scope]);

  /** What a section saves: its own fields on top of the saved values of the others. */
  const payload = (section: DraftSection) => {
    if (!scope || !data) return null;
    if (section === "general") return { name: name.trim(), scope: data.scope, keywordGroups: data.keywordGroups ?? {} };
    if (section === "keywords") return { name: data.name, scope: { ...data.scope, keywords: scope.keywords }, keywordGroups: parseKeywordGroups(groups, scope.keywords) };
    return { name: data.name, scope: { ...scope, keywords: data.scope.keywords }, keywordGroups: data.keywordGroups ?? {} };
  };

  /** Puts a section's fields back to what is saved. */
  const reset = (section: DraftSection) => {
    if (!data || !scope) return;
    if (section === "general") setName(data.name);
    else if (section === "keywords") { setScope({ ...scope, keywords: data.scope.keywords }); setGroups(data.keywordGroups ?? {}); }
    else setScope({ ...data.scope, keywords: scope.keywords });
  };

  /** A section's changes shown as before → after, for the confirmation dialog. */
  const describeChanges = (section: DraftSection): SettingChange[] => {
    if (!scope || !data) return [];
    const onOff = (v: boolean) => (v ? "Nyala" : "Mati");
    const list = (v: string[]) => (v.length ? v.join(" · ") : "Tanpa batasan");
    const changes: SettingChange[] = [];
    if (section === "keywords") {
      if (keywordsChanged) changes.push({ label: "Kata kunci", before: data.scope.keywords.join(", ") || "Tidak dibatasi", after: scope.keywords.join(", ") || "Tidak dibatasi" });
      if (groupsChanged) {
        const names = (g: KeywordGroups) => groupNames(scope.keywords, g).join(" · ") || "Tanpa kelompok";
        changes.push({ label: "Kelompok kata kunci", before: names(data.keywordGroups ?? {}), after: names(parseKeywordGroups(groups, scope.keywords)) });
      }
    }
    if (section === "scope") {
      if (scope.analyzedOnly !== data.scope.analyzedOnly) changes.push({ label: "Hanya sudah dianalisis", before: onOff(data.scope.analyzedOnly), after: onOff(scope.analyzedOnly) });
      const rest = (s: KeyScope) => ({ ...s, keywords: [], analyzedOnly: false });
      if (!sameScope(rest(scope), rest(data.scope))) {
        changes.push({ label: "Cakupan data", before: list(scopeRestrictions(rest(data.scope), provinceName)), after: list(scopeRestrictions(rest(scope), provinceName)) });
      }
    }
    return changes;
  };

  const persist = async (section: DraftSection) => {
    const body = payload(section);
    if (!body) return;
    setBusy(true);
    try {
      const { aiRestarted, aiExtended } = await post(`/api/admin/projects/${keyId}`, body, "PATCH") as { aiRestarted: boolean; aiExtended: boolean };
      notifications.show({ color: "teal", message: aiRestarted ? "Disimpan. Kategorisasi AI diulang dari awal." : aiExtended ? "Disimpan. Label tetap; post tambahan akan dilabeli bertahap." : "Perubahan disimpan" });
      setConfirmSave(null);
      await detail.reload();
    } catch (err) {
      notifications.show({ color: "red", message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  /** Name saves straight away; keywords and scope first show what changes and what happens to the AI labels. */
  const save = (section: DraftSection) => {
    if (!scope || !data) return;
    if (section === "general") {
      if (name.trim().length < 2) return notifications.show({ color: "red", message: "Nama minimal 2 karakter" });
      return persist("general");
    }
    const next = payload(section)!.scope;
    setConfirmSave({ section, changes: describeChanges(section), ai: data.classifier ? { impact: labelImpact(next, data.scope), labels: data.classifier.processed } : null });
  };

  /** Save / cancel under a section with its own draft, shown only while it has changes. */
  const footer = (section: DraftSection) => (changed[section] && !revoked ? (
    <>
      <span className={classes.unsaved} role="status"><IconAlertTriangle size={15} />Belum disimpan</span>
      <Button variant="secondary" onDark onClick={() => reset(section)} disabled={busy}>Batalkan</Button>
      <Button variant="primary" icon={IconDeviceFloppy} onClick={() => save(section)} loading={busy}>{busy ? "Menyimpan…" : "Simpan"}</Button>
    </>
  ) : undefined);

  const rotate = async () => {
    setBusy(true);
    try {
      const { key } = await post(`/api/admin/projects/${keyId}/rotate`, {}) as { key: string };
      setConfirmRotate(false);
      setRotated(key);
      await detail.reload();
    } catch (err) {
      notifications.show({ color: "red", message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    setBusy(true);
    try {
      await api(`/api/admin/projects/${keyId}`, { method: "DELETE" });
      notifications.show({ color: "gray", message: `Proyek "${data?.name}" dicabut` });
      router.push("/projects");
    } catch (err) {
      notifications.show({ color: "red", message: (err as Error).message });
      setBusy(false);
    }
  };

  if (detail.error) {
    return (
      <div className={classes.page}>
        <Link href="/projects" className={classes.back}><IconArrowLeft size={16} />Proyek</Link>
        <div className={classes.empty}><b>{detail.error}</b></div>
      </div>
    );
  }

  const requestedView = searchParams.get("view");
  const aiView: AiView = canEdit && (requestedView === "settings" || (!requestedView && data && !data.classifier)) ? "settings" : "results";
  const labelView: LabelView = canEdit && requestedView === "ai" ? "ai" : "list";
  const groupCount = scope ? groupNames(scope.keywords, parseKeywordGroups(groups, scope.keywords)).length : 0;
  const access = data?.access;
  const accessSummary = access ? [
    access.ips.length ? `${access.ips.length} IP` : "",
    access.origins.length ? `${access.origins.length} domain` : "",
    access.until ? `sampai ${formatDate(access.until)}` : "",
  ].filter(Boolean).join(" · ") || "Tanpa pembatasan" : "";
  const items: SectionItem<Tab>[] = ready ? [
    { id: "keywords", label: "Kata kunci", icon: IconTag, badge: changed.keywords ? "diubah" : undefined,
      summary: scope.keywords.length ? `${formatNumber(scope.keywords.length)} kata kunci${groupCount ? ` · ${groupCount} kelompok` : ""}` : "Tidak dibatasi kata kunci" },
    { id: "scope", label: "Cakupan data", icon: IconAdjustmentsHorizontal, summary: restrictions.length ? restrictions.join(" · ") : "Tanpa batasan", badge: changed.scope ? "diubah" : undefined },
    { id: "ai", label: "Kategorisasi AI", icon: IconRobot, summary: aiStatus(data.classifier).text },
    { id: "labels", label: "Label", icon: IconTags, summary: "Label manual dan pelabelan AI" },
    { id: "access", label: "Akses API", icon: IconShieldLock, summary: revoked ? "Proyek sudah dicabut" : accessSummary },
    { id: "general", label: "Umum", icon: IconId, summary: name.trim() || "—", badge: changed.general ? "diubah" : undefined },
    ...(revoked ? [] : [{ id: "danger" as const, label: "Zona bahaya", icon: IconAlertTriangle, summary: "Buat ulang kunci, cabut proyek", tone: "danger" as const }]),
  ] : [];

  return (
    <div className={classes.page}>
      <Link href="/projects" className={classes.back}><IconArrowLeft size={16} />Proyek</Link>

      {!ready ? <Skeleton h={120} radius={22} /> : (
        <header className={classes.detailHero}>
          <div className={classes.heroGlow} aria-hidden />
          <span className={classes.heroIcon} data-live={(!revoked && !!data.lastUsedAt) || undefined}><IconPlugConnected size={22} /></span>
          <div className={classes.detailTitle}>
            <div className={classes.titleLine}>
              <h1>{data.name}</h1>
              <StatusPill tone={revoked ? "neutral" : "success"}>{revoked ? "Dicabut" : "Aktif"}</StatusPill>
            </div>
            <code>{data.prefix}••••••••</code>
            <ul className={classes.heroMeta}>
              <li><IconClock size={13} />{data.lastUsedAt ? `Dipakai ${fromNow(data.lastUsedAt)}` : "Belum pernah dipakai"}</li>
              <li><IconChartBar size={13} /><b>{formatNumber(data.calls.today)}</b>&nbsp;panggilan API hari ini · {formatNumber(data.calls.week)} dalam 7 hari</li>
              <li><IconUsers size={13} />{data.clients.length
                ? <>Instansi: {data.clients.map((c, i) => <span key={c.id}>{i ? ", " : ""}<b style={c.active ? undefined : { opacity: .55, textDecoration: "line-through" }}>{c.name}</b></span>)}</>
                : <>Belum diberikan ke instansi · <Link href="/users" style={{ color: "inherit" }}>atur di Pengguna</Link></>}</li>
              {data.aiPaused && <li><IconRobot size={13} />AI dijeda: tidak ada instansi aktif</li>}
            </ul>
          </div>
          {!revoked && (
            <div className={classes.heroActions}>
              <Button onDark variant="secondary" icon={IconEye} href={projectPath(data.id, `/media/${data.scope.types[0] ?? "social"}`)}>Lihat data</Button>
              <CopyKeyButton keyId={data.id} copyable={data.copyable} size="md" onDark label="Salin kunci" />
            </div>
          )}
        </header>
      )}

      {ready && (
        <SectionLayout nav={<SectionNav items={items} active={tab} onSelect={setTab} />}>
          {tab === "keywords" && (
            <SectionPanel icon={IconTag} title="Kata kunci" description="Aplikasi hanya menerima post dan berita yang menyebut salah satu kata kunci." footer={footer("keywords")}>
              <KeywordTable keyId={data.id} scope={scope} saved={data.scope.keywords} onChange={setScope} groups={groups} onGroupsChange={setGroups} disabled={revoked || busy} />
              {keywordsChanged && data.classifier && (labelImpact({ ...data.scope, keywords: scope.keywords }, data.scope) === "restart"
                ? <div className={classes.warning}><IconAlertTriangle size={17} />Menghapus kata kunci akan mengulang kategorisasi AI dari awal, karena sebagian post berlabel tidak lagi masuk proyek.</div>
                : <div className={classes.stepHint}>Label kategorisasi AI tetap dipakai. Post yang masuk lewat kata kunci baru dilabeli bertahap; post yang sudah berlabel tidak diproses ulang.</div>)}
            </SectionPanel>
          )}

          {tab === "scope" && (
            <SectionPanel icon={IconAdjustmentsHorizontal} title="Cakupan data" description="Batasan tetap yang dikunci di server. Aplikasi bisa menyaring lebih sempit, tapi tidak bisa melewatinya." footer={footer("scope")}>
              <fieldset disabled={revoked || busy} className={classes.fieldset}><ScopeParams bare scope={scope} onChange={setScope} /></fieldset>
              {/* Only a change that lets in different items invalidates the stored AI labels; the "analysed only" switch doesn't. */}
              {paramsChanged && data.classifier && (() => {
                const impact = labelImpact({ ...scope, keywords: data.scope.keywords }, data.scope);
                if (impact === "keep") return <div className={classes.stepHint}>Label kategorisasi AI tetap dipakai. Item yang belum dianalisis hanya disembunyikan dari API.</div>;
                if (impact === "extend") return <div className={classes.stepHint}>Label kategorisasi AI tetap dipakai. Post yang belum dianalisis ikut masuk dan dilabeli bertahap; post yang sudah berlabel tidak diproses ulang.</div>;
                return <div className={classes.warning}><IconAlertTriangle size={17} />Perubahan ini memasukkan data yang berbeda, jadi kategorisasi AI akan diulang dari awal agar label sesuai cakupan baru.</div>;
              })()}
            </SectionPanel>
          )}

          {tab === "ai" && canEdit && <Segmented<AiView> value={aiView} options={AI_VIEWS} onChange={(v) => setTab("ai", v)} label="Tampilan Kategorisasi AI" />}
          {tab === "ai" && aiView === "results" && (
            <SectionPanel icon={IconRobot} title="Kategorisasi AI" description="Setiap item dalam cakupan proyek diberi satu kategori oleh AI, lalu dikirim lewat API sebagai classification. Prompt, kategori, dan penyedia diatur di Pengaturan.">
              <AiOverview detail={data} labelledBusy={quickBusy} onSettings={canEdit ? () => setTab("ai", "settings") : undefined}
                onLabelledOnly={(on) => saveNow(`/api/admin/projects/${keyId}/labelled-only`, { value: on }, on ? "Hanya item yang sudah dikategorisasi yang diterima" : "Semua item diterima, juga yang belum dikategorisasi")} />
            </SectionPanel>
          )}
          {tab === "ai" && aiView === "results" && data.classifier?.enabled && <ClassifierResults keyId={data.id} />}
          {tab === "ai" && aiView === "settings" && <ProjectClassifier keyId={data.id} onSaved={detail.reload} />}

          {tab === "labels" && canEdit && <Segmented<LabelView> value={labelView} options={LABEL_VIEWS} onChange={(v) => setTab("labels", v)} label="Tampilan Label" />}
          {tab === "labels" && labelView === "list" && (
            <SectionPanel icon={IconTags} title="Label" description="Pilihan label yang diberikan pada tiap post atau berita proyek ini, oleh admin atau pelabelan AI. Terpisah dari kategorisasi AI.">
              <ManualLabelSettings keyId={data.id} resultType={data.scope.types[0] ?? "social"} />
            </SectionPanel>
          )}
          {tab === "labels" && labelView === "ai" && <LabelAiSettings keyId={data.id} />}

          {tab === "access" && (
            <SectionPanel icon={IconShieldLock} title="Akses API" description="Kunci API proyek ini dan dari mana saja kunci itu boleh dipakai.">
              {revoked ? (
                <p className={classes.stepHint}>Proyek ini dicabut pada {formatDate(data.revokedAt!)}. Aplikasi yang memakainya mendapat 401.</p>
              ) : (
                <>
                  <div className={classes.keyBox}>
                    <div>
                      <b>Kunci API</b>
                      <p>{data.copyable ? "Pasang di aplikasi yang memanggil API. Perlakukan seperti kata sandi." : "Kunci proyek ini dibuat sebelum penyimpanan terenkripsi, jadi nilainya tidak bisa disalin. Buat ulang kunci di Zona bahaya untuk mendapat nilai baru yang bisa disalin."}</p>
                    </div>
                    <CopyKeyButton keyId={data.id} copyable={data.copyable} size="md" onDark label="Salin kunci" />
                  </div>
                  <KeyAccess keyId={data.id} saved={data.access} onSaved={detail.reload} />
                </>
              )}
            </SectionPanel>
          )}

          {tab === "general" && (
            <SectionPanel icon={IconId} title="Nama proyek" description="Nama tampilan proyek. Kunci API tidak berubah, jadi aplikasi tidak perlu diperbarui." footer={footer("general")}>
              <TextInput classNames={keyInputClasses} label="Nama proyek" value={name} disabled={revoked || busy} maxLength={80} onChange={(e) => setName(e.currentTarget.value)} />
              <p className={classes.stepHint}>Dibuat {formatDate(data.createdAt)}{data.createdBy && <> oleh <b>{data.createdBy}</b></>}.</p>
            </SectionPanel>
          )}
          {tab === "general" && (
            <SectionPanel icon={IconAdjustmentsHorizontal} title="Tampilan halaman media" description="Pilihan filter yang muncul untuk proyek ini di Filter lanjutan. Tersimpan otomatis.">
              <DataToggle title="Filter Label emosi" description="Pilihan Sudah dianalisis / Belum / Semua. Mati: tidak ditampilkan, hasil tetap hanya yang sudah dianalisis."
                checked={data.display.analyzedFilter} disabled={revoked || quickBusy} onChange={(on) => saveNow(`/api/admin/projects/${keyId}/display`, { analyzedFilter: on }, `Filter Label emosi ${on ? "ditampilkan" : "disembunyikan"}`)} />
              <DataToggle title="Filter Relevansi" description="Pilihan Relevan / Watchlist / Tidak relevan / Semua (media sosial). Mati: tidak ditampilkan, post tidak relevan tetap disembunyikan."
                checked={data.display.relevanceFilter} disabled={revoked || quickBusy} onChange={(on) => saveNow(`/api/admin/projects/${keyId}/display`, { relevanceFilter: on }, `Filter Relevansi ${on ? "ditampilkan" : "disembunyikan"}`)} />
            </SectionPanel>
          )}

          {tab === "danger" && !revoked && (
            <SectionPanel icon={IconAlertTriangle} title="Zona bahaya" description="Tindakan yang langsung memutus aplikasi yang memakai proyek ini.">
              <div className={classes.keyBox}>
                <div>
                  <b>Buat ulang kunci</b>
                  <p>Membuat nilai kunci baru. Nilai lama langsung tidak berlaku, jadi aplikasi harus diperbarui. Nama, cakupan, dan hasil kategorisasi AI tetap.</p>
                </div>
                <Button onDark variant="secondary" icon={IconRefresh} disabled={busy} onClick={() => setConfirmRotate(true)}>Buat ulang kunci</Button>
              </div>
              <div className={classes.dangerBox}>
                <div><b>Cabut proyek</b><p>Aplikasi yang memakai proyek ini langsung kehilangan akses. Tidak bisa dibatalkan; buat proyek baru bila perlu.</p></div>
                <Button variant="danger" icon={IconShieldOff} disabled={busy} onClick={() => setConfirmRevoke(true)}>Cabut proyek</Button>
              </div>
            </SectionPanel>
          )}
        </SectionLayout>
      )}

      <SaveConfirm request={confirmSave} onClose={() => setConfirmSave(null)} onConfirm={() => confirmSave && persist(confirmSave.section)} loading={busy} />

      <Modal aria-label={rotated ? "Proyek baru" : "Konfirmasi buat ulang kunci"} opened={confirmRotate || !!rotated} onClose={() => { setConfirmRotate(false); setRotated(null); }} centered size={rotated ? "lg" : "md"} radius={20} padding={0}
        withCloseButton={false} overlayProps={{ backgroundOpacity: 0.55, blur: 6 }} transitionProps={{ transition: "pop", duration: 200 }}>
        {rotated ? (
          <div className={classes.confirm}>
            <span className={classes.confirmIcon} data-tone="success"><IconRefresh size={22} /></span>
            <b>Kunci baru untuk &ldquo;{data?.name}&rdquo;</b>
            <p>Nilai lama sudah tidak berlaku. Pasang nilai ini di aplikasi; nilai ini tetap bisa disalin lagi dari halaman ini.</p>
            <div className={classes.secret}><code>{rotated}</code>
              <CopyButton value={rotated}>{({ copied, copy }) => <Button variant="primary" icon={copied ? IconCheck : IconCopy} onClick={copy}>{copied ? "Tersalin" : "Salin"}</Button>}</CopyButton>
            </div>
            <div className={classes.confirmActions}><Button variant="secondary" block onClick={() => setRotated(null)}>Selesai</Button></div>
          </div>
        ) : (
          <div className={classes.confirm}>
            <span className={classes.confirmIcon} data-tone="warning"><IconRefresh size={22} /></span>
            <b>Buat ulang kunci &ldquo;{data?.name}&rdquo;?</b>
            <p>Nilai kunci yang sekarang langsung berhenti berlaku. Aplikasi yang memakainya mendapat 401 sampai diperbarui dengan nilai baru.</p>
            <div className={classes.confirmActions}>
              <Button variant="secondary" block onClick={() => setConfirmRotate(false)}>Batal</Button>
              <Button variant="primary" block icon={IconRefresh} onClick={rotate} loading={busy}>{busy ? "Membuat…" : "Buat ulang"}</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal aria-label="Konfirmasi cabut proyek" opened={confirmRevoke} onClose={() => setConfirmRevoke(false)} centered radius={20} padding={0} withCloseButton={false}
        overlayProps={{ backgroundOpacity: 0.55, blur: 6 }} transitionProps={{ transition: "pop", duration: 200 }}>
        <div className={classes.confirm}>
          <span className={classes.confirmIcon}><IconShieldOff size={22} /></span>
          <b>Cabut proyek &ldquo;{data?.name}&rdquo;?</b>
          <p>Aplikasi yang memakai proyek ini langsung tidak bisa mengakses data. Tindakan ini tidak bisa dibatalkan.</p>
          <div className={classes.confirmActions}>
            <Button variant="secondary" block onClick={() => setConfirmRevoke(false)}>Batal</Button>
            <Button variant="danger" block icon={IconShieldOff} onClick={revoke} loading={busy}>{busy ? "Mencabut…" : "Cabut proyek"}</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
