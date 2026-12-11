/** Touche pressée, sous une forme stable : « Ctrl+Alt+Shift+K », « F5 », « Ctrl+ArrowUp ». */
export interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

const MODIFIERS = new Set(["Control", "Alt", "Shift", "Meta", "AltGraph", "OS"]);
const NAMES: Record<string, string> = { " ": "Space", Esc: "Escape", Del: "Delete", Up: "ArrowUp", Down: "ArrowDown", Left: "ArrowLeft", Right: "ArrowRight" };

/** Touche principale, indépendante de la disposition pour les lettres et les chiffres. */
function mainKey(e: KeyLike): string | null {
  if (MODIFIERS.has(e.key)) return null;
  const letter = /^Key([A-Z])$/.exec(e.code);
  if (letter) return letter[1];
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
  if (digit) return digit[1];
  if (/^F\d{1,2}$/.test(e.key)) return e.key;
  const k = NAMES[e.key] ?? e.key;
  return k.length === 1 ? k.toUpperCase() : k;
}

/** Combinaison de l'évènement, ou null pour une touche de modification seule. */
export function eventKeys(e: KeyLike): string | null {
  const main = mainKey(e);
  if (!main) return null;
  return [e.ctrlKey || e.metaKey ? "Ctrl" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : "", main].filter(Boolean).join("+");
}

/** Forme canonique d'un raccourci écrit à la main (« maj+ctrl+k » → « Ctrl+Shift+K »). */
export function normalizeKeys(text: string): string {
  const parts = text.split("+").map((p) => p.trim()).filter(Boolean);
  const mods = new Set<string>();
  let main = "";
  for (const p of parts) {
    const l = p.toLowerCase();
    if (l === "ctrl" || l === "control" || l === "cmd" || l === "meta") mods.add("Ctrl");
    else if (l === "alt" || l === "option") mods.add("Alt");
    else if (l === "shift" || l === "maj") mods.add("Shift");
    else main = p.length === 1 ? p.toUpperCase() : (NAMES[p] ?? p.charAt(0).toUpperCase() + p.slice(1));
  }
  if (!main) return "";
  return [...["Ctrl", "Alt", "Shift"].filter((m) => mods.has(m)), main].join("+");
}

/** Une combinaison utilisable seule : avec Ctrl ou Alt, ou une touche de fonction. */
export function isAssignable(keys: string): boolean {
  if (!keys) return false;
  const main = keys.split("+").pop()!;
  return /(^|\+)(Ctrl|Alt)\+/.test(keys) || /^F\d{1,2}$/.test(main);
}

export interface Binding {
  id: string;
  keys: string;
}

/** Autres commandes qui portent déjà ces touches. */
export function conflicts(keys: string, id: string, bindings: Binding[]): string[] {
  const k = normalizeKeys(keys);
  return bindings.filter((b) => b.id !== id && b.keys && normalizeKeys(b.keys) === k).map((b) => b.id);
}

/** Raccourci effectif : celui de l'utilisateur (« » = retiré), sinon celui par défaut. */
export function effectiveKeys(id: string, defaults: string | undefined, overrides: Record<string, string>): string | undefined {
  if (id in overrides) return overrides[id] || undefined;
  return defaults;
}
