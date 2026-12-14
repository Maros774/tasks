import assert from "node:assert/strict";
import { test } from "node:test";

import { act, applyAction, ciOf, labelTone, prTone, short, taskTone, toIssueRow, toPrRow } from "../src/model.mjs";

const pr = {
  number: 430,
  title: "feat(100): erasure",
  url: "https://github.com/o/r/pull/430",
  isDraft: false,
  author: { login: "me" },
  reviewDecision: "CHANGES_REQUESTED",
  latestReviews: [
    { author: { login: "alice" }, state: "CHANGES_REQUESTED" },
    { author: { login: "bob" }, state: "APPROVED" },
  ],
  reviewRequests: [],
  statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }],
};

test("CI reads failing first, then running", () => {
  assert.equal(ciOf([]), "none");
  assert.equal(ciOf([{ status: "COMPLETED", conclusion: "SUCCESS" }]), "ok");
  assert.equal(ciOf([{ status: "IN_PROGRESS" }]), "run");
  assert.equal(ciOf([{ state: "PENDING" }]), "run");
  assert.equal(ciOf([{ status: "IN_PROGRESS" }, { status: "COMPLETED", conclusion: "FAILURE" }]), "fail");
});

test("a pull request says who moves next", () => {
  const mine = toPrRow("o/r", pr, "me", { "o/r": "repo" });
  assert.equal(mine.repo, "repo");
  assert.equal(mine.next, "ty: opravy");
  assert.equal(mine.mine, true);
  assert.equal(mine.involved, true);
  const asked = toPrRow("o/r", { ...pr, author: { login: "alice" }, reviewRequests: [{ login: "me" }] }, "me");
  assert.equal(asked.next, "ty: review");
  const theirs = toPrRow("o/r", { ...pr, author: { login: "alice" }, latestReviews: [{ author: { login: "me" }, state: "CHANGES_REQUESTED" }] }, "me");
  assert.equal(theirs.next, "čaká na autora");
  assert.equal(theirs.mine, false);
  const other = toPrRow("o/r", { ...pr, author: { login: "alice" }, latestReviews: [] }, "me");
  assert.equal(other.involved, false);
});

test("an issue is the owner's when assigned to them", () => {
  const row = toIssueRow("o/r", { number: 1, title: "t", url: "u", updatedAt: "2026-12-01T00:00:00Z", labels: [{ name: "bug" }], assignees: [{ login: "me" }], milestone: null }, "me");
  assert.equal(row.mine, true);
  assert.deepEqual(row.labels, ["bug"]);
});

test("texts and colours of states", () => {
  assert.equal(act("ty → áno na commit"), "áno na commit");
  assert.equal(act(undefined), undefined);
  assert.equal(short("feat(9.5.1): reading bar"), "9.5.1: reading bar");
  assert.equal(short("Bump deps"), "Bump deps");
  assert.equal(prTone("ty: review"), "#c6ff00");
  assert.equal(prTone("bez teba"), undefined);
  assert.equal(taskTone({ group: "now", next: "agent: tests" }), "#a78bfa");
  assert.equal(taskTone({ group: "waiting", next: "Bob" }), "#f5b301");
  assert.equal(labelTone("needs-triage"), "#f5b301");
});

test("the board takes only valid tasks and keeps only known fields", () => {
  const added = applyAction([], { action: "upsert", task: { id: "a", title: "A", group: "now", secret: "x", steps: [{ text: "s", done: false }] } });
  assert.deepEqual(added.board, [{ id: "a", title: "A", group: "now", steps: [{ text: "s", done: false }] }]);
  assert.match(applyAction([], { action: "upsert", task: { id: "a", title: "A", group: "later" } }).error, /group/);
  assert.match(applyAction([], { action: "upsert", task: { id: "a", title: "A", group: "now", url: "javascript:alert(1)" } }).error, /url/);
  const stepped = applyAction(added.board, { action: "step", id: "a", step: 0 });
  assert.equal(stepped.board[0].steps[0].done, true);
  assert.match(applyAction(added.board, { action: "step", id: "a", step: 3 }).error, /no step/);
  assert.match(applyAction(added.board, { action: "replace", tasks: [{ id: "x", title: "X", group: "now" }, { id: "x", title: "Y", group: "now" }] }).error, /duplicate/);
  assert.deepEqual(applyAction(added.board, { action: "remove", id: "a" }).board, []);
});

test("the day's list: undone items carry over, finished ones from earlier days go", async () => {
  const { applyTodoAction, rollTodos, edgeOf } = await import("../src/model.mjs");
  const list = [
    { id: "a", text: "old done", done: true, day: "2026-12-13" },
    { id: "b", text: "old open", done: false, day: "2026-12-13" },
    { id: "c", text: "today done", done: true, day: "2026-12-14" },
  ];
  assert.deepEqual(rollTodos(list, "2026-12-14").map((t) => t.id), ["b", "c"]);
  const added = applyTodoAction(list, { action: "todo-add", text: " new ", repo: "shop" }, "2026-12-14", 1000);
  assert.deepEqual(added.shown.map((t) => t.text), ["old open", "today done", "new"]);
  // The finished item of yesterday stays stored, hidden, so a repeated import finds it.
  assert.deepEqual(added.todos.map((t) => t.text), ["old done", "old open", "today done", "new"]);
  assert.equal(added.todos.at(-1).day, "2026-12-14");
  assert.equal(added.todos.at(-1).repo, "shop");
  assert.equal(applyTodoAction(list, { action: "todo-done", id: "b" }, "2026-12-14", 1).todos[0].done, true);
  assert.match(applyTodoAction(list, { action: "todo-done", id: "a" }, "2026-12-14", 1).error, /no todo a/);
  assert.match(applyTodoAction(list, { action: "todo-add", text: " " }, "2026-12-14", 1).error, /needs text/);
  const replaced = applyTodoAction(list, { action: "todo-replace", todos: [{ text: "x", day: "1999-01-01" }] }, "2026-12-14", 1);
  assert.deepEqual(replaced.shown.map((t) => [t.text, t.day, t.done]), [["x", "2026-12-14", false]]);
  assert.equal(edgeOf("#2dd4bf"), "#0e4039");
});

test("an item carried over and ticked today stays until the day ends", async () => {
  const { applyTodoAction, rollTodos } = await import("../src/model.mjs");
  const list = [{ id: "b", text: "old open", done: false, day: "2026-12-13" }];
  const ticked = applyTodoAction(list, { action: "todo-done", id: "b" }, "2026-12-14", 1).todos;
  assert.deepEqual(ticked.map((t) => [t.id, t.done, t.doneOn]), [["b", true, "2026-12-14"]]);
  assert.equal(rollTodos(ticked, "2026-12-14").length, 1);
  assert.equal(rollTodos(ticked, "2026-12-15").length, 0);
  const reopened = applyTodoAction(ticked, { action: "todo-done", id: "b", done: false }, "2026-12-14", 1).todos;
  assert.equal(reopened[0].doneOn, undefined);
});

test('"add" never replaces a task that is already on the board', () => {
  const board = [{ id: "a", title: "Newer", group: "now" }];
  const kept = applyAction(board, { action: "add", task: { id: "a", title: "Older", group: "backlog" } });
  assert.equal(kept.board, board);
  const added = applyAction(board, { action: "add", task: { id: "b", title: "B", group: "next" } });
  assert.deepEqual(added.board.map((t) => t.id), ["a", "b"]);
});

test("an import with ids can be repeated without duplicates", async () => {
  const { applyTodoAction } = await import("../src/model.mjs");
  const first = applyTodoAction([], { action: "todo-add", id: "old1", text: "From Tasky", day: "2026-12-13" }, "2026-12-14", 1).todos;
  const again = applyTodoAction(first, { action: "todo-add", id: "old1", text: "From Tasky", day: "2026-12-13" }, "2026-12-14", 2);
  assert.equal(again.todos, first);
  assert.deepEqual(first.map((t) => [t.id, t.day]), [["old1", "2026-12-13"]]);
});

test("a repeated import never reopens an item finished since", async () => {
  const { applyTodoAction, rollTodos } = await import("../src/model.mjs");
  const imported = applyTodoAction([], { action: "todo-add", id: "old1", text: "From Tasky", day: "2026-12-13" }, "2026-12-14", 1).todos;
  const ticked = applyTodoAction(imported, { action: "todo-done", id: "old1" }, "2026-12-14", 2).todos;
  // Next day it is hidden, but still stored, so the import finds it and adds nothing.
  assert.equal(rollTodos(ticked, "2026-12-15").length, 0);
  const again = applyTodoAction(ticked, { action: "todo-add", id: "old1", text: "From Tasky", day: "2026-12-13" }, "2026-12-15", 3);
  assert.equal(again.todos, ticked);
  // After the keeping time it is gone from storage at the next change, but its id is
  // remembered as imported, so even a much later import adds nothing.
  const later = applyTodoAction(ticked, { action: "todo-add", text: "New" }, "2027-02-01", 4).todos;
  assert.deepEqual(later.map((t) => t.text), ["New"]);
  const first = applyTodoAction([], { action: "todo-add", id: "old1", text: "From Tasky", day: "2026-12-13" }, "2026-12-14", 1);
  assert.deepEqual(first.imported, ["old1"]);
  const late = applyTodoAction(later, { action: "todo-add", id: "old1", text: "From Tasky", day: "2026-12-13" }, "2027-02-01", 5, first.imported);
  assert.equal(late.todos, later);
});
