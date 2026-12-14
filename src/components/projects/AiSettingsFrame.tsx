"use client";
// The common frame of a project's two AI settings (Kategorisasi AI, Pelabelan AI), so both read the same way:
// a status card with the on/off switch on top, numbered blocks (1 Penyedia AI, 2 Instruksi, 3 Data, 4 Biaya),
// one save row that shows while something is unsaved, and a danger zone at the bottom.
import { Switch } from "@mantine/core";
import type { Icon } from "@tabler/icons-react";
import { IconAlertTriangle, IconDeviceFloppy, IconRobot } from "@tabler/icons-react";
import { Button, StatusPill } from "../ui/Button";
import { SectionPanel } from "./SettingsSections";
import classes from "./projects.module.css";
import panel from "./settingsSections.module.css";

/** One numbered block of AI settings, styled like the other sections of the project page. */
export function AiBlock({ n, icon, title, description, children }: { n: number; icon: Icon; title: string; description: string; children: React.ReactNode }) {
  return <SectionPanel icon={icon} title={`${n}. ${title}`} description={description}>{children}</SectionPanel>;
}

/** On/off (saved at once), what the worker did, and who saved the settings last. `facts` are short phrases. */
export function AiStatusCard({ title, enabled, onToggle, busy, disabledReason, facts, error, warning, side, actions, savedNote }: {
  title: string;
  /** null: not set up yet. */
  enabled: boolean | null;
  onToggle: (on: boolean) => void;
  busy?: boolean;
  /** Why the switch can't be used yet. */
  disabledReason?: string;
  facts: (string | false | null | undefined)[];
  error?: string | null;
  warning?: string | null;
  /** Right side, e.g. the provider balance. */
  side?: React.ReactNode;
  /** Buttons at the far right, e.g. "Lihat hasil". */
  actions?: React.ReactNode;
  savedNote?: string | null;
}) {
  const shown = facts.filter(Boolean);
  return (
    <SectionPanel icon={IconRobot} title={title} description={enabled === null ? "Belum diatur." : "Nyala atau jeda langsung tersimpan."}>
      <div className={classes.aiStatus}>
        <div className={classes.aiStatusMain}>
          <StatusPill tone={enabled === null ? "neutral" : error ? "danger" : enabled ? "success" : "warning"}>
            {enabled === null ? "Belum diatur" : error ? "Error" : enabled ? "Aktif" : "Dijeda"}
          </StatusPill>
          <Switch checked={!!enabled} onChange={(e) => onToggle(e.currentTarget.checked)} disabled={enabled === null || busy || !!disabledReason}
            color="violet" size="md" label={enabled ? "Nyala" : "Mati"} aria-label={`${title}: nyala atau jeda`} />
          {shown.length > 0 && <span className={classes.aiStatusFacts}>{shown.join(" · ")}</span>}
        </div>
        {(side || actions) && <div className={classes.aiStatusMain}>{side}{actions}</div>}
      </div>
      {disabledReason && enabled !== null && <p className={classes.stepHint}>{disabledReason}</p>}
      {error && <div className={classes.warning}><IconAlertTriangle size={17} />{error}</div>}
      {warning && <div className={classes.warning}><IconAlertTriangle size={17} />{warning}</div>}
      {savedNote && <p className={classes.stepHint}>{savedNote}</p>}
    </SectionPanel>
  );
}

/** Save row under the blocks: shown while something is unsaved (always when `first`, to switch the feature on). */
export function AiSaveRow({ dirty, first, busy, problem, onReset, onSave }: {
  dirty: boolean; first?: boolean; busy: boolean; problem?: string | null; onReset: () => void; onSave: () => void;
}) {
  if (!dirty && !first) return null;
  return (
    <section className={panel.panel}>
      <footer className={panel.panelFoot}>
        <span className={classes.unsaved} role="status"><IconAlertTriangle size={15} />{problem ?? (first ? "Belum aktif" : "Belum disimpan")}</span>
        {!first && <Button variant="secondary" onDark onClick={onReset} disabled={busy}>Batalkan</Button>}
        <Button variant="primary" icon={IconDeviceFloppy} onClick={onSave} loading={busy} disabled={!!problem}>{busy ? "Menyimpan…" : first ? "Simpan & aktifkan" : "Simpan"}</Button>
      </footer>
    </section>
  );
}

/** Danger zone at the bottom of an AI settings view. */
export function AiDangerZone({ title, text, action }: { title: string; text: string; action: React.ReactNode }) {
  return (
    <SectionPanel icon={IconAlertTriangle} title="Zona bahaya" description="Tindakan yang menghapus hasil AI proyek ini.">
      <div className={classes.dangerBox}><div><b>{title}</b><p>{text}</p></div>{action}</div>
    </SectionPanel>
  );
}
