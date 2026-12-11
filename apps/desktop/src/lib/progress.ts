// Registre des travaux en cours (voir progressLogic) : chaque source déclare début, avancement et fin.
import { createSignal } from "solid-js";
import { applyLspProgress, type Job } from "./progressLogic";

export const [jobs, setJobs] = createSignal<Job[]>([]);

let next = 1;

/** Commence un travail ; la fonction rendue le termine. */
export function beginJob(source: string, title: string): () => void {
  const id = `job:${next++}`;
  setJobs((list) => [...list, { id, source, title }]);
  return () => endJob(id);
}

export function endJob(id: string) {
  setJobs((list) => list.filter((j) => j.id !== id));
}

/** Retire tous les travaux dont l'identifiant commence par `prefix` (serveur arrêté…). */
export function endJobs(prefix: string) {
  setJobs((list) => list.filter((j) => !j.id.startsWith(prefix)));
}

/** Avance d'un serveur de langage (`$/progress`). */
export function lspProgress(server: string, token: string | number, value: Parameters<typeof applyLspProgress>[3]) {
  const id = `lsp:${server}:${token}`;
  setJobs((list) => {
    const current = list.find((j) => j.id === id);
    const job = applyLspProgress(current, id, server, value);
    if (!job) return list.filter((j) => j.id !== id);
    return current ? list.map((j) => (j.id === id ? job : j)) : [...list, job];
  });
}

/** Exécute `fn` en l'affichant comme travail en cours. */
export async function withJob<T>(source: string, title: string, fn: () => Promise<T>): Promise<T> {
  const done = beginJob(source, title);
  try {
    return await fn();
  } finally {
    done();
  }
}
