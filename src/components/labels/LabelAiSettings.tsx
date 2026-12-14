"use client";
// AI labelling settings of a project (Label → Pelabelan AI on the project settings page), saved per project.
// The label worker (npm run label-ai) does the labelling; progress is as of page load.
import { useState } from "react";
import { Skeleton, Textarea, TextInput } from "@mantine/core";
import { IconCalendar, IconCheck, IconShieldDollar, IconX, IconPlayerPlay, IconRefresh, IconRobot, IconTags } from "@tabler/icons-react";
import { defaultLabelPrompt, syncLabelList, type LabelSettings } from "@/lib/media/manualLabels";
import { useApi } from "@/lib/useApi";
import { notifications } from "@mantine/notifications";
import { post } from "@/lib/api-client";
import { keyServes } from "@/lib/ai/keys";
import { KeyPicker } from "../aiKeys/KeyPicker";
import { LABEL_AI_PROVIDERS, labelAiProvider, type LabelAiProgress, type LabelAiSaved, type LabelAiState } from "@/lib/ai/labelAi";
import { daysAgo, RangeField } from "../classifier/ClassifierEditor";
import { Button } from "../ui/Button";
import { AiBlock, AiSaveRow, AiStatusCard } from "../projects/AiSettingsFrame";
import ai from "../classifier/classifierEditor.module.css";
import card from "../classifier/projectClassifier.module.css";

export function LabelAiSettings({ keyId, onSaved }: { keyId: string; onSaved?: () => void }) {
  const settings = useApi<LabelSettings>(`/api/admin/projects/${keyId}/labels`);
  // Only asked for when this account may change them; the server refuses everyone else.
  const stored = useApi<LabelAiState>(settings.data?.canEdit ? `/api/admin/projects/${keyId}/label-ai` : null);
  const loadError = settings.error ?? stored.error;

  return (
    <div className={card.page}>
      {loadError ? <p role="alert">{loadError}</p>
        : settings.data && !settings.data.canEdit ? <p>Hanya admin yang dapat mengatur AI label.</p>
        : settings.data && stored.data ? <LabelAiPanel key={keyId} keyId={keyId} labels={settings.data.options} initial={stored.data.saved} progress={stored.data.progress ?? null} onSaved={onSaved} />
        : <Skeleton h={320} radius="lg" />}
    </div>
  );
}

/** Status card of a project's AI labelling (both views of Label): on/off at once, with the saved settings. */
export function LabelAiStatus({ keyId, saved, progress, labels, openedAt, onSaved, actions }: {
  keyId: string; saved: LabelAiSaved | null; progress: LabelAiProgress | null; labels: number; openedAt: number;
  onSaved: (next: LabelAiSaved) => void; actions?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const toggle = async (on: boolean) => {
    if (!saved) return;
    setBusy(true);
    try {
      const next = (await post(`/api/admin/projects/${keyId}/label-ai`, { provider: saved.provider, model: saved.model, apiKey: "", prompt: saved.prompt, startFrom: saved.startFrom, enabled: on }, "PUT") as LabelAiState).saved!;
      onSaved(next);
      notifications.show({ color: "teal", message: on ? "Pelabelan AI dinyalakan" : "Pelabelan AI dijeda" });
    } catch (err) {
      notifications.show({ color: "red", message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const stale = !!saved?.enabled && !!progress && (!progress.lastRunAt || openedAt - Date.parse(progress.lastRunAt) > 10 * 60_000);
  return (
    <AiStatusCard title="Pelabelan AI" enabled={saved ? saved.enabled : null} onToggle={toggle} busy={busy}
      disabledReason={!labels ? "Tambahkan pilihan label di Daftar label sebelum menyalakan pelabelan AI." : undefined}
      facts={progress ? [
        saved?.model, `${progress.processed.toLocaleString("id-ID")} post diproses`, `${progress.failed.toLocaleString("id-ID")} gagal`,
        `hari ini ${progress.todayCount.toLocaleString("id-ID")}`,
        progress.lastRunAt ? `worker terakhir ${new Date(progress.lastRunAt).toLocaleString("id-ID")}` : "worker belum pernah memproses",
      ] : []}
      error={progress?.lastError}
      warning={stale ? "Pelabelan aktif, tetapi worker tidak terlihat berjalan lebih dari 10 menit. Periksa npm run label-ai." : null}
      savedNote={saved ? `Terakhir disimpan ${new Date(saved.updatedAt).toLocaleString("id-ID")} oleh ${saved.updatedBy}.` : null}
      actions={actions} />
  );
}

/** The project's AI labelling as fetched for the status card (Daftar & progres). Only for accounts that may change it. */
export function LabelAiOverview({ keyId, actions, onChanged }: { keyId: string; actions?: React.ReactNode; onChanged?: () => void }) {
  const settings = useApi<LabelSettings>(`/api/admin/projects/${keyId}/labels`);
  const stored = useApi<LabelAiState>(settings.data?.canEdit ? `/api/admin/projects/${keyId}/label-ai` : null);
  const [openedAt] = useState(() => Date.now());
  if (settings.data && !settings.data.canEdit) return null;
  if (!settings.data || !stored.data) return <Skeleton h={120} radius={18} />;
  return <LabelAiStatus keyId={keyId} saved={stored.data.saved} progress={stored.data.progress ?? null} labels={settings.data.options.length}
    openedAt={openedAt} onSaved={() => { stored.reload(); onChanged?.(); }} actions={actions} />;
}

type TestResult = { ok: boolean; ms: number; error?: string };

function LabelAiPanel({ keyId, labels, initial, progress, onSaved }: { keyId: string; labels: string[]; initial: LabelAiSaved | null; progress: LabelAiProgress | null; onSaved?: () => void }) {
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [openedAt] = useState(() => Date.now());
  const [saved, setSaved] = useState(initial);
  // null: not edited, so the whole instruction follows the saved labels. An edited one gets its label list updated on load
  // (not while typing, which would rewrite lines under the cursor).
  const [edited, setEdited] = useState<string | null>(() => (initial?.prompt == null ? null : syncLabelList(initial.prompt, labels)));
  const [provider, setProvider] = useState<(typeof LABEL_AI_PROVIDERS)[number]>(() => {
    const stored = labelAiProvider(initial?.provider ?? "");
    return stored.webSearch ? stored : LABEL_AI_PROVIDERS[0];
  });
  const [model, setModel] = useState<string>(initial && initial.provider === provider.id ? initial.model : provider.model);
  const [aiKeyId, setAiKeyId] = useState<string | null>(initial && initial.provider === provider.id ? initial.keyId : null);
  const [test, setTest] = useState<TestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [startFrom, setStartFrom] = useState<string | null>(() => (initial ? initial.startFrom : daysAgo(7)));
  // A stored key counts only for the provider it was entered for.
  const storedHint = saved?.provider === provider.id ? saved.apiKeyHint : null;
  const ready = (!!aiKeyId || !!storedHint) && model.trim().length >= 2;
  const busy = testing || saving;

  const pickProvider = (next: (typeof LABEL_AI_PROVIDERS)[number]) => {
    if (next.id === provider.id) return;
    // The picked key belongs to the previous provider, so it must not be sent to the next one.
    setProvider(next); setModel(saved?.provider === next.id ? saved.model : next.model); setAiKeyId(saved?.provider === next.id ? saved.keyId : null); setTest(null);
  };
  const runTest = async () => {
    setTest(null);
    setTesting(true);
    try {
      setTest(await post(`/api/admin/projects/${keyId}/label-ai/test`, { provider: provider.id, model, keyId: aiKeyId }) as TestResult);
    } catch (err) {
      setTest({ ok: false, ms: 0, error: (err as Error).message });
    } finally {
      setTesting(false);
    }
  };
  /** Saves the settings; the first save also switches labelling on. */
  const save = async () => {
    setSaving(true);
    try {
      const next = (await post(`/api/admin/projects/${keyId}/label-ai`, { provider: provider.id, model, keyId: aiKeyId, prompt: edited, startFrom, enabled: saved ? enabled : true }, "PUT") as LabelAiState).saved!;
      setSaved(next); setEnabled(next.enabled); setModel(next.model); setEdited(next.prompt); setAiKeyId(next.keyId);
      onSaved?.();
      notifications.show({ color: "teal", message: "Pengaturan AI label disimpan" });
    } catch (err) {
      notifications.show({ color: "red", message: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };
  const inputs = { input: ai.input, label: ai.label, description: ai.description };
  const reset = () => {
    if (!saved) return;
    const stored = labelAiProvider(saved.provider);
    setProvider(stored.webSearch ? stored : LABEL_AI_PROVIDERS[0]); setModel(saved.model); setAiKeyId(saved.keyId); setTest(null);
    setEdited(saved.prompt == null ? null : syncLabelList(saved.prompt, labels)); setStartFrom(saved.startFrom);
  };
  const dirty = !!saved && (provider.id !== saved.provider || model.trim() !== saved.model || aiKeyId !== saved.keyId || edited !== saved.prompt || startFrom !== saved.startFrom);
  const problem = !aiKeyId && !storedHint ? "Pilih API key penyedia AI" : model.trim().length < 2 ? "Isi model AI" : null;

  return (
    <>
      <LabelAiStatus keyId={keyId} saved={saved} progress={progress} labels={labels.length} openedAt={openedAt}
        onSaved={(next) => { setSaved(next); setEnabled(next.enabled); onSaved?.(); }} />

      <AiBlock n={1} icon={IconRobot} title="Penyedia AI" description="Model yang memilih label, khusus proyek ini (DeepSeek atau Grok). Key dipilih dari daftar di halaman AI.">
        <div className={ai.presets}>
          {LABEL_AI_PROVIDERS.map((p) => (
            <button key={p.id} type="button" disabled={busy || !p.webSearch} title={p.webSearch ? undefined : "Belum tersedia: pencarian sumbernya belum dibuat"} aria-pressed={p.id === provider.id} data-active={p.id === provider.id || undefined} onClick={() => pickProvider(p)}>{p.label}{p.webSearch ? "" : " · belum tersedia"}</button>
          ))}
        </div>
        <div className={ai.row}>
          <KeyPicker classNames={inputs} value={aiKeyId} storedHint={storedHint} disabled={busy}
            accepts={(k) => keyServes(k, { kind: "openai_compatible", baseUrl: provider.baseUrl })}
            defaultAccepts={(k) => keyServes(k, { kind: "openai_compatible", baseUrl: provider.baseUrl })} onChange={(k) => { setAiKeyId(k.id); setTest(null); }} />
          <TextInput classNames={inputs} label="Model" value={model} disabled={busy} onChange={(e) => { setModel(e.currentTarget.value); setTest(null); }} placeholder={provider.model} description={`Nama model sesuai dokumentasi ${provider.vendor}`} />
        </div>
        <div className={ai.testRow}>
          <Button size="sm" onDark variant="secondary" icon={IconPlayerPlay} onClick={runTest} loading={testing}
            disabled={!ready || saving}>{testing ? "Menguji…" : "Uji koneksi"}</Button>
          {test && (
            <span className={ai.testResult} data-ok={test.ok || undefined} role="status">
              {test.ok ? <><IconCheck size={14} />Terhubung · {(test.ms / 1000).toFixed(1)} detik · model menjawab JSON</> : <><IconX size={14} />{test.error}</>}
            </span>
          )}
        </div>
      </AiBlock>

      <AiBlock n={2} icon={IconTags} title="Instruksi" description="Panduan untuk AI saat memilih label. Pilihan labelnya diatur di Daftar label.">
        <Textarea classNames={inputs} label="Instruksi untuk AI" autosize minRows={3} value={edited ?? defaultLabelPrompt(labels)} onChange={(e) => setEdited(e.currentTarget.value)}
          description={edited === null ? "Disusun otomatis dari pilihan label proyek ini. Bisa diedit; tambahkan arti tiap label agar AI lebih terarah. Format jawaban diatur sistem." : saved?.prompt != null && edited !== saved.prompt
            ? "Daftar \"Pilihan label\" disesuaikan dengan label proyek. Klik Simpan agar tersimpan."
            : "Sudah diedit. Daftar di bawah \"Pilihan label:\" tetap mengikuti label proyek; bagian lain tidak diubah. Format jawaban diatur sistem."}
          placeholder="Tambahkan pilihan label untuk menyusun instruksi bawaan." />
        {edited !== null && (
          <div className={ai.testRow}><Button size="sm" onDark variant="secondary" icon={IconRefresh} onClick={() => setEdited(null)}>Buat ulang dari label</Button></div>
        )}
      </AiBlock>

      <AiBlock n={3} icon={IconCalendar} title="Data" description="Post mana yang dilabeli. Post yang labelnya sudah diubah orang tidak disentuh AI.">
        <RangeField value={startFrom} onChange={setStartFrom} defaultChoice={initial ? undefined : "7"} />
      </AiBlock>

      <AiBlock n={4} icon={IconShieldDollar} title="Biaya" description="Pelabelan memakai kredit API key penyedia Anda.">
        <p className={ai.platformNote} role="note">
          <IconRobot size={15} />Setiap post yang mendapat label <b>selalu dicari sumbernya di internet</b> (satu panggilan tambahan per post). Hasilnya dugaan yang perlu diperiksa. Batas biaya otomatis belum tersedia untuk pelabelan AI; pantau pemakaian di Daftar label.
        </p>
      </AiBlock>

      <AiSaveRow dirty={dirty} first={!saved} busy={saving} problem={dirty || !saved ? problem : null} onReset={reset} onSave={save} />
    </>
  );
}
