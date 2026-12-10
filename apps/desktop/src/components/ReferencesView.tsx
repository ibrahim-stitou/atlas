import { createMemo, createResource, For, Show } from "solid-js";
import { fs } from "../lib/ipc";
import { type Location, references, setReferences } from "../lib/lsp";
import { baseName, parentOf } from "../lib/paths";
import { showSidebar } from "../lib/ui";
import { openFile, workspace } from "../lib/workspace";

const relative = (path: string) => {
  const root = workspace();
  const dir = parentOf(path);
  return root && dir.toLowerCase().startsWith(root.replace(/\\/g, "/").toLowerCase())
    ? dir.slice(root.length + 1)
    : dir;
};

export function ReferencesView() {
  // Texte des lignes citées : chaque fichier lu une fois par recherche.
  const [lines] = createResource(references, async (r) => {
    const map = new Map<string, string[]>();
    await Promise.all(
      [...new Set(r.items.map((i) => i.path))].map(async (p) => {
        try {
          map.set(p, (await fs.readFile(p)).split(/\r?\n/));
        } catch {
          /* fichier illisible : pas d'aperçu */
        }
      }),
    );
    return map;
  });

  const groups = createMemo(() => {
    const byFile = new Map<string, Location[]>();
    for (const item of references()?.items ?? []) byFile.set(item.path, [...(byFile.get(item.path) ?? []), item]);
    return [...byFile.entries()];
  });

  return (
    <div class="refs">
      <Show when={references()} fallback={<p class="empty">Maj+Alt+F12 sur un symbole pour lister ses références.</p>}>
        {(r) => (
          <>
            <header class="refs-header">
              <span>
                {r().items.length} référence{r().items.length > 1 ? "s" : ""} à « {r().title} »
              </span>
              <span class="spacer" />
              <button
                title="Fermer"
                onClick={() => {
                  setReferences(null);
                  showSidebar("explorer");
                }}
              >
                ×
              </button>
            </header>
            <For each={groups()}>
              {([path, items]) => (
                <div class="refs-group">
                  <div class="refs-file" title={path}>
                    <span>{baseName(path)}</span>
                    <span class="refs-dir">{relative(path)}</span>
                    <span class="count">{items.length}</span>
                  </div>
                  <For each={items}>
                    {(item) => (
                      <div class="refs-item" onClick={() => void openFile(item.path, { line: item.line, column: item.column })}>
                        <span class="refs-line">{item.line}</span>
                        <span class="refs-text">{lines()?.get(item.path)?.[item.line - 1]?.trim() ?? ""}</span>
                      </div>
                    )}
                  </For>
                </div>
              )}
            </For>
          </>
        )}
      </Show>
    </div>
  );
}
