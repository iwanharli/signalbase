"use client";
import { useEffect, useState } from "react";
import { notifications } from "@mantine/notifications";
import { IconAlertTriangle, IconCheck, IconClock, IconTrash } from "@tabler/icons-react";
import dayjs from "dayjs";
import "dayjs/locale/id";
import relativeTime from "dayjs/plugin/relativeTime";
import { api, post } from "@/lib/api-client";
import { categoriesForType, NO_CATEGORY, type Category } from "@/lib/ai/classifier";
import { sharePct } from "@/lib/ai/progress";
import { formatNumber, MEDIA_TYPE_LABEL } from "@/lib/media/labels";
import { MEDIA_TYPES, type MediaType } from "@/lib/media/types";
import { useApi } from "@/lib/useApi";
import { ClassifierEditor, draftProblems, emptyDraft, estimateUrl, money, type ClassifierDraft, type Estimate } from "./ClassifierEditor";
import classes from "./projectClassifier.module.css";
import { RestartConfirm, type RestartRequest } from "./RestartConfirm";
import { ReviewPanel } from "./ReviewPanel";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { Button } from "../ui/Button";
import { BalanceCard } from "../aiUsage/BalanceCard";
import { AiBlock, AiDangerZone, AiSaveRow, AiStatusCard } from "../projects/AiSettingsFrame";
import { Skeleton } from "@mantine/core";

dayjs.extend(relativeTime);

type Cursor = { newest?: { ts: string }; oldest?: { ts: string }; backfillDone?: boolean };
type StoredProvider = { kind: ClassifierDraft["provider"]["kind"]; baseUrl: string | null; model: string; apiKeyHint: string };
type StoredFallback = StoredProvider | null;
type ClassifierState = Omit<ClassifierDraft, "provider" | "fallback"> & {
  provider: StoredProvider; fallback: StoredFallback; cursors: Partial<Record<MediaType, Cursor>>;
  processed: number; failed: number; todayCount: number; todayDate: string; lastError: string | null; lastRunAt: string | null;
};
type Response = {
  key: { id: string; name: string; prefix: string; revokedAt: string | null; scope: { types: MediaType[] } };
  classifier: ClassifierState | null;
  counts: { type: MediaType; category: string; n: number }[];
  lowConfidence: number;
};

const REFRESH_MS = 30_000;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

// Same rounding as the progress dock (sharePct), so both show the same number.
const pct = (n: number, total: number | null) => (total ? sharePct(n, total) : 0);

/** The "Progres kategorisasi" card: overall share, counts and the last error. Full width, right under the page title. */
function OverallProgress({ state, counts, e }: { state: ClassifierState; counts: Response["counts"]; e: Estimate | null }) {
  const todayCount = state.todayDate === today() ? state.todayCount : 0;
  const done = counts.reduce((sum, c) => sum + c.n, 0);
  const inRange = e ? (e.social ?? 0) + (e.online ?? 0) : null;

  return (
    <section className={classes.overallSection}>
      <div className={`${classes.overall} ${classes.overallWide}`}>
        <div className={classes.overallHead}>
          <small>Progres kategorisasi</small>
          <span className={classes.pct}>{inRange === null ? "…" : `${pct(done, inRange)}%`}</span>
        </div>
        <b className={classes.overallValue}>{formatNumber(done)}<span> / {inRange === null ? "…" : formatNumber(inRange)} item</span></b>
        <span className={classes.meter}><i style={{ width: `${inRange ? pct(done, inRange) : 0}%` }} /></span>
        <dl className={classes.facts}>
          <div><dt>Hari ini</dt><dd>{formatNumber(todayCount)}</dd></div>
          <div><dt>Terlewat</dt><dd data-warn={state.failed > 0 || undefined}>{formatNumber(state.failed)}</dd></div>
          <div><dt>Terakhir jalan</dt><dd>{state.lastRunAt ? dayjs(state.lastRunAt).locale("id").fromNow() : "—"}</dd></div>
          <div><dt>Biaya / 1.000</dt><dd>{e?.cost ? money(e.cost.perThousand, e.cost.currency) : "—"}</dd></div>
        </dl>
      </div>

      {state.lastError && <div className={classes.error}><IconAlertTriangle size={16} />{state.lastError}</div>}
    </section>
  );
}

/** Per media type: how far it has got and the category bars. */
function Progress({ state, counts, types, e }: { state: ClassifierState; counts: Response["counts"]; types: MediaType[]; e: Estimate | null }) {
  return (
    <section className={classes.progress}>
      {types.map((type) => {
        const cursor = state.cursors?.[type];
        const typeCounts = counts.filter((c) => c.type === type);
        const total = typeCounts.reduce((sum, c) => sum + c.n, 0);
        const typeRange = e ? e[type] : null;
        const max = Math.max(1, ...typeCounts.map((c) => c.n));
        const categories = categoriesForType(state, type) as Category[];
        const labels = new Map([...categories.map((c) => [c.code, c.label] as const), [NO_CATEGORY, "Tidak termasuk"]]);
        const order = [...categories.map((c) => c.code), NO_CATEGORY];
        return (
          <div key={type} className={classes.typeBlock}>
            <header>
              <b>{MEDIA_TYPE_LABEL[type]}</b>
              <span data-done={cursor?.backfillDone || undefined}>
                {cursor?.backfillDone ? <><IconCheck size={12} />Selesai · mengikuti data baru</>
                  : cursor?.oldest ? <><IconClock size={12} />Mundur ke {dayjs(cursor.oldest.ts).locale("id").format("D MMM, HH:mm")}</>
                  : <><IconClock size={12} />Menunggu worker</>}
              </span>
              <small><b>{formatNumber(total)}</b>{typeRange != null && <> / {formatNumber(typeRange)}</>}</small>
            </header>
            {typeRange != null && <span className={classes.meter} data-thin><i style={{ width: `${pct(total, typeRange)}%` }} /></span>}
            <div className={classes.bars}>
              {order.map((code) => {
                const n = typeCounts.find((c) => c.category === code)?.n ?? 0;
                return (
                  <div key={code} className={classes.bar} data-none={code === NO_CATEGORY || undefined} data-empty={n === 0 || undefined}>
                    <span className={classes.barCode}>{code === NO_CATEGORY ? "—" : code}</span>
                    <span className={classes.barLabel} title={labels.get(code)}>{labels.get(code)}</span>
                    <span className={classes.barTrack}><i style={{ width: `${(n / max) * 100}%` }} /></span>
                    <span className={classes.barValue}>{formatNumber(n)}</span>
                    <span className={classes.barPct}>{total ? `${Math.round((n / total) * 100)}%` : "—"}</span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** Placeholder shaped like the editor: provider block, fields, prompt, category rows. */
function EditorSkeleton() {
  return (
    <div className={classes.skeleton} aria-hidden>
      <div className={classes.skBox}>
        <i style={{ width: "28%" }} />
        <div className={classes.skRow}><i data-pill /><i data-pill /><i data-pill /><i data-pill /></div>
        <div className={classes.skRow}><i data-field /><i data-field /></div>
        <i data-field />
      </div>
      <i style={{ width: "18%" }} />
      <i data-area />
      {[0, 1, 2].map((n) => <div key={n} className={classes.skRow}><i data-code /><i data-field style={{ flex: 1 }} /></div>)}
    </div>
  );
}

/** Placeholder shaped like the progress panel: stat tiles and category bars. */
function ProgressSkeleton() {
  return (
    <div className={`${classes.progress} ${classes.skeletonLight}`} aria-hidden>
      <div className={classes.stats}>{[0, 1, 2, 3].map((n) => <div key={n}><i style={{ width: "50%", height: 20 }} /><i style={{ width: "70%" }} /></div>)}</div>
      {[0, 1, 2, 3, 4, 5].map((n) => <div key={n} className={classes.skBar}><i data-code /><i style={{ width: `${70 - n * 9}%` }} /></div>)}
    </div>
  );
}

/**
 * Progress of a project's AI categorisation: the "Progres kategorisasi" card, then the per-type bars beside the review
 * panel. Shown on the project page under the Kategorisasi AI card; refreshes while open. Nothing unless it is switched on.
 */
export function ClassifierResults({ keyId }: { keyId: string }) {
  const data = useApi<Response>(`/api/admin/projects/${keyId}/classifier`);
  const reload = data.reload;
  useEffect(() => {
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);
  const state = data.data?.classifier;
  // Counting the scope is slow, so it is fetched once and shared by the overall card and the per-type blocks.
  const estimate = useApi<Estimate>(state ? estimateUrl(keyId, state.startFrom ?? null) : null);
  if (!data.data) return <ProgressSkeleton />;
  if (!state?.enabled) return null;
  const key = data.data.key;
  const types = key.scope.types.length ? key.scope.types : [...MEDIA_TYPES];
  return (
    <>
      <OverallProgress state={state} counts={data.data.counts} e={estimate.data} />
      <div className={classes.results}>
        <Progress state={state} counts={data.data.counts} types={types} e={estimate.data} />
        <ReviewPanel keyId={keyId} types={types} low={data.data.lowConfidence} onRetried={data.reload}
          none={data.data.counts.filter((c) => c.category === NO_CATEGORY).reduce((s, c) => s + c.n, 0)} />
      </div>
    </>
  );
}

/** The editor blocks in page order (their numbers). */
const BLOCK_ORDER = ["provider", "instructions", "data", "cost"];

/** The editor's draft for stored settings (API keys blank: an empty key keeps the stored one), or a new one. */
function storedDraft(c: ClassifierState | null): ClassifierDraft {
  return c
    ? { provider: { kind: c.provider.kind, baseUrl: c.provider.baseUrl ?? "", model: c.provider.model, apiKey: "" },
        fallback: c.fallback ? { kind: c.fallback.kind, baseUrl: c.fallback.baseUrl ?? "", model: c.fallback.model, apiKey: "" } : null, enabled: c.enabled, prompt: c.prompt, categories: c.categories, onlineCategories: c.onlineCategories ?? null, labelledOnly: c.labelledOnly ?? false, minBalance: c.minBalance ?? null, dailyBudget: c.dailyBudget ?? null, startFrom: c.startFrom ?? null }
    : emptyDraft();
}

/** Status card of a project's AI categorisation (both views of Kategorisasi AI): on/off at once, with the saved settings. */
export function ClassifierStatus({ keyId, data, onChanged, actions, readOnly }: {
  keyId: string; data: Response | null; onChanged: () => void; actions?: React.ReactNode; readOnly?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const state = data?.classifier ?? null;
  const toggle = async (on: boolean) => {
    if (!state) return;
    setBusy(true);
    try {
      await post(`/api/admin/projects/${keyId}/classifier`, { ...storedDraft(state), enabled: on }, "PUT");
      notifications.show({ color: "teal", message: on ? "Kategorisasi AI dilanjutkan" : "Kategorisasi AI dijeda" });
      onChanged();
    } catch (err) {
      notifications.show({ color: "red", message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const results = data?.counts.reduce((sum, c) => sum + c.n, 0) ?? 0;
  const todayCount = state && state.todayDate === today() ? state.todayCount : 0;
  return (
    <AiStatusCard title="Kategorisasi AI" enabled={state ? state.enabled : null} onToggle={toggle} busy={busy}
      disabledReason={data?.key.revokedAt ? "Proyek sudah dicabut." : readOnly ? "Hanya admin yang dapat menyalakan atau menjeda." : undefined}
      facts={state ? [
        state.provider.model, `${formatNumber(results)} item dikategorikan`, `hari ini ${formatNumber(todayCount)}`,
        state.lastRunAt ? `jalan ${dayjs(state.lastRunAt).locale("id").fromNow()}` : "belum pernah jalan",
      ] : []}
      error={state?.lastError} side={state ? <BalanceCard keyId={keyId} onDark compact /> : undefined} actions={actions} />
  );
}

/** The project's AI categorisation as fetched for the status card (Progres & hasil). */
export function ClassifierOverview({ keyId, onChanged, actions, readOnly }: { keyId: string; onChanged: () => void; actions?: React.ReactNode; readOnly?: boolean }) {
  const data = useApi<Response>(`/api/admin/projects/${keyId}/classifier`);
  if (!data.data) return <Skeleton h={120} radius={18} />;
  return <ClassifierStatus keyId={keyId} data={data.data} onChanged={() => { data.reload(); onChanged(); }} actions={actions} readOnly={readOnly} />;
}

/** AI categorisation settings of a project; on the project settings page (Kategorisasi AI → Pengaturan), whose header and
 *  Progres & hasil view show the status and progress. */
export function ProjectClassifier({ keyId, onSaved }: { keyId: string; onSaved?: () => void }) {
  const data = useApi<Response>(`/api/admin/projects/${keyId}/classifier`);
  const [draft, setDraft] = useState<ClassifierDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [restart, setRestart] = useState<RestartRequest | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Seed the editor once from the stored settings.
  useEffect(() => {
    if (!data.data || draft) return;
    setDraft(storedDraft(data.data.classifier));
  }, [data.data, draft]);

  // Progress moves in the background; refresh it while the page is open.
  const reload = data.reload;
  useEffect(() => {
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const save = async (patch: Partial<ClassifierDraft> = {}) => {
    if (!draft) return;
    // On/off and "only categorised" have their own switches, saved at once: keep what is stored.
    const current = data.data?.classifier;
    const next = { ...draft, ...(current ? { enabled: current.enabled, labelledOnly: current.labelledOnly ?? false } : {}), ...patch };
    const problems = draftProblems(next, !!data.data?.classifier);
    if (problems.length) return notifications.show({ color: "red", message: problems[0] });
    const stored = data.data?.classifier;
    const changes = !stored ? [] : [
      stored.prompt !== next.prompt && "prompt",
      JSON.stringify(stored.categories) !== JSON.stringify(next.categories) && (next.onlineCategories || stored.onlineCategories ? "kategori media sosial" : "kategori"),
      JSON.stringify(categoriesForType(stored, "online")) !== JSON.stringify(categoriesForType(next, "online"))
        && (next.onlineCategories || stored.onlineCategories) && "kategori media online",
      stored.provider.kind !== next.provider.kind && "penyedia",
      stored.provider.model !== next.provider.model.trim() && "model",
      (stored.provider.baseUrl ?? "") !== (next.provider.kind === "openai_compatible" ? next.provider.baseUrl.trim() : "") && "base URL",
    ].filter((c): c is string => !!c);
    const results = data.data?.counts.reduce((sum, c) => sum + c.n, 0) ?? 0;
    if (changes.length && results > 0) return setRestart({ changes, results, run: () => persist(next) });
    return persist(next);
  };

  const persist = async (next: ClassifierDraft) => {
    const stored = data.data?.classifier;
    setBusy(true);
    try {
      await post(`/api/admin/projects/${keyId}/classifier`, next, "PUT");
      setDraft({ ...next, provider: { ...next.provider, apiKey: "" }, fallback: next.fallback && { ...next.fallback, apiKey: "" } });
      const title = stored ? "Pengaturan disimpan" : "Kategorisasi AI diaktifkan";
      const id = notifications.show({ color: "teal", title, message: "Menghitung data yang akan dikategorikan…", loading: true, autoClose: false });
      api<Estimate>(estimateUrl(keyId, next.startFrom))
        .then((e) => notifications.update({ id, color: "teal", title, loading: false, autoClose: 8000, message: [
          e.social !== null && `Media sosial ${formatNumber(e.social)}`, e.online !== null && `Media online ${formatNumber(e.online)}`,
          `Total ${formatNumber((e.social ?? 0) + (e.online ?? 0))} item`,
          e.cost && `perkiraan biaya sisa ≈ ${money(e.cost.remaining, e.cost.currency)}`,
        ].filter(Boolean).join(" · ") }))
        .catch(() => notifications.update({ id, color: "teal", title, loading: false, autoClose: 4000, message: "Jumlah data belum bisa dihitung" }));
      data.reload();
      onSaved?.();
    } catch (err) {
      notifications.show({ color: "red", message: (err as Error).message });
    } finally {
      setBusy(false);
      setRestart(null);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api(`/api/admin/projects/${keyId}/classifier`, { method: "DELETE" });
      setDraft(emptyDraft());
      data.reload();
      onSaved?.();
    } finally {
      setBusy(false);
      setConfirmRemove(false);
    }
  };

  const key = data.data?.key;
  const state = data.data?.classifier;
  const types = key?.scope.types.length ? key.scope.types : [...MEDIA_TYPES];

  const results = data.data?.counts.reduce((sum, c) => sum + c.n, 0) ?? 0;
  // Unsaved: anything but the on/off switch differs from what is stored, or a new API key was typed.
  const comparable = (d: ClassifierDraft | null) => d && JSON.stringify({ ...d, enabled: null, labelledOnly: null, provider: { ...d.provider, apiKey: "" }, fallback: d.fallback && { ...d.fallback, apiKey: "" } });
  const dirty = !!draft && !!state && (comparable(draft) !== comparable(storedDraft(state)) || !!draft.provider.apiKey || !!draft.fallback?.apiKey);

  return (
    <div className={classes.page}>
      <RestartConfirm request={restart} onClose={() => setRestart(null)} loading={busy} />
      <ConfirmDialog opened={confirmRemove} onClose={() => setConfirmRemove(false)} onConfirm={remove} loading={busy} icon={IconTrash}
        title="Matikan kategorisasi AI?" confirmLabel="Matikan & hapus"
        description={<>Semua hasil kategorisasi untuk proyek ini ({formatNumber(results)} item) dihapus dan pengaturan penyedia AI dilepas. Data di bank sumber tidak berubah.</>} />
      {key?.revokedAt && <div className={classes.error}><IconAlertTriangle size={16} />Proyek ini sudah dicabut, kategorisasi tidak berjalan.</div>}

      {!draft ? <EditorSkeleton /> : (
        <>
          <ClassifierStatus keyId={keyId} data={data.data ?? null} onChanged={() => { data.reload(); onSaved?.(); }} />
          <ClassifierEditor draft={draft} onChange={setDraft} storedKeyHint={state?.provider.apiKeyHint} fallbackKeyHint={state?.fallback?.apiKeyHint}
            projectId={keyId} types={types} showLabelledOnly={false}
            block={({ key: k, icon, title, description, children }) => <AiBlock key={k} n={BLOCK_ORDER.indexOf(k) + 1} icon={icon} title={title} description={description}>{children}</AiBlock>} />
          <AiSaveRow dirty={dirty} first={!state} busy={busy} problem={key?.revokedAt ? "Proyek sudah dicabut" : null}
            onReset={() => setDraft(storedDraft(state ?? null))} onSave={() => save()} />
          {state && (
            <AiDangerZone title="Matikan & hapus hasil" text={`Menghapus ${formatNumber(results)} hasil kategorisasi dan melepas pengaturan penyedia AI. Data di bank sumber tidak berubah.`}
              action={<Button variant="danger" icon={IconTrash} disabled={busy} onClick={() => setConfirmRemove(true)}>Matikan &amp; hapus</Button>} />
          )}
        </>
      )}
    </div>
  );
}
