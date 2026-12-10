// Liste des tâches de Claude, reconstituée depuis ses appels d'outils :
// `TodoWrite` (la liste entière à chaque appel) ou `TaskCreate` / `TaskUpdate`
// (une tâche à la fois, identifiant donné dans le résultat de `TaskCreate`).

export type TodoStatus = "pending" | "in_progress" | "completed";

export interface Todo {
  id: string;
  content: string;
  /** Forme « en cours » (« Lancement des tests »), affichée pendant le travail. */
  activeForm: string;
  status: TodoStatus;
}

export interface TodoState {
  todos: Todo[];
  /** `TaskCreate` en attente de son résultat, par identifiant d'appel d'outil. */
  pending: Record<string, { content: string; activeForm: string }>;
}

export const emptyTodos = (): TodoState => ({ todos: [], pending: {} });

const STATUSES = new Set(["pending", "in_progress", "completed"]);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Un appel d'outil de Claude (fil principal). */
export function onToolUse(state: TodoState, id: string, name: string, input: any): TodoState {
  if (!input || typeof input !== "object") return state;
  if (name === "TodoWrite" && Array.isArray(input.todos)) {
    const todos = input.todos
      .filter((t: any) => t && str(t.content))
      .map((t: any, i: number) => ({
        id: String(i + 1),
        content: str(t.content),
        activeForm: str(t.activeForm) || str(t.content),
        status: STATUSES.has(t.status) ? t.status : "pending",
      }));
    return { ...state, todos };
  }
  if (name === "TaskCreate" && str(input.subject)) {
    const content = str(input.subject);
    return { ...state, pending: { ...state.pending, [id]: { content, activeForm: str(input.activeForm) || content } } };
  }
  if (name === "TaskUpdate" && input.taskId != null) {
    const taskId = String(input.taskId);
    if (input.status === "deleted") return { ...state, todos: state.todos.filter((t) => t.id !== taskId) };
    return {
      ...state,
      todos: state.todos.map((t) =>
        t.id !== taskId
          ? t
          : {
              ...t,
              content: str(input.subject) || t.content,
              activeForm: str(input.activeForm) || t.activeForm,
              status: STATUSES.has(input.status) ? input.status : t.status,
            },
      ),
    };
  }
  return state;
}

/** Le résultat d'un appel d'outil : donne l'identifiant d'une tâche créée. */
export function onToolResult(state: TodoState, toolUseId: string, content: unknown, isError: boolean): TodoState {
  const created = state.pending[toolUseId];
  if (!created) return state;
  const { [toolUseId]: _, ...pending } = state.pending;
  if (isError) return { ...state, pending };
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((c: any) => str(c?.text)).join(" ") : "";
  const id = /#\s*(\w+)/.exec(text)?.[1] ?? /\b(\d+)\b/.exec(text)?.[1] ?? String(state.todos.length + 1);
  return { pending, todos: [...state.todos.filter((t) => t.id !== id), { id, ...created, status: "pending" }] };
}

export const doneCount = (todos: Todo[]) => todos.filter((t) => t.status === "completed").length;
