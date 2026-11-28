import { describe, expect, it } from "vitest";
import { findCoreAction } from "../src/guidance/lifecycle.ts";
import type { LearnedAction } from "../src/learn/learner.ts";

const save = (id: string, method: string, path: string, triggers: [string, number][], statuses: Record<string, number> = { "2xx": 10 }): LearnedAction => ({
  id, label: id, method, path, seen: triggers.reduce((n, [, c]) => n + c, 0), firstSeen: 1, lastSeen: 1, statuses,
  fields: {}, triggers: triggers.map(([label, count]) => ({ type: "click" as const, label, count })), triggerPages: {}, review: "suggested",
});

describe("main action", () => {
  it("picks what people come to make, not tag chips, formatting keys, a delete or a button that keeps failing (an invented recipe box)", () => {
    const core = findCoreAction([
      // Tidying a recipe: many different tag chips, plus bold and strike keys pressed more than anything.
      save("recipe.update", "PATCH", "/api/recipes/:id", [["Vegetarian", 4], ["B", 30], ["Quick", 3], ["S", 8], ["Batch-cook", 3], ["Dessert", 2], ["Under 30 min", 2]]),
      // Pressed often, but three times in four the server refused it.
      save("share.create", "POST", "/api/shares", [["Share with a friend", 12]], { "2xx": 1, "5xx": 3 }),
      save("photo.delete", "DELETE", "/api/photos/:id", [["Remove photo", 16]]),
      save("recipe.create", "POST", "/api/recipes", [["Save recipe", 4], ["Save and start another", 2]]),
    ]);
    expect(core?.action.id).toBe("recipe.create");
    expect(core?.reason).toContain('"Save recipe" pressed 6 times');
    expect(core?.reason).toContain("creates something");
  });

  it("with a few presses, making something beats changing it, as in a learner's run (how a task list looks to one)", () => {
    const core = findCoreAction([
      save("task.update", "PATCH", "/api/tasks/:id", [["Mark done", 3]]),
      save("project.create", "POST", "/api/projects", [["New project", 1]]),
    ]);
    expect(core?.action.id).toBe("project.create");
  });

  it("never picks looking after the system, however often it was pressed", () => {
    const core = findCoreAction([save("db.create", "POST", "/db.htm", [["INITIALIZE", 9]]), save("contact.create", "POST", "/contact.htm", [["Send", 1]])].map((a) => ({ ...a, uiLabel: a.triggers[0]!.label })));
    expect(core?.action.id).toBe("contact.create");
  });

  it("a save behind a button is a candidate whatever its address says", () => {
    expect(findCoreAction([save("subscribe.create", "POST", "/subscribe", [["Subscribe", 1]]), save("get_started.create", "POST", "/get-started", [["Get started", 2]])])?.action.id).toBe("get_started.create");
  });

  it("still picks an edit when editing is what the product is for", () => {
    const core = findCoreAction([
      save("document.update", "PATCH", "/api/documents/:id", [["Save changes", 30]]),
      save("comment.create", "POST", "/api/comments", [["Comment", 4]]),
    ]);
    expect(core?.action.id).toBe("document.update");
  });
});
