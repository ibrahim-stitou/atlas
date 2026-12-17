// Assistant « Nouveau projet Spring Boot » : Spring Initializr (start.spring.io), puis ouverture.
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { dismiss, notify, notifyError, notifyWarning } from "./notify";
import { openPick, promptText } from "./ui";
import { openWorkspace } from "./project";
import { type Choice, dependencies, initializrQuery, options, parseDependencies } from "./springLogic";

function choose(placeholder: string, values: Choice[], current?: string): Promise<string | null> {
  return new Promise((resolve) =>
    openPick({
      placeholder,
      items: values.map((v) => ({ id: v.id, label: v.name, detail: v.id === current ? "par défaut" : undefined })),
      current,
      onAccept: (id) => resolve(id),
      onCancel: () => resolve(null),
    }),
  );
}

const POPULAR = "web, devtools, lombok, validation, data-jpa, postgresql, security, actuator";

export async function newSpringProject() {
  const loading = notify("Spring Initializr : chargement du catalogue…", { timeout: 60_000, key: "spring.meta" });
  let meta: any;
  try {
    meta = JSON.parse(await invoke<string>("spring_metadata"));
  } catch (e) {
    return notifyError(`Catalogue de start.spring.io indisponible : ${e}`);
  } finally {
    dismiss(loading);
  }
  const types = options(meta, "type");
  const type = await choose("Outil de build", types.values.filter((t) => t.id.endsWith("-project")), types.default);
  if (!type) return;
  const languages = options(meta, "language");
  const language = await choose("Langage", languages.values, languages.default);
  if (!language) return;
  const boots = options(meta, "bootVersion");
  const bootVersion = await choose("Version de Spring Boot", boots.values, boots.default);
  if (!bootVersion) return;
  const groupId = (await promptText("Groupe (groupId)", options(meta, "groupId").default ?? "com.example"))?.trim();
  if (!groupId) return;
  const artifactId = (await promptText("Artefact (artifactId, nom du dossier)", options(meta, "artifactId").default ?? "demo"))?.trim();
  if (!artifactId) return;
  const javas = options(meta, "javaVersion");
  const javaVersion = await choose("Version de Java", javas.values, javas.default);
  if (!javaVersion) return;
  const packagings = options(meta, "packaging");
  const packaging = await choose("Empaquetage (war pour un serveur Jakarta EE externe)", packagings.values, packagings.default);
  if (!packaging) return;
  const text = await promptText(`Dépendances, séparées par des virgules (ex. ${POPULAR})`, "web, devtools");
  if (text === null) return;
  const deps = parseDependencies(text, dependencies(meta));
  if (deps.unknown.length) notifyWarning(`Dépendances inconnues ignorées : ${deps.unknown.join(", ")}`);
  const parent = await open({ directory: true, multiple: false, title: "Dossier où créer le projet" });
  if (typeof parent !== "string") return;
  const progress = notify(`Création de ${artifactId}…`, { timeout: 120_000, key: "spring.create" });
  try {
    const query = initializrQuery({ type, language, bootVersion, groupId, artifactId, javaVersion, packaging, dependencies: deps.ids });
    const dir = await invoke<string>("spring_create", { query, parent, name: artifactId });
    dismiss(progress);
    await openWorkspace(dir);
  } catch (e) {
    dismiss(progress);
    notifyError(`Projet Spring Boot non créé : ${e}`);
  }
}
