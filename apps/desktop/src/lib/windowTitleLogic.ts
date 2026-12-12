import { baseName } from "./paths";

/** Titre de la fenêtre : « ● fichier — projet — Atlas » (le point signale des modifications non enregistrées). */
export function windowTitle(file: string | null, workspace: string | null, dirty: boolean): string {
  const parts = [file ? `${dirty ? "● " : ""}${baseName(file)}` : null, workspace ? baseName(workspace) : null, "Atlas"];
  return parts.filter(Boolean).join(" — ");
}
