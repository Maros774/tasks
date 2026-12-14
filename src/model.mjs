// Pure board and GitHub logic, shared by the server and the browser (served as /model.mjs).
// No Node or DOM imports here.

/** Where a task sits on the board. */
export const GROUPS = [
  { id: "now", label: "Teraz" },
  { id: "next", label: "Ďalej" },
  { id: "waiting", label: "Čaká na iných" },
  { id: "backlog", label: "Backlog" },
  { id: "chores", label: "Drobnosti" },
];
const GROUP_IDS = new Set(GROUPS.map((group) => group.id));

/** MR Liquid's marks: lime for the owner's move, then the status colours. */
export const COLORS = {
  accent: "#c6ff00",
  ok: "#3ddc84",
  bad: "#ff7373",
  run: "#f5b301",
  agent: "#a78bfa",
  dim: "#8f8f8f",
};

/** The owner's move without the "ty →" a task may start with. */
export const act = (next) =>
  (typeof next === "string" ? next.replace(/^ty\s*[→:]\s*/u, "") : "") || undefined;

/** "feat(9.5.1): x" reads "9.5.1: x": the task id stays, the commit type goes. */
export const short = (title) =>
  title.replace(/^[a-z]+!?(?:\(([^)]+)\))?!?:\s*/u, (_, scope) => (scope ? `${scope}: ` : ""));

/** The owner's move on a PR, as its meta line says it. */
export const YOUR_MOVE = {
  "ty: review": "čaká na tvoje review",
  "ty: CI padá": "CI padá, oprav",
  "ty: opravy": "oprav podľa review",
  "ty: merge": "môžeš mergnúť",
  "ty: draft": "tvoj draft",
};

/**
 * The colour of a "who moves next" line: lime when the owner acts, red when something of
 * theirs is broken or sent back, green when it can go in, amber while it waits on someone.
 */
const NEXT_TONE = {
  "ty: review": COLORS.accent,
  "ty: opravy": COLORS.bad,
  "ty: CI padá": COLORS.bad,
  "ty: merge": COLORS.ok,
  "čaká na review": COLORS.run,
  "čaká na autora": COLORS.run,
  "čaká na merge": COLORS.ok,
};
export const prTone = (next) => NEXT_TONE[next];

/** A task's next line: lime for the owner, violet while an agent works on it, amber while waiting. */
export const taskTone = (task) =>
  task.mine
    ? COLORS.accent
    : /^(agent|codex|claude)\b/iu.test(task.next ?? "")
      ? COLORS.agent
      : task.group === "waiting"
        ? COLORS.run
        : undefined;

/** A label's colour: red for bugs, amber while it needs a decision, green when ready. */
export const labelTone = (label) =>
  /bug/iu.test(label) ? COLORS.bad : /^needs-/iu.test(label) ? COLORS.run : /^ready/iu.test(label) ? COLORS.ok : undefined;

export const CI_WORD = { ok: "CI prešlo", fail: "CI padá", run: "CI beží", none: "bez CI" };
export const VERDICT_WORD = {
  approved: "✓ schválil",
  changes: "✕ chce zmeny",
  requested: "… čaká na review",
  commented: "· komentoval",
};
export const VERDICT_COLOR = {
  approved: COLORS.ok,
  changes: COLORS.bad,
  requested: COLORS.run,
  commented: COLORS.dim,
};

/** What the head commit's checks say, failing first. */
export function ciOf(rollup) {
  if (!Array.isArray(rollup) || rollup.length === 0) return "none";
  const word = (item) => String(item.conclusion ?? item.state ?? "").toUpperCase();
  const failed = ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"];
  if (rollup.some((item) => failed.includes(word(item)))) return "fail";
  const running = rollup.some((item) => {
    const status = String(item.status ?? "").toUpperCase();
    const state = String(item.state ?? "").toUpperCase();
    return (status !== "" && status !== "COMPLETED") || state === "PENDING" || state === "EXPECTED";
  });
  return running ? "run" : "ok";
}

/** "acme/platform-monorepo" -> "platform-monorepo", or the alias the config gives it. */
export const repoLabel = (repo, aliases = {}) => aliases[repo] ?? repo.split("/")[1] ?? repo;

/** One pull request as the panel shows it: who said what, and who moves next. */
export function toPrRow(repo, pr, me, aliases = {}) {
  const verdicts = new Map();
  for (const review of pr.latestReviews ?? []) {
    const login = review.author?.login;
    if (!login) continue;
    if (review.state === "APPROVED") verdicts.set(login, "approved");
    else if (review.state === "CHANGES_REQUESTED") verdicts.set(login, "changes");
    else if (!verdicts.has(login)) verdicts.set(login, "commented");
  }
  for (const request of pr.reviewRequests ?? []) {
    const login = request.login ?? request.name;
    if (login) verdicts.set(login, "requested");
  }
  const author = pr.author?.login ?? "?";
  const ci = ciOf(pr.statusCheckRollup);
  const mine = verdicts.get(me);
  let next;
  if (pr.isDraft) next = author === me ? "ty: draft" : "draft";
  else if (mine === "requested") next = "ty: review";
  else if (author === me) {
    if (ci === "fail") next = "ty: CI padá";
    else if (pr.reviewDecision === "CHANGES_REQUESTED") next = "ty: opravy";
    else if (pr.reviewDecision === "APPROVED") next = "ty: merge";
    else next = "čaká na review";
  } else if (mine === "changes") next = "čaká na autora";
  else if (mine === "approved") next = "čaká na merge";
  else next = "bez teba";
  return {
    repo: repoLabel(repo, aliases),
    number: pr.number,
    title: pr.title,
    url: pr.url,
    author,
    isDraft: Boolean(pr.isDraft),
    ci,
    reviewers: [...verdicts].map(([login, verdict]) => ({ login, verdict })),
    next,
    mine: next.startsWith("ty"),
    involved: author === me || verdicts.has(me),
  };
}

/** One open issue as the panel shows it. */
export function toIssueRow(repo, issue, me, aliases = {}) {
  const assignees = (issue.assignees ?? []).map((a) => a.login);
  return {
    repo: repoLabel(repo, aliases),
    number: issue.number,
    title: issue.title,
    url: issue.url,
    updatedAt: Date.parse(issue.updatedAt) || 0,
    labels: (issue.labels ?? []).map((l) => l.name),
    assignees,
    milestone: issue.milestone?.title ?? null,
    mine: assignees.includes(me),
  };
}

/** Whether a value is a task the board can keep; the reason when it is not. */
export function taskProblem(task) {
  if (!task || typeof task !== "object") return "a task must be an object";
  if (typeof task.id !== "string" || task.id.trim() === "") return "a task needs an id";
  if (typeof task.title !== "string" || task.title.trim() === "") return "a task needs a title";
  if (!GROUP_IDS.has(task.group)) return `group must be one of ${[...GROUP_IDS].join(", ")}`;
  if (task.steps !== undefined) {
    if (!Array.isArray(task.steps)) return "steps must be a list";
    if (task.steps.some((s) => !s || typeof s.text !== "string" || typeof s.done !== "boolean")) {
      return "each step needs text and done";
    }
  }
  if (task.url !== undefined && !/^https?:\/\//u.test(String(task.url))) return "url must be http(s)";
  return undefined;
}

/** Keeps only the fields the board knows, so nothing else is stored or shown. */
function cleanTask(task) {
  const clean = { id: task.id.trim(), title: task.title.trim(), group: task.group };
  for (const key of ["repo", "next", "url"]) {
    if (typeof task[key] === "string" && task[key].trim() !== "") clean[key] = task[key].trim();
  }
  if (task.mine === true) clean.mine = true;
  if (Array.isArray(task.steps)) clean.steps = task.steps.map((s) => ({ text: s.text, done: s.done }));
  return clean;
}

/**
 * One board change, as the tool asks for it. Returns the new board and a short answer,
 * or an error; the board passed in is never changed.
 */
export function applyAction(board, input) {
  switch (input.action) {
    case "list":
      return { board, text: `${board.length} tasks` };
    case "upsert": {
      const problem = taskProblem(input.task);
      if (problem) return { error: problem };
      const task = cleanTask(input.task);
      const next = board.some((t) => t.id === task.id)
        ? board.map((t) => (t.id === task.id ? task : t))
        : [...board, task];
      return { board: next, text: `Saved "${task.title}".` };
    }
    case "add": {
      // Like upsert, but never replaces: a task already there (maybe changed since) is kept.
      const problem = taskProblem(input.task);
      if (problem) return { error: problem };
      const task = cleanTask(input.task);
      if (board.some((t) => t.id === task.id)) return { board, text: `"${task.id}" is already on the board; kept it.` };
      return { board: [...board, task], text: `Added "${task.title}".` };
    }
    case "step": {
      const target = board.find((t) => t.id === input.id);
      if (!target) return { error: `no task ${input.id}` };
      if (!Number.isInteger(input.step) || !target.steps?.[input.step]) return { error: `task ${input.id} has no step ${input.step}` };
      const done = input.done ?? true;
      const next = board.map((t) =>
        t.id === input.id ? { ...t, steps: t.steps.map((s, i) => (i === input.step ? { ...s, done } : s)) } : t,
      );
      return { board: next, text: "Step updated." };
    }
    case "remove": {
      if (!board.some((t) => t.id === input.id)) return { error: `no task ${input.id}` };
      return { board: board.filter((t) => t.id !== input.id), text: "Removed." };
    }
    case "replace": {
      if (!Array.isArray(input.tasks)) return { error: "replace needs tasks" };
      const problems = input.tasks.map(taskProblem).filter(Boolean);
      if (problems.length > 0) return { error: problems[0] };
      const ids = new Set();
      for (const task of input.tasks) {
        if (ids.has(task.id)) return { error: `duplicate id ${task.id}` };
        ids.add(task.id);
      }
      return { board: input.tasks.map(cleanTask), text: `Board has ${input.tasks.length} tasks.` };
    }
    default:
      return { error: `unknown action ${input.action}` };
  }
}

/** Today in the machine's (or the given) time zone, YYYY-MM-DD. */
export const today = (at = new Date(), timeZone = undefined) =>
  new Intl.DateTimeFormat("en-CA", { timeZone }).format(at);

/**
 * The list a new day starts with: today's items, whatever an earlier day left undone, and
 * what was finished today (a carried-over item ticked today stays until the day ends);
 * what an earlier day finished goes.
 */
export const rollTodos = (list, day) => list.filter((todo) => todo.day === day || !todo.done || todo.doneOn === day);

const DAY = /^\d{4}-\d{2}-\d{2}$/u;

/** A todo as it is kept: only known fields, the text trimmed. */
function cleanTodo(todo, id, day) {
  const clean = { id, text: todo.text.trim(), done: todo.done === true, day: DAY.test(todo.day ?? "") ? todo.day : day };
  if (clean.done) clean.doneOn = day;
  if (typeof todo.repo === "string" && todo.repo.trim() !== "") clean.repo = todo.repo.trim();
  return clean;
}

/** How long a finished item is kept (hidden) after its day, so a repeated import finds it. */
const KEEP_DAYS = 30;

/** The day `days` before `day`, both YYYY-MM-DD. */
const daysBefore = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

/**
 * One change of the day's TODO list ("Dnes"). `list` is the stored list, finished items of
 * earlier days included (hidden from view, kept KEEP_DAYS so an import with ids is safe to
 * repeat); `day` is today and `now` a timestamp for new ids. Returns the new stored list
 * (`todos`), what to show (`shown`, rolled to today) and a short answer, or an error; the
 * list passed in is never changed, and an unchanged list is returned as the same array.
 */
export function applyTodoAction(list, input, day, now, imported = []) {
  const current = rollTodos(list, day);
  const visible = new Set(current.map((t) => t.id));
  const cutoff = daysBefore(day, KEEP_DAYS);
  // Stored: what shows today, plus finished items still within the keeping time.
  const keep = (todos) => todos.filter((t) => visible.has(t.id) || (t.doneOn ?? t.day) >= cutoff);
  const answer = (todos, text) => ({ todos, shown: rollTodos(todos, day), text });
  const newId = (i = 0) => `t${now.toString(36)}${list.length + i}`;
  const isText = (text) => typeof text === "string" && text.trim() !== "";
  switch (input.action) {
    case "todo-list":
      return { todos: list, shown: current, text: `${current.filter((t) => t.done).length}/${current.length} done.` };
    case "todo-add": {
      if (!isText(input.text)) return { error: "todo-add needs text" };
      // An id given (an import) makes the add safe to repeat, however late: an id ever
      // imported is remembered (`imported`), so an item finished and long gone never returns.
      if (input.id !== undefined && (typeof input.id !== "string" || input.id.trim() === "")) return { error: "id must be text" };
      if (input.id !== undefined && (imported.includes(input.id) || list.some((t) => t.id === input.id))) {
        return { todos: list, shown: current, text: `"${input.id}" was imported before; kept it.` };
      }
      const todo = cleanTodo(input, input.id ?? newId(), day);
      const result = answer([...keep(list), todo], `Added "${todo.text}".`);
      return input.id === undefined ? result : { ...result, imported: [...imported, input.id] };
    }
    case "todo-done": {
      if (!visible.has(input.id)) return { error: `no todo ${input.id}` };
      const done = input.done ?? true;
      const tick = (t) => {
        const { doneOn, ...rest } = t;
        return done ? { ...rest, done, doneOn: day } : { ...rest, done };
      };
      return answer(keep(list).map((t) => (t.id === input.id ? tick(t) : t)), "Updated.");
    }
    case "todo-remove": {
      if (!visible.has(input.id)) return { error: `no todo ${input.id}` };
      return answer(keep(list).filter((t) => t.id !== input.id), "Removed.");
    }
    case "todo-replace": {
      if (!Array.isArray(input.todos) || input.todos.some((t) => !t || !isText(t.text))) {
        return { error: "todo-replace needs todos, each with text" };
      }
      // Today's whole list: what shows is replaced; hidden finished items stay hidden.
      const hidden = keep(list).filter((t) => !visible.has(t.id));
      const todos = input.todos.map((t, i) => cleanTodo({ ...t, day: undefined }, newId(i), day));
      return answer([...hidden, ...todos], `Today has ${todos.length} items.`);
    }
    default:
      return { error: `unknown action ${input.action}` };
  }
}

/** A repository chip's edge: its colour mixed far toward black, for borders. */
export function edgeOf(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  const part = (shift) => Math.round(((n >> shift) & 255) * 0.3).toString(16).padStart(2, "0");
  return `#${part(16)}${part(8)}${part(0)}`;
}
