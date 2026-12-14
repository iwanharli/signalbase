"use client";
// Pengaturan AI per proyek on /ai (admins only): a project's AI categorisation and AI labelling, with their usage and costs.
// The project's own page only shows progress and results. URL: /ai?tab=projects&project=<id>&view=categorisation|labelling.
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Select, Skeleton } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconRobot, IconTags } from "@tabler/icons-react";
import { post } from "@/lib/api-client";
import { projectSettingsPath } from "@/lib/activeProject";
import { useApi } from "@/lib/useApi";
import { ProjectClassifier } from "../classifier/ProjectClassifier";
import { LabelAiSettings } from "../labels/LabelAiSettings";
import { LabelAiProgress } from "../labels/LabelAiProgress";
import { BalanceUsage } from "../aiUsage/BalanceUsage";
import { AiCosts } from "../aiUsage/AiCosts";
import { DataToggle } from "../projects/ScopeFields";
import type { ProjectRow } from "../projects/shared";
import { Button } from "../ui/Button";
import c from "../aiSettings/aiSettings.module.css";

const VIEWS = [{ id: "categorisation", label: "Kategorisasi AI", icon: IconRobot }, { id: "labelling", label: "Label AI", icon: IconTags }] as const;
type View = (typeof VIEWS)[number]["id"];

/** "Hanya yang sudah dikategorisasi": what the project's API receives, saved at once. */
function LabelledOnly({ projectId }: { projectId: string }) {
  const state = useApi<{ classifier: { labelledOnly: boolean } | null }>(`/api/admin/projects/${projectId}/classifier`);
  const [busy, setBusy] = useState(false);
  const classifier = state.data?.classifier;
  if (!classifier) return null;
  const change = async (on: boolean) => {
    setBusy(true);
    try {
      await post(`/api/admin/projects/${projectId}/labelled-only`, { value: on }, "PUT");
      notifications.show({ color: "teal", message: on ? "Hanya item yang sudah dikategorisasi yang diterima" : "Semua item diterima, juga yang belum dikategorisasi" });
      await state.reload();
    } catch (e) {
      notifications.show({ color: "red", message: (e as Error).message });
    } finally { setBusy(false); }
  };
  return (
    <DataToggle title="Data di API: hanya yang sudah dikategorisasi" checked={classifier.labelledOnly} disabled={busy} onChange={change}
      description="Aplikasi dan halaman proyek hanya menerima item yang sudah diberi kategori oleh AI. Mati: item yang belum diproses ikut, dengan classification kosong." />
  );
}

export function ProjectAi() {
  const router = useRouter();
  const params = useSearchParams();
  const projects = useApi<ProjectRow[]>("/api/admin/projects");
  const active = (projects.data ?? []).filter((p) => !p.revokedAt);
  const projectId = params.get("project") ?? null;
  const view: View = params.get("view") === "labelling" ? "labelling" : "categorisation";
  const go = (next: { project?: string | null; view?: View }) => {
    const q = new URLSearchParams(params);
    const project = next.project === undefined ? projectId : next.project;
    if (project) q.set("project", project); else q.delete("project");
    q.set("view", next.view ?? view);
    q.set("tab", "projects");
    router.replace(`/ai?${q}`, { scroll: false });
  };
  const project = active.find((p) => p.id === projectId);

  return (
    <section className={c.card} id="project">
      <header className={c.cardHead}>
        <div>
          <h3>Pengaturan AI per proyek</h3>
          <p>Kategorisasi AI dan Label AI tiap proyek, beserta pemakaian dan biayanya. Halaman proyek hanya menampilkan progres dan hasilnya.</p>
        </div>
        {project && <Button size="sm" variant="secondary" href={projectSettingsPath(project.id)}>Buka proyek</Button>}
      </header>

      <div className={c.presets}>
        <Select w={280} searchable placeholder={projects.data ? "Pilih proyek" : "Memuat proyek…"} value={project?.id ?? null}
          data={active.map((p) => ({ value: p.id, label: p.name }))} onChange={(id) => go({ project: id })} allowDeselect={false} />
        {project && VIEWS.map((v) => (
          <button key={v.id} type="button" data-active={view === v.id || undefined} onClick={() => go({ view: v.id })}><v.icon size={14} /> {v.label}</button>
        ))}
      </div>

      {!projects.data ? <Skeleton h={80} radius="lg" /> : !project ? (
        <p className={c.hint}>Pilih proyek untuk mengatur kategorisasi AI atau Label AI-nya.</p>
      ) : view === "categorisation" ? (
        <div key={`c-${project.id}`} className={c.stack}>
          <ProjectClassifier keyId={project.id} onSaved={projects.reload} />
          <LabelledOnly projectId={project.id} />
          {project.classifier && <><BalanceUsage keyId={project.id} /><AiCosts keyId={project.id} /></>}
        </div>
      ) : (
        <div key={`l-${project.id}`} className={c.stack}>
          <LabelAiSettings keyId={project.id} onSaved={projects.reload} />
          <LabelAiProgress keyId={project.id} />
          <BalanceUsage keyId={project.id} labelling />
        </div>
      )}
    </section>
  );
}
