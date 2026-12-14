"use client";
// Kunci AI on /ai: every AI provider key in one list, who pays for it, where it is used, and its balance. Projects and
// Ringkasan AI pick from this list; a key replaced here is replaced everywhere it is used.
import { useState } from "react";
import { Modal, NumberInput, PasswordInput, Skeleton, Switch, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconAlertTriangle, IconCheck, IconCopy, IconKey, IconPencil, IconPlus, IconRefresh, IconTrash } from "@tabler/icons-react";
import dayjs from "dayjs";
import "dayjs/locale/id";
import { providerLabel } from "@/lib/ai/classifier";
import { AI_KEY_PROVIDERS, FEATURE_LABEL, OWNER_LABEL, type AiKeyLimits, type AiKeyList, type AiKeyOwner, type AiKeyView } from "@/lib/ai/keys";
import { api, post } from "@/lib/api-client";
import { useApi } from "@/lib/useApi";
import { Button, StatusPill } from "../ui/Button";
import c from "../aiSettings/aiSettings.module.css";
import k from "./aiKeys.module.css";

type Balance = { supported: true; balances: { currency: string; total: number }[] } | { supported: false; reason: string } | { error: string };
type Form = AiKeyLimits & { id: string | null; name: string; provider: string; baseUrl: string; apiKey: string; owner: AiKeyOwner; isDefault: boolean };

const blankForm = (): Form => ({ id: null, name: "", provider: AI_KEY_PROVIDERS[0].id, baseUrl: "", apiKey: "", owner: "own", isDefault: false, minBalance: null, dailyBudget: null, monthlyBudget: null });
export const usd = (n: number) => `USD ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: n > 0 && n < 0.01 ? 4 : 2 })}`;

/** Latest recorded balance with when it was taken, and a check now (which records it too). */
function BalanceCell({ keyView, onChecked }: { keyView: AiKeyView; onChecked: () => void }) {
  const [state, setState] = useState<Balance | "loading" | null>(null);
  const check = async () => {
    setState("loading");
    const result = await api<Balance>(`/api/admin/ai-keys/${keyView.id}/balance`).catch((e: Error) => ({ error: e.message }));
    setState(result);
    if (!("error" in result) && result.supported) onChecked();
  };
  const b = keyView.balance;
  const low = b && keyView.minBalance != null && b.total < keyView.minBalance;
  return (
    <div className={k.balance}>
      {b ? <b data-low={low || undefined}>{b.currency} {b.total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b> : <span className={k.dim}>Belum tercatat</span>}
      {b && <small className={k.dim}>{dayjs(b.at).locale("id").format("D MMM HH.mm")}</small>}
      {state === "loading" ? <small className={k.dim}>Memeriksa…</small>
        : state && "error" in state ? <small className={k.bad} title={state.error}>Gagal cek</small>
        : state && !state.supported ? <small className={k.dim} title={state.reason}>Lihat di penyedia</small>
        : <button type="button" className={k.link} onClick={check}><IconRefresh size={13} />Cek sekarang</button>}
    </div>
  );
}

function CopyButton({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      const { apiKey } = await api<{ apiKey: string }>(`/api/admin/ai-keys/${id}/secret`);
      await navigator.clipboard.writeText(apiKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch (e) {
      notifications.show({ color: "red", message: (e as Error).message || "Gagal menyalin API key" });
    }
  };
  return <Button size="sm" variant="subtle" iconOnly icon={copied ? IconCheck : IconCopy} onClick={copy}>{copied ? "Tersalin" : "Salin API key"}</Button>;
}

export function AiKeys() {
  const list = useApi<AiKeyList>("/api/admin/ai-keys");
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Form>) => setForm((f) => f && { ...f, ...patch });
  const preset = AI_KEY_PROVIDERS.find((p) => p.id === form?.provider) ?? AI_KEY_PROVIDERS[0];

  const edit = (key: AiKeyView) => setForm({ id: key.id, name: key.name, provider: "", baseUrl: key.baseUrl ?? "", apiKey: "", owner: key.owner, isDefault: key.isDefault,
    minBalance: key.minBalance, dailyBudget: key.dailyBudget, monthlyBudget: key.monthlyBudget });
  const save = async () => {
    if (!form) return;
    setBusy(true);
    try {
      const common = { name: form.name, apiKey: form.apiKey, owner: form.owner, isDefault: form.owner === "signalbase" && form.isDefault,
        minBalance: form.minBalance, dailyBudget: form.dailyBudget, monthlyBudget: form.monthlyBudget };
      if (form.id) await post(`/api/admin/ai-keys/${form.id}`, common, "PATCH");
      else await post("/api/admin/ai-keys", { ...common, kind: preset.kind, baseUrl: preset.id === "custom" ? form.baseUrl : preset.baseUrl });
      notifications.show({ color: "teal", message: form.id ? (form.apiKey ? "Key diganti di semua pemakainya" : "Key disimpan") : "Key ditambahkan" });
      setForm(null);
      await list.reload();
    } catch (e) {
      notifications.show({ color: "red", message: (e as Error).message });
    } finally { setBusy(false); }
  };
  const remove = async (key: AiKeyView) => {
    if (!window.confirm(`Hapus key "${key.name}"?`)) return;
    try {
      await post(`/api/admin/ai-keys/${key.id}`, {}, "DELETE");
      await list.reload();
    } catch (e) {
      notifications.show({ color: "red", message: (e as Error).message });
    }
  };

  const keys = list.data?.keys ?? [];
  const platform = list.data?.platform;
  const held = keys.filter((key) => key.hold);
  const limitField = (field: keyof AiKeyLimits, label: string, description: string) => form && (
    <NumberInput label={label} description={description} min={0} decimalScale={2} placeholder="Tanpa batas" value={form[field] ?? ""}
      onChange={(v) => set({ [field]: v === "" ? null : Number(v) })} />
  );
  return (
    <section className={c.card} id="keys">
      <header className={c.cardHead}>
        <div>
          <h3>Kunci AI</h3>
          <p>Semua API key AI di satu tempat. Proyek memakai key Signalbase (bawaan) atau key sendiri; mengganti key di sini langsung berlaku di semua pemakainya.</p>
        </div>
        <Button variant="primary" size="sm" icon={IconPlus} onClick={() => setForm(blankForm())}>Tambah key</Button>
      </header>

      {held.map((key) => (
        <p key={key.id} className={k.warn} role="alert">
          <IconAlertTriangle size={16} />
          <span>{key.hold} Yang ikut menunggu: {key.uses.map((u) => `${u.projectName} · ${FEATURE_LABEL[u.feature]}`).join(", ") || "belum ada pemakai"}.</span>
        </p>
      ))}

      {!list.data ? <Skeleton h={120} radius="lg" /> : (
        <div className={k.scroll}>
          <table className={c.table}>
            <thead><tr><th>Nama</th><th>Pemilik</th><th>Penyedia</th><th>Dipakai oleh</th><th>Saldo</th><th>Biaya (perkiraan)</th><th /></tr></thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key.id} data-held={key.hold ? "" : undefined}>
                  <td>
                    <span className={k.name}><IconKey size={14} /><b>{key.name}</b>{key.isDefault && <StatusPill tone="info">Bawaan</StatusPill>}</span>
                    <code className={k.dim}>••••{key.hint}</code>
                  </td>
                  <td><StatusPill tone={key.owner === "signalbase" ? "success" : "neutral"}>{OWNER_LABEL[key.owner]}</StatusPill></td>
                  <td>{providerLabel(key.kind, key.baseUrl)}</td>
                  <td className={k.uses}>
                    {key.uses.length ? key.uses.map((u) => <span key={`${u.projectId}-${u.feature}`}>{u.projectName} · {FEATURE_LABEL[u.feature]}</span>) : <span className={k.dim}>Belum dipakai</span>}
                  </td>
                  <td><BalanceCell keyView={key} onChecked={list.reload} /></td>
                  <td className={k.costs}>
                    <span>Hari ini <b>{usd(key.cost.today)}</b>{key.dailyBudget != null && <> / {usd(key.dailyBudget)}</>}</span>
                    <span>Bulan ini <b>{usd(key.cost.month)}</b>{key.monthlyBudget != null && <> / {usd(key.monthlyBudget)}</>}</span>
                    {key.cost.charged30 != null && <span className={k.dim} title="Dari turunnya saldo di penyedia, dibanding perkiraan dari token">30 hari: dipotong {usd(key.cost.charged30)} · tercatat {usd(key.cost.last30)}</span>}
                  </td>
                  <td className={k.actions}>
                    <CopyButton id={key.id} />
                    <Button size="sm" variant="subtle" iconOnly icon={IconPencil} onClick={() => edit(key)}>Ubah atau ganti key</Button>
                    <Button size="sm" variant="subtle" iconOnly icon={IconTrash} disabled={!!key.uses.length} onClick={() => remove(key)}
                      title={key.uses.length ? "Masih dipakai" : undefined}>Hapus key</Button>
                  </td>
                </tr>
              ))}
              {platform?.hint && (
                <tr>
                  <td><span className={k.name}><IconKey size={14} /><b>Signalbase AI (server)</b></span><code className={k.dim}>••••{platform.hint}</code></td>
                  <td><StatusPill tone="success">{OWNER_LABEL.signalbase}</StatusPill></td>
                  <td>Diatur di server</td>
                  <td className={k.uses}>{platform.projects.length ? platform.projects.map((p) => <span key={p}>{p} · Kategorisasi AI</span>) : <span className={k.dim}>Belum dipakai</span>}</td>
                  <td colSpan={3}><span className={k.dim}>Variabel SIGNALBASE_AI_API_KEY</span></td>
                </tr>
              )}
              {!keys.length && !platform?.hint && <tr><td colSpan={7} className={k.dim}>Belum ada key. Tambahkan key pertama.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {!!list.data?.topUps.length && (
        <details className={k.history}>
          <summary>Riwayat isi ulang saldo · 90 hari ({list.data.topUps.length})</summary>
          <table className={c.table}>
            <thead><tr><th>Waktu</th><th>Key</th><th>Isi ulang</th><th>Saldo sesudahnya</th></tr></thead>
            <tbody>
              {list.data.topUps.map((t) => (
                <tr key={`${t.keyId}-${t.at}`}>
                  <td>{dayjs(t.at).locale("id").format("D MMM YYYY HH.mm")}</td><td>{t.keyName}</td>
                  <td><b>+{t.currency} {t.amount.toFixed(2)}</b></td><td>{t.currency} {t.total.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={k.dim}>Dibaca dari kenaikan saldo antar pencatatan (tiap jam dan saat dicek). Termasuk kredit gratis dari penyedia.</p>
        </details>
      )}

      <Modal opened={!!form} onClose={() => setForm(null)} centered radius={20} size="lg" title={form?.id ? "Ubah key" : "Tambah key AI"}>
        {form && (
          <div className={k.form}>
            <TextInput label="Nama" placeholder="mis. DeepSeek Signalbase" value={form.name} onChange={(e) => set({ name: e.currentTarget.value })} />
            <div>
              <p className={k.label}>Pemilik</p>
              <div className={c.presets}>
                {(["signalbase", "own"] as const).map((o) => (
                  <button key={o} type="button" data-active={form.owner === o || undefined} onClick={() => set({ owner: o, isDefault: o === "signalbase" && form.isDefault })}>{OWNER_LABEL[o]}</button>
                ))}
              </div>
            </div>
            {form.owner === "signalbase" && (
              <Switch checked={form.isDefault} onChange={(e) => set({ isDefault: e.currentTarget.checked })} label="Jadikan key bawaan"
                description="Dipilih otomatis saat proyek baru mengatur kategorisasi atau label AI." />
            )}
            {!form.id && (
              <div>
                <p className={k.label}>Penyedia</p>
                <div className={c.presets}>
                  {AI_KEY_PROVIDERS.map((p) => <button key={p.id} type="button" data-active={form.provider === p.id || undefined} onClick={() => set({ provider: p.id })}>{p.label}</button>)}
                </div>
              </div>
            )}
            {!form.id && preset.id === "custom" && (
              <TextInput label="Base URL" placeholder="https://…" value={form.baseUrl} onChange={(e) => set({ baseUrl: e.currentTarget.value })} />
            )}
            <PasswordInput label="API key" value={form.apiKey} onChange={(e) => set({ apiKey: e.currentTarget.value })}
              placeholder={form.id ? "Kosongkan bila tidak diganti" : "Tempel API key"}
              description={form.id ? "Key baru langsung dipakai semua proyek dan pengaturan yang memakai key ini." : "Disimpan terenkripsi dan tidak pernah dikirim ke browser."}
              // Not a login field: stop browsers and password managers from filling in the admin password.
              autoComplete="new-password" name="ai-key-secret" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other" />
            <div>
              <p className={k.label}>Batas untuk semua pemakai key ini</p>
              <p className={k.dim}>Saat tercapai, kategorisasi, Label AI, dan Ringkasan yang memakai key ini menunggu (tidak dimatikan) dan jalan lagi sendiri.</p>
            </div>
            <div className={k.limits}>
              {limitField("minBalance", "Saldo minimum", "Mata uang penyedia (DeepSeek)")}
              {limitField("dailyBudget", "Biaya harian (USD)", "Perkiraan dari token, per hari WIB")}
              {limitField("monthlyBudget", "Biaya bulanan (USD)", "Perkiraan dari token, per bulan")}
            </div>
            <div className={c.actions}>
              <Button variant="secondary" onClick={() => setForm(null)}>Batal</Button>
              <Button variant="primary" icon={IconCheck} loading={busy} onClick={save}>{form.id ? "Simpan" : "Tambah"}</Button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}
