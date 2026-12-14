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
