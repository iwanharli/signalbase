"use client";
// Kunci AI on /ai: every AI provider key in one list, who pays for it, where it is used, and its balance. Projects and
// Ringkasan AI pick from this list; a key replaced here is replaced everywhere it is used.
import { useState } from "react";
import { Modal, PasswordInput, Skeleton, Switch, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconCheck, IconCopy, IconKey, IconPencil, IconPlus, IconTrash, IconWallet } from "@tabler/icons-react";
import { providerLabel } from "@/lib/ai/classifier";
import { AI_KEY_PROVIDERS, FEATURE_LABEL, OWNER_LABEL, type AiKeyList, type AiKeyOwner, type AiKeyView } from "@/lib/ai/keys";
import { api, post } from "@/lib/api-client";
import { useApi } from "@/lib/useApi";
import { Button, StatusPill } from "../ui/Button";
import c from "../aiSettings/aiSettings.module.css";
import k from "./aiKeys.module.css";

type Balance = { supported: true; balances: { currency: string; total: number }[] } | { supported: false; reason: string } | { error: string };
type Form = { id: string | null; name: string; provider: string; baseUrl: string; apiKey: string; owner: AiKeyOwner; isDefault: boolean };

const blankForm = (): Form => ({ id: null, name: "", provider: AI_KEY_PROVIDERS[0].id, baseUrl: "", apiKey: "", owner: "own", isDefault: false });

function BalanceCell({ id }: { id: string }) {
  const [state, setState] = useState<Balance | "loading" | null>(null);
  const check = async () => {
    setState("loading");
    setState(await api<Balance>(`/api/admin/ai-keys/${id}/balance`).catch((e: Error) => ({ error: e.message })));
  };
  if (!state) return <button type="button" className={k.link} onClick={check}><IconWallet size={14} />Cek saldo</button>;
  if (state === "loading") return <span className={k.dim}>Memeriksa…</span>;
  if ("error" in state) return <span className={k.bad} title={state.error}>Gagal cek</span>;
  if (!state.supported) return <span className={k.dim} title={state.reason}>Lihat di penyedia</span>;
  return <b>{state.balances.map((b) => `${b.currency} ${b.total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`).join(" · ") || "—"}</b>;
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

  const edit = (key: AiKeyView) => setForm({ id: key.id, name: key.name, provider: "", baseUrl: key.baseUrl ?? "", apiKey: "", owner: key.owner, isDefault: key.isDefault });
  const save = async () => {
    if (!form) return;
    setBusy(true);
    try {
      const common = { name: form.name, apiKey: form.apiKey, owner: form.owner, isDefault: form.owner === "signalbase" && form.isDefault };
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
  return (
    <section className={c.card} id="keys">
      <header className={c.cardHead}>
        <div>
          <h3>Kunci AI</h3>
          <p>Semua API key AI di satu tempat. Proyek memakai key Signalbase (bawaan) atau key sendiri; mengganti key di sini langsung berlaku di semua pemakainya.</p>
        </div>
        <Button variant="primary" size="sm" icon={IconPlus} onClick={() => setForm(blankForm())}>Tambah key</Button>
      </header>

      {!list.data ? <Skeleton h={120} radius="lg" /> : (
        <div className={k.scroll}>
          <table className={c.table}>
            <thead><tr><th>Nama</th><th>Pemilik</th><th>Penyedia</th><th>Dipakai oleh</th><th>Saldo</th><th /></tr></thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key.id}>
                  <td>
                    <span className={k.name}><IconKey size={14} /><b>{key.name}</b>{key.isDefault && <StatusPill tone="info">Bawaan</StatusPill>}</span>
                    <code className={k.dim}>••••{key.hint}</code>
                  </td>
                  <td><StatusPill tone={key.owner === "signalbase" ? "success" : "neutral"}>{OWNER_LABEL[key.owner]}</StatusPill></td>
                  <td>{providerLabel(key.kind, key.baseUrl)}</td>
                  <td className={k.uses}>
                    {key.uses.length ? key.uses.map((u) => <span key={`${u.projectId}-${u.feature}`}>{u.projectName} · {FEATURE_LABEL[u.feature]}</span>) : <span className={k.dim}>Belum dipakai</span>}
                  </td>
                  <td><BalanceCell id={key.id} /></td>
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
                  <td colSpan={2}><span className={k.dim}>Variabel SIGNALBASE_AI_API_KEY</span></td>
                </tr>
              )}
              {!keys.length && !platform?.hint && <tr><td colSpan={6} className={k.dim}>Belum ada key. Tambahkan key pertama.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <Modal opened={!!form} onClose={() => setForm(null)} centered radius={20} title={form?.id ? "Ubah key" : "Tambah key AI"}>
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
