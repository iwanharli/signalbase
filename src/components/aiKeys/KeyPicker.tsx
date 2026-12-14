"use client";
// Picks a provider key from the list on /ai, in place of typing a key into each form.
import { useEffect, useRef } from "react";
import { Select } from "@mantine/core";
import { IconKey } from "@tabler/icons-react";
import { defaultKey, OWNER_LABEL, type AiKeyList, type AiKeyView } from "@/lib/ai/keys";
import { useApi } from "@/lib/useApi";

export function KeyPicker({ value, onChange, accepts, defaultAccepts, storedHint, label = "API key", classNames, disabled }: {
  value: string | null;
  onChange: (key: AiKeyView) => void;
  /** Which listed keys fit the chosen provider. */
  accepts: (key: AiKeyView) => boolean;
  /** Start with Signalbase's default key when nothing is picked or saved, if it passes this check (it may switch the provider). */
  defaultAccepts?: (key: AiKeyView) => boolean;
  /** Last characters of the key saved before the list existed, shown until one is picked. */
  storedHint?: string | null;
  label?: string;
  classNames?: Record<string, string>;
  disabled?: boolean;
}) {
  const list = useApi<AiKeyList>("/api/admin/ai-keys");
  const { reload } = list;
  // A key added on /ai in another tab shows up when the admin comes back.
  useEffect(() => {
    const onFocus = () => reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [reload]);

  const picked = useRef(false);
  useEffect(() => {
    if (picked.current || !list.data || !defaultAccepts || value || storedHint) return;
    picked.current = true;
    const key = defaultKey(list.data.keys, defaultAccepts);
    if (key) onChange(key);
  }, [list.data, defaultAccepts, value, storedHint, onChange]);

  const keys = (list.data?.keys ?? []).filter(accepts);
  const fallback = storedHint ? `Tersimpan ••••${storedHint}` : "Pilih key";
  const manage = <a href="/ai?tab=keys" target="_blank" rel="noreferrer">halaman AI</a>;
  return (
    <Select classNames={classNames} label={label} leftSection={<IconKey size={15} />} disabled={disabled} allowDeselect={false}
      data={(["signalbase", "own"] as const).map((owner) => ({
        group: OWNER_LABEL[owner],
        items: keys.filter((k) => k.owner === owner).map((k) => ({ value: k.id, label: `${k.name} · ••••${k.hint}${k.isDefault ? " (bawaan)" : ""}` })),
      })).filter((g) => g.items.length)}
      value={keys.some((k) => k.id === value) ? value : null}
      onChange={(id) => { const key = keys.find((k) => k.id === id); if (key) onChange(key); }}
      placeholder={list.error ? fallback : !list.data ? "Memuat daftar key…" : keys.length ? fallback : "Belum ada key untuk penyedia ini"}
      description={list.error ? "Daftar key hanya untuk admin." : <>Key dikelola di {manage}: tambah, ganti, cek saldo.</>} />
  );
}
