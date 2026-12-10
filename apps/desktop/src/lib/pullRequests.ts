// Pull requests GitHub, par la CLI `gh` : liste, détail, fichiers, commentaires et revues.
import { createSignal } from "solid-js";
import { repo } from "./git";
import { notifyInfo } from "./notify";

export interface PrAuthor {
  login: string;
}

export interface PrSummary {
  number: number;
  title: string;
  author: PrAuthor | null;
  headRefName: string;
  baseRefName: string;
  isDraft: boolean;
  updatedAt: string;
  reviewDecision: string;
  url: string;
  additions: number;
  deletions: number;
}

export interface PrComment {
  author: PrAuthor | null;
  body: string;
  createdAt: string;
}

export interface PrReview {
  author: PrAuthor | null;
  body: string;
  state: string;
  submittedAt: string;
}

export interface PrDetail extends PrSummary {
  body: string;
  state: string;
  createdAt: string;
  mergeable: string;
  comments: PrComment[];
  reviews: PrReview[];
  files: { path: string; additions: number; deletions: number }[];
}

export const [prOpen, setPrOpen] = createSignal(false);

export function openPullRequests() {
  if (!repo()) return void notifyInfo("Ce dossier n'est pas dans un dépôt Git.");
  setPrOpen(true);
}

export const REVIEW_LABELS: Record<string, string> = {
  APPROVED: "approuvée",
  CHANGES_REQUESTED: "modifications demandées",
  REVIEW_REQUIRED: "revue requise",
  COMMENTED: "commentée",
  DISMISSED: "écartée",
  PENDING: "en attente",
};

/** Message lisible pour une erreur de `gh`. */
export function ghError(e: unknown): string {
  const msg = String(e);
  if (/not found|introuvable|program not found|cannot find|No such file/i.test(msg) && /gh\b/i.test(msg))
    return "La CLI GitHub (gh) est introuvable. Installez-la depuis cli.github.com, puis lancez « gh auth login ».";
  if (/auth login|not logged|authentication/i.test(msg)) return "La CLI GitHub n'est pas connectée : lancez « gh auth login » dans un terminal.";
  if (/no git remotes|none of the git remotes|not a github/i.test(msg)) return "Ce dépôt n'a pas de dépôt distant GitHub.";
  return msg;
}

/** Événements de la discussion (commentaires et revues), du plus ancien au plus récent. */
export function timeline(d: PrDetail): { author: string; body: string; at: string; state: string | null }[] {
  return [
    ...d.comments.map((c) => ({ author: c.author?.login ?? "?", body: c.body, at: c.createdAt, state: null })),
    ...d.reviews.filter((r) => r.body.trim() || r.state !== "COMMENTED").map((r) => ({ author: r.author?.login ?? "?", body: r.body, at: r.submittedAt, state: r.state })),
  ].sort((a, b) => a.at.localeCompare(b.at));
}
