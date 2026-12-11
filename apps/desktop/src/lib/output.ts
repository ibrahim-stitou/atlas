// Onglet « Sortie » du panneau du bas : journaux par canal (serveurs de langage, Git…).
import { createSignal } from "solid-js";
import { createStore, produce } from "solid-js/store";

const MAX_LINES = 2000;

export const [outputChannels, setOutputChannels] = createStore<Record<string, string[]>>({});
/** Canal affiché ; le premier qui écrit est choisi par défaut. */
export const [outputChannel, setOutputChannel] = createSignal<string | null>(null);

/** Ajoute des lignes horodatées au canal (créé au besoin). */
export function appendOutput(channel: string, text: string) {
  const time = new Date().toLocaleTimeString();
  const lines = text.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n").map((l, i) => (i === 0 ? `[${time}] ${l}` : l));
  setOutputChannels(
    produce((all) => {
      const list = (all[channel] ??= []);
      list.push(...lines);
      if (list.length > MAX_LINES) list.splice(0, list.length - MAX_LINES);
    }),
  );
  if (outputChannel() === null) setOutputChannel(channel);
}

export function clearOutput(channel: string) {
  setOutputChannels(channel, []);
}
