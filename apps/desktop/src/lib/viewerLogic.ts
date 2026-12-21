// Visionneuse des fichiers qui ne sont pas du texte (images, PDF, audio, vidéo, binaires) : logique pure.

export type ViewerKind = "image" | "pdf" | "audio" | "video" | "binary";

/** Fichier ouvert dans la visionneuse (réponse de `viewer_open`). */
export interface ViewerInfo {
  key: string;
  kind: ViewerKind;
  mime: string;
  size: number;
  /** Premiers octets d'un binaire inconnu. */
  head?: number[] | null;
  /** L'application du système peut l'ouvrir sans risque. */
  systemOpen: boolean;
}

/** Extensions ouvertes directement dans la visionneuse, sans tenter de les lire comme du texte.
 * (Le SVG reste du texte modifiable ; son aperçu s'ouvre à côté.) */
const MEDIA = /\.(png|apng|jpe?g|jfif|pjpeg|pjp|gif|webp|avif|bmp|ico|cur|pdf|mp3|wav|ogg|oga|opus|flac|m4a|aac|mp4|m4v|webm|ogv|mov)$/i;

export function isMediaPath(path: string): boolean {
  return MEDIA.test(path);
}

/** Erreur de lecture d'un fichier qui n'est pas du texte UTF-8 (message d'atlas-core). */
export function isBinaryError(error: unknown): boolean {
  return String(error).includes("fichier binaire ou non UTF-8");
}

/** Taille lisible : 512 o, 1,5 Ko, 12,3 Mo… (séparateur décimal de `locale`). */
export function formatSize(bytes: number, locale = "fr"): string {
  const units = locale.startsWith("fr") ? ["o", "Ko", "Mo", "Go"] : ["B", "KB", "MB", "GB"];
  let n = bytes;
  let u = 0;
  while (n >= 1024 && u < units.length - 1) {
    n /= 1024;
    u++;
  }
  const digits = u === 0 || n >= 100 ? 0 : 1;
  return `${n.toLocaleString(locale, { maximumFractionDigits: digits })} ${units[u]}`;
}

/** Lignes d'un aperçu hexadécimal : position, 16 octets en hexadécimal, caractères ASCII imprimables. */
export function hexDump(bytes: ArrayLike<number>, width = 16): Array<{ offset: string; hex: string; ascii: string }> {
  const out: Array<{ offset: string; hex: string; ascii: string }> = [];
  for (let i = 0; i < bytes.length; i += width) {
    const row = Array.from({ length: Math.min(width, bytes.length - i) }, (_, k) => bytes[i + k]);
    out.push({
      offset: i.toString(16).padStart(8, "0"),
      hex: row.map((b) => b.toString(16).padStart(2, "0")).join(" "),
      ascii: row.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : "·")).join(""),
    });
  }
  return out;
}

/** Description d'un binaire d'après sa signature (premiers octets) ; `null` si inconnue. */
export function binarySignature(head: ArrayLike<number> | null | undefined): string | null {
  if (!head || head.length < 4) return null;
  const at = (s: number[], offset = 0) => s.every((b, i) => head[offset + i] === b);
  if (at([0x50, 0x4b, 0x03, 0x04])) return "archive ZIP (ou document Office, JAR, APK…)";
  if (at([0x4d, 0x5a])) return "programme Windows (exécutable)";
  if (at([0x7f, 0x45, 0x4c, 0x46])) return "programme Linux (ELF)";
  if (at([0xcf, 0xfa, 0xed, 0xfe]) || at([0xca, 0xfe, 0xba, 0xbe])) return "programme macOS ou classe Java";
  if (at([0x53, 0x51, 0x4c, 0x69, 0x74, 0x65])) return "base de données SQLite";
  if (at([0x1f, 0x8b])) return "archive gzip";
  if (at([0x37, 0x7a, 0xbc, 0xaf])) return "archive 7-Zip";
  if (at([0x52, 0x61, 0x72, 0x21])) return "archive RAR";
  if (at([0x00, 0x61, 0x73, 0x6d])) return "module WebAssembly";
  if (at([0xd0, 0xcf, 0x11, 0xe0])) return "document Office ancien format (doc, xls, ppt)";
  if (at([0x49, 0x49, 0x2a, 0x00]) || at([0x4d, 0x4d, 0x00, 0x2a])) return "image TIFF";
  if (at([0x00, 0x01, 0x00, 0x00]) || at([0x4f, 0x54, 0x54, 0x4f])) return "police de caractères";
  if (at([0x77, 0x4f, 0x46, 0x46]) || at([0x77, 0x4f, 0x46, 0x32])) return "police web (WOFF)";
  return null;
}
