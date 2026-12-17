// Logique pure de l'assistant Spring Initializr (testée dans javaLogic.test.ts).

export interface Choice {
  id: string;
  name: string;
}

/** Liste d'options du catalogue d'Initializr (v2.2) et sa valeur par défaut. */
export function options(meta: any, key: string): { values: Choice[]; default?: string } {
  const field = meta?.[key];
  const values: Choice[] = (field?.values ?? []).filter((v: any) => typeof v?.id === "string").map((v: any) => ({ id: v.id, name: v.name ?? v.id }));
  return { values, default: typeof field?.default === "string" ? field.default : undefined };
}

/** Toutes les dépendances du catalogue (groupes aplatis). */
export function dependencies(meta: any): Choice[] {
  return (meta?.dependencies?.values ?? []).flatMap((g: any) => (g?.values ?? []).map((d: any) => ({ id: d.id, name: d.name ?? d.id })));
}

/** Identifiants saisis (« web, jpa » …) : connus d'un côté, inconnus de l'autre. */
export function parseDependencies(text: string, known: readonly Choice[]): { ids: string[]; unknown: string[] } {
  const ids: string[] = [];
  const unknown: string[] = [];
  const set = new Set(known.map((k) => k.id));
  for (const raw of text.split(/[\s,;]+/)) {
    const id = raw.trim().toLowerCase();
    if (!id || ids.includes(id)) continue;
    (set.has(id) || !known.length ? ids : unknown).push(id);
  }
  return { ids, unknown };
}

/** Paquet Java valide à partir du groupe et de l'artefact (« com.example » + « my-app » → com.example.myapp). */
export function packageName(group: string, artifact: string): string {
  return [...group.split("."), artifact]
    .map((p) => p.toLowerCase().replace(/[^a-z0-9_]/g, ""))
    .filter(Boolean)
    .map((p) => (/^\d/.test(p) ? `_${p}` : p))
    .join(".");
}

export interface ProjectSpec {
  type: string;
  language: string;
  bootVersion: string;
  groupId: string;
  artifactId: string;
  javaVersion: string;
  packaging: string;
  dependencies: string[];
}

/** Requête de starter.zip. */
export function initializrQuery(p: ProjectSpec): string {
  const params = new URLSearchParams({
    type: p.type,
    language: p.language,
    bootVersion: p.bootVersion,
    groupId: p.groupId,
    artifactId: p.artifactId,
    name: p.artifactId,
    packageName: packageName(p.groupId, p.artifactId),
    javaVersion: p.javaVersion,
    packaging: p.packaging,
  });
  if (p.dependencies.length) params.set("dependencies", p.dependencies.join(","));
  return params.toString();
}

// ── Complétion d'application.properties / application.yml ─────────────────

export interface SpringProperty {
  name: string;
  type?: string;
  description?: string;
  default?: string;
  values?: string[];
  deprecated?: boolean;
}

/** Fichier de configuration Spring Boot (application*.properties|yml, bootstrap*). */
export const isSpringConfig = (path: string) => /(^|[\\/])(application|bootstrap)(-[\w.-]+)?\.(properties|ya?ml)$/i.test(path);

/** Clé en cours de saisie en début de ligne d'un .properties, ou null (valeur, commentaire). */
export function propertiesKey(before: string): string | null {
  const m = /^\s*([\w.\-[\]]*)$/.exec(before);
  return m ? m[1] : null;
}

/**
 * YAML : chemin des clés parentes de la ligne `index` (indentation `indent`), d'après les lignes
 * « clé: » moins indentées au-dessus. null si la ligne n'est pas une position de clé.
 */
export function yamlContext(lines: readonly string[], index: number, before: string): { parent: string; prefix: string } | null {
  const m = /^(\s*)([\w.-]*)$/.exec(before);
  if (!m) return null;
  let indent = m[1].length;
  const path: string[] = [];
  for (let i = index - 1; i >= 0 && indent > 0; i--) {
    const l = /^(\s*)([\w.-]+):\s*(#.*)?$/.exec(lines[i]);
    if (!l) {
      if (/^\s*(#|$)/.test(lines[i]) || /^\s*-/.test(lines[i])) continue;
      if (lines[i].search(/\S/) < indent) return null; // clé: valeur moins indentée : pas un parent
      continue;
    }
    if (l[1].length < indent) {
      path.unshift(l[2]);
      indent = l[1].length;
    }
  }
  // Clé pointée (« spring.jpa.sh ») : la partie avant le dernier point complète le chemin.
  const dot = m[2].lastIndexOf(".");
  if (dot >= 0) path.push(...m[2].slice(0, dot).split(".").filter(Boolean));
  return { parent: path.join("."), prefix: m[2].slice(dot + 1) };
}

/** Segments proposés sous `parent` : [segment, propriété si c'est une feuille]. */
export function yamlChildren(props: readonly SpringProperty[], parent: string): [string, SpringProperty | undefined][] {
  const base = parent ? `${parent}.` : "";
  const out = new Map<string, SpringProperty | undefined>();
  for (const p of props) {
    if (!p.name.startsWith(base)) continue;
    const rest = p.name.slice(base.length);
    const dot = rest.indexOf(".");
    const seg = dot < 0 ? rest : rest.slice(0, dot);
    if (!seg) continue;
    if (dot < 0) out.set(seg, p);
    else if (!out.has(seg)) out.set(seg, undefined);
  }
  return [...out];
}
