// Calculs purs des aides visuelles de l'éditeur (guides d'indentation, minimap).

/** Colonnes d'indentation d'une ligne (tabulation = `tabSize` colonnes), ou null si elle est vide. */
export function indentColumns(text: string, tabSize: number): number | null {
  let col = 0;
  for (const ch of text) {
    if (ch === " ") col++;
    else if (ch === "\t") col += tabSize - (col % tabSize);
    else return col;
  }
  return null;
}

/**
 * Niveaux de guides par ligne : `floor(colonnes / unité)`. Une ligne vide prend le plus grand des
 * niveaux de ses voisines non vides, pour que les guides ne s'interrompent pas dans un bloc.
 */
export function guideLevels(columns: (number | null)[], unit: number): number[] {
  const levels = columns.map((c) => (c === null ? null : Math.floor(c / Math.max(1, unit))));
  const out: number[] = new Array(levels.length).fill(0);
  let prev = 0;
  for (let i = 0; i < levels.length; i++) {
    const l = levels[i];
    if (l !== null) {
      out[i] = prev = l;
      continue;
    }
    let next = 0;
    for (let j = i + 1; j < levels.length; j++)
      if (levels[j] !== null) {
        next = levels[j]!;
        break;
      }
    out[i] = Math.max(prev, next);
  }
  return out;
}

/**
 * Fenêtre de la minimap : première ligne dessinée et position du curseur de défilement.
 * Si tout le fichier tient dans la hauteur, rien ne défile ; sinon la minimap défile
 * proportionnellement à l'éditeur.
 */
export function minimapWindow(o: { lines: number; pitch: number; height: number; scrollRatio: number; firstVisible: number; visibleLines: number }) {
  const capacity = Math.floor(o.height / o.pitch);
  const first = o.lines <= capacity ? 0 : Math.round(Math.min(1, Math.max(0, o.scrollRatio)) * (o.lines - capacity));
  return { first, sliderTop: (o.firstVisible - first) * o.pitch, sliderHeight: Math.max(o.pitch * 2, o.visibleLines * o.pitch) };
}
