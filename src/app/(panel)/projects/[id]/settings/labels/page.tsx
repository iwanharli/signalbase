import { redirect } from "next/navigation";
import { projectSettingsPath } from "@/lib/activeProject";

/** The AI labelling settings moved onto the project settings page (14 Dec 2026): old links land there. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  redirect(projectSettingsPath((await params).id, "labels"));
}
