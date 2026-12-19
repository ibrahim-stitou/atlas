// Paramètres apportés par les extensions activées : liste, valeur lue dans settings.json, écriture,
// et transmission aux serveurs de langage de l'extension.
import { createSignal } from "solid-js";
import { checkSettingValue, type ExtensionSetting, nestSettings } from "./extensionsLogic";
import { DEFAULTS, rawSettings, updateRawSetting } from "./settings";

const [extensionSettings, setList] = createSignal<ExtensionSetting[]>([]);
export { extensionSettings };

/** Remplace la liste ; une clé d'Atlas ou déjà prise par une autre extension est ignorée. */
export function setExtensionSettings(list: ExtensionSetting[]) {
  const seen = new Set<string>(Object.keys(DEFAULTS));
  setList(list.filter((s) => !seen.has(s.key) && seen.add(s.key)));
}

/** Valeur effective : celle de settings.json si elle convient, sinon la valeur par défaut. */
export const extensionSettingValue = (s: ExtensionSetting) => checkSettingValue(s, rawSettings()[s.key]);

/** Réglages d'une extension, imbriqués (`{ demo: { trace: "off" } }`), pour ses serveurs de langage. */
export function extensionConfiguration(extension: string): Record<string, unknown> {
  return nestSettings(Object.fromEntries(extensionSettings().filter((s) => s.extension === extension).map((s) => [s.key, extensionSettingValue(s)])));
}

const listeners: Array<(extension: string) => void> = [];
/** Appelé après chaque changement d'un paramètre d'extension (serveurs de langage à prévenir). */
export const onExtensionSettingChange = (f: (extension: string) => void) => void listeners.push(f);

export async function updateExtensionSetting(s: ExtensionSetting, value: unknown) {
  await updateRawSetting(s.key, checkSettingValue(s, value));
  for (const f of listeners) f(s.extension);
}
