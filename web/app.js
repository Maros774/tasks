import {
  CI_WORD,
  COLORS,
  GROUPS,
  VERDICT_COLOR,
  VERDICT_WORD,
  YOUR_MOVE,
  act,
  edgeOf,
  labelTone,
  prTone,
  short,
  taskTone,
  today,
} from "/model.mjs";

const app = document.getElementById("app");
const ISSUES_SHOWN = 10;

/** Tabler outline icons; constant markup, never built from data. */
const ICONS = {
  bolt: '<path d="M13 3l0 7l6 0l-8 11l0 -7l-6 0l8 -11"/>',
  check: '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/><path d="M9 12l2 2l4 -4"/>',
  circle: '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/>',
  x: '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/><path d="M10 10l4 4m0 -4l-4 4"/>',
  run: '<path d="M12 3a9 9 0 1 0 9 9"/>',
  pr: '<path d="M6 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M6 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M18 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M6 8l0 8"/><path d="M11 6h5a2 2 0 0 1 2 2v8"/><path d="M14 9l-3 -3l3 -3"/>',
  issue: '<path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/><path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/>',
};
const CI_ICON = { ok: ["check", COLORS.ok], fail: ["x", COLORS.bad], run: ["run", COLORS.run], none: ["circle", COLORS.dim] };

/** An element with text children only: data never reaches innerHTML. */
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false || value === null) continue;
    if (key === "class") node.className = value;
    else if (key === "style") Object.assign(node.style, value);
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

function icon(name, color, size = 18, label) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", size);
  svg.setAttribute("height", size);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", color);
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", "icon");
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = ICONS[name];
  return svg;
}

const link = (url, ...children) => (url ? h("a", { href: url, target: "_blank", rel: "noreferrer" }, ...children) : h("span", {}, ...children));
const pad = (n) => String(n).padStart(2, "0");
const clock = (at) => {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// What the reader chose stays across reloads.
const view = JSON.parse(localStorage.getItem("tasks.view") ?? '{"filter":"me","open":[]}');
const saveView = () => localStorage.setItem("tasks.view", JSON.stringify(view));

let state = null;

function person(login) {
  const known = state.people?.[login];
  if (known) return { name: known.name ?? login, initials: known.initials ?? login.slice(0, 2).toUpperCase() };
  if (login === state.github.me) return { name: "ty", initials: login.slice(0, 2).toUpperCase() };
  return { name: login, initials: login.slice(0, 2).toUpperCase() };
}

/** A repository's chip, in the colour the config gives it. */
function chip(label) {
  const color = state.repoColors?.[label];
  return h("span", { class: "chip", style: color ? { color, borderColor: edgeOf(color) } : {} }, label);
}

/** The day's TODO list: a tap ticks an item; undone items from earlier days say since when. */
function todoRow(todo) {
  const tick = async () => {
    const response = await fetch("/api/action", {
      method: "POST",
      headers: { "x-tasks": "1", "content-type": "application/json" },
      body: JSON.stringify({ action: "todo-done", id: todo.id, done: !todo.done }),
    }).catch(() => undefined);
    if (!response?.ok) showProblem("Nepodarilo sa uložiť, skús znova.");
  };
  const [, month, day] = String(todo.day ?? "").split("-").map(Number);
  return h(
    "li",
    { class: `todo${todo.done ? " done" : ""}` },
    h(
      "button",
      { class: "tick", onclick: tick, "aria-label": `${todo.done ? "Znova otvoriť" : "Hotové"}: ${todo.text}` },
      icon(todo.done ? "check" : "circle", todo.done ? COLORS.ok : COLORS.accent, 18),
    ),
    h("span", { class: "text" }, todo.text),
    todo.day !== state.today && h("span", { class: "since" }, `od ${day}. ${month}.`),
    todo.repo && chip(todo.repo),
  );
}

function taskCard(task) {
  const steps = task.steps ?? [];
  const done = steps.filter((s) => s.done).length;
  const tone = taskTone(task);
  return h(
    "article",
    { class: `card${task.mine ? " mine" : ""}` },
    h("div", { class: "card-title" }, task.repo && chip(task.repo), link(task.url, h("span", { class: "title", title: task.title }, task.title))),
    steps.length > 0 &&
      h("div", { class: "bar", role: "img", "aria-label": `${done} z ${steps.length} krokov hotových` }, h("span", { style: { width: `${(done / steps.length) * 100}%` } })),
    steps.length > 0 &&
      h(
        "ul",
        { class: "steps" },
        steps.map((s) => h("li", { class: s.done ? "done" : "" }, icon(s.done ? "check" : "circle", s.done ? COLORS.ok : COLORS.dim, 18, s.done ? "hotovo" : "zostáva"), s.text)),
      ),
    task.next &&
      h("div", { class: "next", style: tone ? { color: tone } : {} }, task.mine ? `→ ty → ${act(task.next)}` : `→ ${task.next}`),
  );
}

function faces(pr) {
  if (pr.reviewers.length === 0) return null;
  return h(
    "span",
    { class: "faces", role: "img", "aria-label": pr.reviewers.map((r) => `${person(r.login).name} ${VERDICT_WORD[r.verdict]}`).join(", ") },
    pr.reviewers.map((r) => h("span", { class: "face", style: { borderColor: VERDICT_COLOR[r.verdict] } }, person(r.login).initials)),
  );
}

function prRow(pr) {
  const tone = prTone(pr.next);
  const move = pr.mine ? (YOUR_MOVE[pr.next] ?? act(pr.next)) : pr.next;
  const [ciName, ciColor] = CI_ICON[pr.ci];
  return h(
    "li",
    { class: "row" },
    icon("pr", COLORS.dim, 20),
    h(
      "div",
      { class: "body" },
      link(pr.url, h("span", { class: "title" }, h("span", { class: "num" }, `#${pr.number}`), " ", short(pr.title))),
      h("div", { class: "meta" }, chip(pr.repo), h("span", {}, `${person(pr.author).name} ·`), h("span", { class: `move${pr.mine ? " strong" : ""}`, style: tone ? { color: tone } : {} }, move)),
    ),
    h("span", { class: "marks" }, icon(ciName, ciColor, 20, CI_WORD[pr.ci]), faces(pr)),
    h(
      "div",
      { class: "tip", role: "tooltip" },
      h("p", {}, `#${pr.number} ${pr.title}`),
      h("p", {}, `${pr.repo} · autor: ${person(pr.author).name}${pr.isDraft ? " · draft" : ""}`),
      h("p", {}, CI_WORD[pr.ci]),
      pr.reviewers.length === 0 ? h("p", {}, "zatiaľ bez recenzentov") : pr.reviewers.map((r) => h("p", { style: { color: VERDICT_COLOR[r.verdict] } }, `${person(r.login).name} ${VERDICT_WORD[r.verdict]}`)),
    ),
  );
}

function issueRow(issue) {
  return h(
    "li",
    { class: "row" },
    icon("issue", COLORS.ok, 20, "otvorené issue"),
    h(
      "div",
      { class: "body" },
      link(issue.url, h("span", { class: "title" }, h("span", { class: "num" }, `#${issue.number}`), " ", issue.title)),
      h(
        "div",
        { class: "meta" },
        chip(issue.repo),
        issue.labels.length === 0
          ? h("span", {}, "bez labelu")
          : h("span", { class: "move" }, issue.labels.map((l, i) => h("span", { style: labelTone(l) ? { color: labelTone(l) } : {} }, `${i ? " · " : ""}${l}`))),
      ),
    ),
    h("span", { class: "marks" }, issue.mine ? h("strong", { style: { color: COLORS.accent } }, "tvoje") : issue.assignees.map((a) => person(a).initials).join(" ")),
    h(
      "div",
      { class: "tip", role: "tooltip" },
      h("p", {}, `#${issue.number} ${issue.title}`),
      h("p", {}, `${issue.repo}${issue.milestone ? ` · ${issue.milestone}` : ""}`),
      h("p", {}, issue.assignees.length ? `rieši: ${issue.assignees.map((a) => person(a).name).join(", ")}` : "nikto nepridelený"),
      issue.labels.length > 0 && h("p", {}, `labely: ${issue.labels.join(", ")}`),
      issue.updatedAt > 0 && h("p", {}, `naposledy zmenené ${new Date(issue.updatedAt).toLocaleDateString("sk-SK")}`),
    ),
  );
}

function heading(label, count) {
  return h("h2", { class: "heading" }, h("span", {}, label), h("span", {}, pad(count)));
}

function folded(group) {
  const items = state.board.filter((t) => t.group === group.id);
  if (items.length === 0) return null;
  const details = h(
    "details",
    { class: "group", open: view.open.includes(group.id) },
    h("summary", {}, h("span", {}, h("span", { class: "chev" }, "›"), group.label), h("span", { class: "count" }, pad(items.length))),
    items.map(taskCard),
  );
  details.addEventListener("toggle", () => {
    view.open = details.open ? [...new Set([...view.open, group.id])] : view.open.filter((id) => id !== group.id);
    saveView();
  });
  return details;
}

function render() {
  const { board, github } = state;
  const todos = state.todos ?? [];
  const todosDone = todos.filter((t) => t.done).length;
  const onlyMine = view.filter === "me";
  const mineCount = board.filter((t) => t.mine).length + github.prs.filter((p) => p.mine).length;
  const allCount = board.length + github.prs.length;
  const now = board.filter((t) => t.group === "now");
  const prs = github.prs.filter((p) => !onlyMine || p.involved);
  const issues = onlyMine ? github.issues.filter((i) => i.mine) : github.issues.slice(0, ISSUES_SHOWN);
  const segment = (filter, label, count) =>
    h(
      "button",
      {
        "aria-pressed": String(view.filter === filter),
        onclick: () => {
          view.filter = filter;
          saveView();
          render();
        },
      },
      label,
      h("span", { class: "count" }, count),
    );
  const sync = async () => {
    await fetch("/api/sync", { method: "POST", headers: { "x-tasks": "1" } }).catch(() => undefined);
  };

  app.replaceChildren(
    ...[
    h(
      "header",
      { class: "head" },
      h("h1", { class: "brand", style: { margin: 0 } }, icon("bolt", COLORS.accent, 22), "Tasks"),
      h(
        "button",
        { class: "sync", onclick: sync, title: "Obnoviť PR a issues z GitHubu" },
        `⟳ sync ${state.syncing ? "…" : github.error ? "chyba" : github.syncedAt ? clock(github.syncedAt) : "…"}`,
      ),
    ),
    github.error && h("p", { class: "error" }, `GitHub: ${github.error}`),
    state.todosError && h("p", { class: "error" }, state.todosError),
    h("div", { class: "segmented", role: "group", "aria-label": "Filter" }, segment("me", "Na mne", mineCount), segment("all", "Všetko", allCount)),

    h("h2", { class: "heading accent" }, h("span", {}, "Dnes"), h("span", {}, `${todosDone}/${todos.length}`)),
    todos.length > 0 &&
      h("div", { class: "bar", role: "img", "aria-label": `${todosDone} z ${todos.length} hotových` }, h("span", { style: { width: `${(todosDone / todos.length) * 100}%` } })),
    todos.length === 0 ? h("p", { class: "hint" }, "Na dnes nič.") : h("ul", { class: "todos" }, todos.map(todoRow)),

    heading("Teraz", now.length),
    now.length === 0 ? h("p", { class: "hint" }, board.length === 0 ? "Zatiaľ žiadne tasky. Agent ich sem pridá cez nástroj tasks." : "Teraz nič.") : now.map(taskCard),

    heading("Pull requesty", prs.length),
    github.syncedAt > 0 && !github.me && h("p", { class: "hint" }, "Pridaj repozitáre do ~/.tasks/config.json (\"repos\": [\"owner/name\"])."),
    prs.length === 0 ? h("p", { class: "hint" }, onlyMine ? "Žiadne PR sa ťa netýkajú." : "Žiadne otvorené PR.") : h("ul", { class: "rows" }, prs.map(prRow)),

    heading("Issues", onlyMine ? issues.length : github.issues.length),
    issues.length === 0
      ? h("p", { class: "hint" }, onlyMine ? "Žiadne issues ti nie sú pridelené." : "Žiadne otvorené issues.")
      : h("ul", { class: "rows" }, issues.map(issueRow)),
    !onlyMine && github.issues.length > ISSUES_SHOWN && h("p", { class: "more" }, `+${github.issues.length - ISSUES_SHOWN} ďalších na GitHube`),

    GROUPS.filter((g) => g.id !== "now").map(folded),
    ]
      .flat(Infinity)
      .filter((node) => node instanceof Node),
  );
}

function showProblem(text) {
  const problem = h("p", { class: "error" }, text);
  if (state) app.querySelector(".error.load")?.remove();
  problem.classList.add("load");
  if (state) app.prepend(problem);
  else app.replaceChildren(problem);
}

async function load() {
  try {
    const response = await fetch("/api/state", { cache: "no-store" });
    if (!response.ok) throw new Error(await response.text());
    state = await response.json();
    state.today = today();
    render();
  } catch (error) {
    showProblem(error instanceof TypeError ? "Panel je offline: spusti `tasks serve`." : `Tasks: ${error.message}`);
  }
}

const events = new EventSource("/api/events");
events.onmessage = () => void load();
// After a reconnect (the panel restarted) the board may have changed meanwhile.
events.onopen = () => void load();
