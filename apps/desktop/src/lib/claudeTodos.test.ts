import { describe, expect, it } from "vitest";
import { doneCount, emptyTodos, onToolResult, onToolUse } from "./claudeTodos";

describe("liste des tâches de Claude", () => {
  it("TodoWrite remplace la liste entière", () => {
    let s = onToolUse(emptyTodos(), "a", "TodoWrite", {
      todos: [
        { content: "Lire le code", activeForm: "Lecture du code", status: "completed" },
        { content: "Écrire les tests", activeForm: "Écriture des tests", status: "in_progress" },
        { content: "", status: "pending" },
      ],
    });
    expect(s.todos.map((t) => [t.content, t.status])).toEqual([
      ["Lire le code", "completed"],
      ["Écrire les tests", "in_progress"],
    ]);
    expect(doneCount(s.todos)).toBe(1);
    s = onToolUse(s, "b", "TodoWrite", { todos: [{ content: "Seule", status: "bizarre" }] });
    expect(s.todos).toEqual([{ id: "1", content: "Seule", activeForm: "Seule", status: "pending" }]);
  });

  it("TaskCreate prend son identifiant dans le résultat, TaskUpdate le suit", () => {
    let s = onToolUse(emptyTodos(), "t1", "TaskCreate", { subject: "Corriger le bug", description: "…", activeForm: "Correction" });
    expect(s.todos).toEqual([]);
    s = onToolResult(s, "t1", [{ type: "text", text: "Task #7 created successfully: Corriger le bug" }], false);
    expect(s.todos).toEqual([{ id: "7", content: "Corriger le bug", activeForm: "Correction", status: "pending" }]);
    expect(s.pending).toEqual({});
    s = onToolUse(s, "t2", "TaskUpdate", { taskId: "7", status: "in_progress" });
    expect(s.todos[0].status).toBe("in_progress");
    s = onToolUse(s, "t3", "TaskUpdate", { taskId: "7", status: "deleted" });
    expect(s.todos).toEqual([]);
  });

  it("ignore les créations en échec et les outils sans rapport", () => {
    let s = onToolUse(emptyTodos(), "t1", "TaskCreate", { subject: "X" });
    s = onToolResult(s, "t1", "erreur", true);
    expect(s).toEqual(emptyTodos());
    expect(onToolUse(s, "r", "Read", { file_path: "a" })).toBe(s);
    expect(onToolResult(s, "inconnu", "Task #1", false)).toBe(s);
  });
});
