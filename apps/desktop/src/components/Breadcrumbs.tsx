// Fil d'Ariane au-dessus de l'éditeur : dossiers du fichier actif, puis symboles sous le curseur.
import { createMemo, For, Show } from "solid-js";
import { crumbs, showSymbols } from "../lib/lsp";
import { norm } from "../lib/paths";
import { activePath, goToLine, workspace } from "../lib/workspace";

export function Breadcrumbs() {
  const segments = createMemo(() => {
    const path = activePath();
    if (!path) return [];
    const root = workspace();
    const full = norm(path);
    const rel = root && full.toLowerCase().startsWith(norm(root).toLowerCase() + "/") ? full.slice(norm(root).length + 1) : full;
    return rel.split("/");
  });
  const symbols = createMemo(() => (crumbs().path === activePath() ? crumbs().items : []));

  return (
    <Show when={activePath()}>
      <nav class="breadcrumbs">
        <For each={segments()}>
          {(seg, i) => (
            <>
              <Show when={i() > 0}>
                <span class="crumb-sep">›</span>
              </Show>
              <Show when={i() === segments().length - 1} fallback={<span class="crumb dir">{seg}</span>}>
                <button class="crumb file" title="Symboles du fichier (Ctrl+Shift+O)" onClick={() => showSymbols()}>
                  {seg}
                </button>
              </Show>
            </>
          )}
        </For>
        <For each={symbols()}>
          {(s) => (
            <>
              <span class="crumb-sep">›</span>
              <button class="crumb symbol" title={s.kind} onClick={() => goToLine(s.line, s.column)}>
                {s.label}
              </button>
            </>
          )}
        </For>
      </nav>
    </Show>
  );
}
