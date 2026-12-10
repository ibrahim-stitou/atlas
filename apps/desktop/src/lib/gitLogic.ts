// Logique Git pure (testée à part) : marqueurs de conflit, graphe des commits, références, âges.

// ── Conflits ────────────────────────────────────────────────────────────

export interface Conflict {
  /** Début de la ligne `<<<<<<<`. */
  from: number;
  /** Fin du bloc, saut de ligne de `>>>>>>>` compris. */
  to: number;
  ours: { from: number; to: number };
  /** Ancêtre commun (style diff3), s'il est présent. */
  base: { from: number; to: number } | null;
  theirs: { from: number; to: number };
  oursLabel: string;
  theirsLabel: string;
  /** Positions des lignes de marqueur (début de ligne). */
  markers: number[];
}

export type Resolution = "ours" | "theirs" | "both" | "base";

/** Blocs de conflit d'un texte (marqueurs en début de ligne, sept caractères). */
export function parseConflicts(text: string): Conflict[] {
  const out: Conflict[] = [];
  let pos = 0;
  let cur: Partial<Conflict> & { stage?: "ours" | "base" | "theirs"; start?: number } = {};
  const reset = () => (cur = {});
  while (pos <= text.length) {
    const nl = text.indexOf("\n", pos);
    const end = nl < 0 ? text.length : nl + 1;
    const line = text.slice(pos, nl < 0 ? text.length : nl).replace(/\r$/, "");
    if (line.startsWith("<<<<<<<")) {
      cur = { from: pos, oursLabel: line.slice(7).trim(), markers: [pos], stage: "ours", start: end };
    } else if (cur.stage === "ours" && line.startsWith("|||||||")) {
      cur.ours = { from: cur.start!, to: pos };
      cur.markers!.push(pos);
      cur.stage = "base";
      cur.start = end;
    } else if ((cur.stage === "ours" || cur.stage === "base") && line.startsWith("=======") && line.trimEnd().length === 7) {
      if (cur.stage === "ours") cur.ours = { from: cur.start!, to: pos };
      else cur.base = { from: cur.start!, to: pos };
      cur.markers!.push(pos);
      cur.stage = "theirs";
      cur.start = end;
    } else if (cur.stage === "theirs" && line.startsWith(">>>>>>>")) {
      cur.markers!.push(pos);
      out.push({
        from: cur.from!,
        to: end,
        ours: cur.ours!,
        base: cur.base ?? null,
        theirs: { from: cur.start!, to: pos },
        oursLabel: cur.oursLabel!,
        theirsLabel: line.slice(7).trim(),
        markers: cur.markers!,
      });
      reset();
    }
    if (nl < 0) break;
    pos = end;
  }
  return out;
}

/** Remplacement qui résout un conflit. */
export function resolveConflict(text: string, c: Conflict, how: Resolution): { from: number; to: number; insert: string } {
  const slice = (r: { from: number; to: number } | null) => (r ? text.slice(r.from, r.to) : "");
  const insert =
    how === "ours" ? slice(c.ours) : how === "theirs" ? slice(c.theirs) : how === "base" ? slice(c.base) : slice(c.ours) + slice(c.theirs);
  return { from: c.from, to: c.to, insert };
}

/** Texte entier avec tous les conflits résolus du même côté. */
export function resolveAll(text: string, how: Resolution): string {
  let out = text;
  for (const c of parseConflicts(text).reverse()) {
    const r = resolveConflict(text, c, how);
    out = out.slice(0, r.from) + r.insert + out.slice(r.to);
  }
  return out;
}

// ── Graphe des commits ──────────────────────────────────────────────────

export interface GraphSegment {
  /** Colonnes de départ et d'arrivée ; y en fraction de hauteur de ligne (0 haut, 0.5 point, 1 bas). */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
}

export interface GraphRow {
  /** Colonne du point du commit. */
  lane: number;
  color: number;
  /** Nombre de colonnes occupées par la ligne. */
  width: number;
  segments: GraphSegment[];
}

/** Colonnes et traits du graphe, pour des commits en ordre topologique (enfants d'abord). */
export function layoutGraph(commits: { hash: string; parents: string[] }[]): GraphRow[] {
  const lanes: (string | null)[] = [];
  const colors: number[] = [];
  let nextColor = 0;
  const free = () => {
    const i = lanes.indexOf(null);
    return i < 0 ? lanes.length : i;
  };
  return commits.map((c) => {
    const before = lanes.slice();
    let lane = lanes.indexOf(c.hash);
    if (lane < 0) {
      lane = free();
      lanes[lane] = c.hash;
      colors[lane] = nextColor++;
    }
    const color = colors[lane];
    const segments: GraphSegment[] = [];
    // Moitié haute : branches qui arrivent sur ce commit, et celles qui passent.
    before.forEach((h, i) => {
      if (h === c.hash) segments.push({ x1: i, y1: 0, x2: lane, y2: 0.5, color: colors[i] });
    });
    for (let i = 0; i < lanes.length; i++) if (lanes[i] === c.hash && i !== lane) lanes[i] = null;
    // Moitié basse : vers les parents.
    const [first, ...others] = c.parents;
    if (first === undefined) lanes[lane] = null;
    else {
      const existing = lanes.indexOf(first);
      if (existing > lane) {
        // Parent déjà attendu plus à droite : cette colonne-là rejoint la nôtre, la lignée reste à gauche.
        segments.push({ x1: existing, y1: 0, x2: lane, y2: 1, color: colors[existing] });
        lanes[existing] = null;
        lanes[lane] = first;
        segments.push({ x1: lane, y1: 0.5, x2: lane, y2: 1, color });
      } else if (existing >= 0 && existing !== lane) {
        segments.push({ x1: lane, y1: 0.5, x2: existing, y2: 1, color: colors[existing] });
        lanes[lane] = null;
      } else {
        lanes[lane] = first;
        segments.push({ x1: lane, y1: 0.5, x2: lane, y2: 1, color });
      }
    }
    for (const p of others) {
      let i = lanes.indexOf(p);
      if (i < 0) {
        i = free();
        lanes[i] = p;
        colors[i] = nextColor++;
      }
      segments.push({ x1: lane, y1: 0.5, x2: i, y2: 1, color: colors[i] });
    }
    // Branches qui passent sans toucher ce commit.
    before.forEach((h, i) => {
      if (h !== null && h !== c.hash && lanes[i] === h) segments.push({ x1: i, y1: 0, x2: i, y2: 1, color: colors[i] });
    });
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    const width = Math.max(lane + 1, before.length, lanes.length, ...segments.map((s) => Math.max(s.x1, s.x2) + 1));
    return { lane, color, width, segments };
  });
}

// ── Références et dates ─────────────────────────────────────────────────

export interface RefBadge {
  kind: "head" | "branch" | "remote" | "tag";
  name: string;
}

/** `HEAD -> main`, `origin/main`, `tag: v1` → badges. */
export function parseRefs(refs: string[], remotes = ["origin", "upstream"]): RefBadge[] {
  return refs
    .filter((r) => r !== "HEAD" && !r.endsWith("/HEAD"))
    .map((r): RefBadge => {
      if (r.startsWith("HEAD -> ")) return { kind: "head", name: r.slice(8) };
      if (r.startsWith("tag: ")) return { kind: "tag", name: r.slice(5) };
      if (remotes.some((p) => r.startsWith(`${p}/`))) return { kind: "remote", name: r };
      return { kind: "branch", name: r };
    });
}

/** « il y a 3 jours » à partir d'un instant en secondes. */
export function age(seconds: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.round(now - seconds));
  const units: [number, string, string][] = [
    [31_536_000, "an", "ans"],
    [2_592_000, "mois", "mois"],
    [604_800, "semaine", "semaines"],
    [86_400, "jour", "jours"],
    [3_600, "heure", "heures"],
    [60, "minute", "minutes"],
  ];
  for (const [size, one, many] of units) {
    const n = Math.floor(s / size);
    if (n >= 1) return `il y a ${n} ${n > 1 ? many : one}`;
  }
  return "à l'instant";
}

export const shortHash = (hash: string) => hash.slice(0, 7);
export const UNCOMMITTED = "0".repeat(40);

/** Message d'une remise sans le préfixe ajouté par Git (« On main: », « WIP on main: »). */
export const stashLabel = (message: string) => message.replace(/^(WIP on|On) [^:]+: /, "") || message;
