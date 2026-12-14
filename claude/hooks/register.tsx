import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Agents, BoardFile, Ci, Github, Group, IssueRow, PrRow, PaneSettings, Task, Todo, Verdict, View } from '../types'

/**
 * The Claude pane of Tasks. The board, the day's list and the GitHub read live in
 * ~/.tasks, shared with the `tasks` MCP server (which this plugin starts) and its web
 * panel: Claude and Codex keep one board. This pane reads those files and sends changes
 * (a ticked todo, a sync) to the panel's local endpoint, which writes them under its lock.
 */
const PANE = 'tasks'
/** How often the files are read again: an agent's change shows within this. */
const READ_MS = 2_000

const board = atom({ plugin: 'tasks', key: 'board' } as const, { tasks: [], todos: [] } as BoardFile, {
  shape: 'board-1',
})
const github = atom(
  { plugin: 'tasks', key: 'github' } as const,
  { prs: [], issues: [], me: null, syncedAt: 0, error: null } as Github,
  { shape: 'github-1' },
)
const settings = atom(
  { plugin: 'tasks', key: 'settings' } as const,
  { home: '', port: 4777, repos: [], repoAliases: {}, repoColors: {}, people: {}, codexWorkspaces: [], problem: null, syncAskedAt: 0 } as PaneSettings,
  { shape: 'settings-1' },
)
/** What Claude's subagents and workflows are doing now. */
const agents = atom(
  { plugin: 'tasks', key: 'agents' } as const,
  { subagents: [], workflows: [], runs: {}, external: [] } as Agents,
  { shape: 'agents-2' },
)

/** Today in this machine's zone, YYYY-MM-DD. */
export const today = (at: Date = new Date()) => new Intl.DateTimeFormat('en-CA').format(at)

/**
 * The list a new day starts with: today's items, and whatever an earlier day left
 * undone; what an earlier day finished goes.
 */
export const rollTodos = (list: Todo[], day: string): Todo[] =>
  list.filter(todo => todo.day === day || !todo.done || todo.doneOn === day)

const view = atom(
  { plugin: 'tasks', key: 'view' } as const,
  { filter: 'me', open: [] } as View,
  { shape: 'view-3' },
)

const GROUPS: { id: Group; label: string }[] = [
  { id: 'now', label: 'Teraz' },
  { id: 'next', label: 'Ďalej' },
  { id: 'waiting', label: 'Čaká na iných' },
  { id: 'backlog', label: 'Backlog' },
  { id: 'chores', label: 'Drobnosti' },
]

// MR Liquid's own colours for the marks; the words follow the theme.
const C = {
  accent: '#c6ff00',
  ok: '#3ddc84',
  bad: '#ff7373',
  run: '#f5b301',
  dim: '#8f8f8f',
  claude: '#a78bfa',
  prs: '#60a5fa',
  external: '#e5e5e5',
  issues: '#3ddc84',
}
/** A repository chip's edge: its colour mixed far toward black, for borders. */
export function edgeOf(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16)
  const part = (shift: number) => Math.round(((n >> shift) & 255) * 0.3).toString(16).padStart(2, '0')
  return `#${part(16)}${part(8)}${part(0)}`
}
/** The hover card's fill, a step lighter than the pane. */
const TIP_FILL = '#1c1c1c'

/** Short names the pane shows for the people it meets: the config's, the owner as "ty". */
export const personOf = (config: PaneSettings, me: string | null) => (login: string) =>
  config.people[login] ?? (login === me ? { name: 'ty', initials: login.slice(0, 2).toUpperCase() } : { name: login, initials: login.slice(0, 2).toUpperCase() })

/** Tabler outline icons as one stroke colour each. */
const ICON: Record<string, string> = {
  check: '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/><path d="M9 12l2 2l4 -4"/>',
  circle: '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/>',
  x: '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/><path d="M10 10l4 4m0 -4l-4 4"/>',
  run: '<path d="M12 3a9 9 0 1 0 9 9"/>',
  pr: '<path d="M6 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M6 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M18 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M6 8l0 8"/><path d="M11 6h5a2 2 0 0 1 2 2v8"/><path d="M14 9l-3 -3l3 -3"/>',
  right: '<path d="M9 6l6 6l-6 6"/>',
  down: '<path d="M6 9l6 6l6 -6"/>',
  bolt: '<path d="M13 3l0 7l6 0l-8 11l0 -7l-6 0l8 -11"/>',
  issue: '<path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/><path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/>',
  arrow: '<path d="M5 12l14 0"/><path d="M13 18l6 -6"/><path d="M13 6l6 6"/>',
  refresh: '<path d="M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4"/><path d="M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4"/>',
}
const GLYPH: Record<string, string> = {
  check: '✓', circle: '○', x: '✕', run: '◐', pr: '⇄', right: '›', down: '⌄',
  bolt: '⚡', issue: '◉', arrow: '→', refresh: '⟳',
}
const svg = (name: string, color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`

/** The JSON in a file, or the fallback when it is missing or unreadable. */
/** A file's JSON: the fallback when it is missing; null when it is there but unreadable. */
async function readJson<T>($: EngineInterface, path: string, fallback: T): Promise<T | null> {
  let text: string
  try {
    text = await $.fs.read(path)
  } catch {
    return fallback
  }
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Where Tasks keeps its files: $TASKS_HOME, else ~/.tasks, as the server decides it. */
async function findHome($: EngineInterface) {
  const { exitCode, stdout } = await $.process.run(['sh', '-c', 'printf %s "${TASKS_HOME:-$HOME/.tasks}"'], { timeoutMs: 5_000 })
  return exitCode === 0 ? stdout : ''
}

/** Reads the board, the GitHub read and the settings again; draws only what changed. */
export async function load($: EngineInterface) {
  let { home } = await read($, settings)
  if (!home) {
    home = await findHome($)
    if (!home) return
  }
  const raw = (await readJson<Record<string, unknown>>($, `${home}/config.json`, {})) ?? {}
  const tasksFile = await readJson<{ tasks?: unknown }>($, `${home}/board.json`, { tasks: [] })
  const todosFile = await readJson<{ todos?: unknown }>($, `${home}/todos.json`, { todos: [] })
  const read$ = (await readJson<Github>($, `${home}/github.json`, { prs: [], issues: [], me: null, syncedAt: 0, error: null })) ?? {
    prs: [], issues: [], me: null, syncedAt: 0, error: null,
  }
  const workspaces = Array.isArray(raw.codexWorkspaces)
    ? raw.codexWorkspaces.filter(
        (w): w is { repo: string; dir: string } => isPlainObject(w) && typeof w.repo === 'string' && typeof w.dir === 'string' && !w.dir.includes('..'),
      )
    : []
  const broken = [
    !Array.isArray(tasksFile?.tasks) && 'board.json',
    !Array.isArray(todosFile?.todos) && 'todos.json',
  ].filter(Boolean)
  const fresh = {
    home,
    port: Number.isInteger(raw.port) ? (raw.port as number) : 4777,
    repos: Array.isArray(raw.repos) ? raw.repos.filter((r): r is string => typeof r === 'string') : [],
    repoAliases: isPlainObject(raw.repoAliases) ? (raw.repoAliases as Record<string, string>) : {},
    repoColors: isPlainObject(raw.repoColors)
      ? Object.fromEntries(Object.entries(raw.repoColors).filter(([, c]) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c))) as Record<string, string>
      : {},
    people: isPlainObject(raw.people) ? (raw.people as PaneSettings['people']) : {},
    codexWorkspaces: workspaces,
    problem: broken.length > 0 ? `${broken.join(' a ')} sa nedá prečítať` : null,
  }
  const nextBoard: BoardFile = {
    tasks: Array.isArray(tasksFile?.tasks) ? (tasksFile.tasks as Task[]) : [],
    todos: Array.isArray(todosFile?.todos) ? (todosFile.todos as Todo[]) : [],
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  // Merged into the latest value: a sync pressed meanwhile keeps its time.
  await update($, settings, old => (same({ ...old, ...fresh }, old) ? old : { ...old, ...fresh }))
  await update($, board, old => (same(old, nextBoard) ? old : nextBoard))
  await update($, github, old => (same(old, read$) ? old : read$))
}

/**
 * Sends a change to the local panel, which writes it under the board's lock. Answers what
 * went wrong, in words, or null.
 */
export async function post($: EngineInterface, path: '/api/action' | '/api/sync', body?: unknown) {
  const { port } = await read($, settings)
  try {
    const answer = await $.http.fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'x-tasks': '1', 'content-type': 'application/json' },
      body: body === undefined ? '' : JSON.stringify(body),
      timeoutMs: 15_000,
    })
    if (answer.ok) return null
    if (answer.status === 404) return 'Na porte beží staršia verzia Tasks: zastav ju alebo aktualizuj na 0.2.0.'
    return `Tasks: ${answer.text.slice(0, 200) || answer.status}`
  } catch {
    return 'Tasks server nebeží: spusti Claude znova alebo `tasks serve`.'
  }
}

/** The owner's move without the "ty →" both the board and the PRs start with. */
export const act = (next: string | undefined) => next?.replace(/^ty\s*[→:]\s*/, '') || undefined

/** What the owner does on his PRs, most urgent first: someone else waits on a review. */
const VERB: Record<string, string> = {
  'ty: review': 'sprav review',
  'ty: CI padá': 'oprav CI',
  'ty: opravy': 'oprav podľa review',
  'ty: merge': 'mergni',
  'ty: draft': 'dokonči draft',
}
/** The owner's move on a PR, as the row's meta line says it. */
const YOUR_MOVE: Record<string, string> = {
  'ty: review': 'čaká na tvoje review',
  'ty: CI padá': 'CI padá, oprav',
  'ty: opravy': 'oprav podľa review',
  'ty: merge': 'môžeš mergnúť',
  'ty: draft': 'tvoj draft',
}
/**
 * The colour of a "who moves next" line, by state: lime when the owner acts,
 * red when something of his is broken or sent back, green when it can go in,
 * amber while it waits on someone else, violet while Claude works on it.
 */
const NEXT_TONE: Record<string, string> = {
  'ty: review': C.accent,
  'ty: opravy': C.bad,
  'ty: CI padá': C.bad,
  'ty: merge': C.ok,
  'čaká na review': C.run,
  'čaká na autora': C.run,
  'čaká na merge': C.ok,
}
export const prTone = (next: string): string | undefined => NEXT_TONE[next]
export const taskTone = (task: Task): string | undefined =>
  task.mine ? C.accent : /^claude/i.test(task.next ?? '') ? C.claude : task.group === 'waiting' ? C.run : undefined

/** A label's colour: red for bugs, amber while it needs a decision, green when ready. */
export const labelTone = (label: string): string | undefined =>
  /bug/i.test(label) ? C.bad : /^needs-/i.test(label) ? C.run : /^ready/i.test(label) ? C.ok : /enhancement|feature/i.test(label) ? C.prs : undefined
/** How many issues "Všetko" lists before it points to GitHub. */
const ISSUES_SHOWN = 10

const VERDICT_COLOR: Record<Verdict, string> = { approved: C.ok, changes: C.bad, requested: C.run, commented: C.dim }
export const verb = (pr: PrRow) => VERB[pr.next] ?? act(pr.next) ?? pr.next

/** "feat(9.5.1): x" reads "9.5.1: x": the task id stays, the commit type goes. */
export const short = (title: string) =>
  title.replace(/^[a-z]+!?(?:\(([^)]+)\))?!?:\s*/, (_, scope?: string) => (scope ? `${scope}: ` : ''))

const CI_WORD: Record<Ci, string> = { ok: 'CI prešlo', fail: 'CI padá', run: 'CI beží', none: 'bez CI' }
const VERDICT_WORD: Record<Verdict, string> = {
  approved: '✓ schválil',
  changes: '✕ chce zmeny',
  requested: '… čaká na review',
  commented: '· komentoval',
}
const clock = (at: number) => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}


/** The subagents still at work, with the progress line each last wrote. */
export async function readSubagents($: EngineInterface) {
  const list = await $.agent.list()
  const busy = list
    .filter(a => a.kind === 'local_agent' && ['pending', 'running', 'waiting'].includes(a.status))
    .map(a => ({ id: a.id, title: a.description, type: a.type, doing: a.label, startedAt: a.startTime }))
  await update($, agents, old =>
    JSON.stringify(old.subagents) === JSON.stringify(busy) ? old : { ...old, subagents: busy },
  )
}

/** How long a finished Codex job stays on the pane. */
const CODEX_FINISHED_MS = 10 * 60_000

type CodexJob = {
  id: string
  title?: string
  kindLabel?: string
  summary?: string
  status: string
  phase?: string
  elapsed?: string
  duration?: string | null
  completedAt?: string | null
  updatedAt?: string
  progressPreview?: string[]
}

/** The jobs worth showing from one `codex-companion status --json` answer. */
export function codexJobsOf(repo: string, snapshot: unknown, now = Date.now()): Agents['external'] {
  const s = (snapshot ?? {}) as { running?: CodexJob[]; latestFinished?: CodexJob | null }
  const finished = s.latestFinished
  const recent =
    finished && now - Date.parse(finished.completedAt ?? finished.updatedAt ?? '') < CODEX_FINISHED_MS
      ? [finished]
      : []
  return [...(s.running ?? []), ...recent].map(job => ({
    id: job.id,
    agent: 'Codex',
    repo,
    title: job.title ?? job.kindLabel ?? 'Codex',
    status: job.status,
    phase: job.phase ?? job.status,
    elapsed: job.duration ?? job.elapsed ?? '',
    doing: job.progressPreview?.at(-1) ?? job.summary ?? '',
  }))
}

/** Reads the Codex plugin's jobs for each workspace; a missing plugin shows nothing. */
export async function readCodexJobs($: EngineInterface) {
  const external: Agents['external'] = []
  for (const workspace of (await read($, settings)).codexWorkspaces) {
    const { exitCode, stdout } = await $.process.run(
      [
        'sh',
        '-c',
        // The plugin keeps its state under CLAUDE_PLUGIN_DATA; the newest installed version answers.
        'script=$(ls -d "$HOME"/.claude/plugins/cache/openai-codex/codex/*/scripts/codex-companion.mjs 2>/dev/null | sort -V | tail -1); ' +
          '[ -n "$script" ] && [ -d "$HOME/$1" ] || exit 3; cd "$HOME/$1" && ' +
          'CLAUDE_PLUGIN_DATA="$HOME/.claude/plugins/data/codex-openai-codex" node "$script" status --json',
        'codex-status',
        workspace.dir,
      ],
      { timeoutMs: 10_000 },
    )
    if (exitCode !== 0) continue
    try {
      external.push(...codexJobsOf(workspace.repo, JSON.parse(stdout)))
    } catch {
      // An answer that is not JSON shows nothing.
    }
  }
  await update($, agents, old =>
    JSON.stringify(old.external) === JSON.stringify(external) ? old : { ...old, external },
  )
}

/** A workflow run with no agent spawned for this long is taken as finished. */
const RUN_QUIET_MS = 20 * 60_000

/**
 * What the Agenti section shows: the workflows and shell commands the engine last
 * reported, or, when no report came (another plugin answered classic.Stop), the workflow
 * runs that spawned an agent recently.
 */
export function activeWork(crew: Agents, now: number) {
  const recentRuns = Object.entries(crew.runs)
    .filter(([, run]) => now - run.at < RUN_QUIET_MS)
    .sort(([, a], [, b]) => b.at - a.at)
  // A workflow the engine reports as running is still running, however long its agent takes.
  const latest = Object.values(crew.runs).sort((a, b) => b.at - a.at)[0]
  const workflows =
    crew.workflows.length > 0
      ? crew.workflows.map(w => ({
          id: w.id,
          title: w.title,
          line: latest ? `workflow · ${latest.agents} agentov · teraz: ${latest.latest}` : 'workflow',
        }))
      : recentRuns.map(([runId, run]) => ({
          id: runId,
          title: 'Workflow',
          line: `${run.agents} agentov · teraz: ${run.latest}`,
        }))
  return { workflows, shells: crew.shells ?? [] }
}

/** Background work as the engine reports it when a turn or a subagent stops. */
export async function readBackground(
  $: EngineInterface,
  tasks: { type: string; id: string; description: string; name?: string }[] | undefined,
) {
  if (!tasks) return
  const workflows = tasks.filter(t => t.type === 'workflow')
  const shells = tasks.filter(t => t.type === 'shell')
  await update($, agents, old => ({
    ...old,
    workflows: workflows.map(t => ({ id: t.id, name: t.name ?? t.description, title: t.description })),
    shells: shells.map(t => ({ id: t.id, title: t.description })),
    // Nothing left running: the agents of finished runs go too.
    runs: workflows.length === 0 ? {} : old.runs,
  }))
}

/** Asks the panel for a GitHub read now; the pane shows it as under way until it lands. */
async function askSync($: EngineInterface) {
  await update($, settings, old => ({ ...old, syncAskedAt: Date.now() }))
  const problem = await post($, '/api/sync')
  if (problem) $.ui.toast(problem)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // "/tasks" is Claude Code's own command.
    await $.command.register({
      name: 'taskboard',
      description: 'Open the Tasks pane: the board, today, pull requests and issues',
    })
    void load($)
    $.clock.every(READ_MS, () => void load($))
    $.clock.every(5_000, () => void readSubagents($))
    void readCodexJobs($)
    $.clock.every(15_000, () => void readCodexJobs($))
    void $.ui.open({ id: PANE, title: 'Tasks' })
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const answer = await next(e)
    if (e.workflow?.runId) {
      const runId = e.workflow.runId
      await update($, agents, old => ({
        ...old,
        runs: {
          ...old.runs,
          [runId]: {
            agents: Math.max(old.runs[runId]?.agents ?? 0, e.workflow?.agentIndex ?? 0),
            latest: e.description,
            at: Date.now(),
          },
        },
      }))
    } else {
      void readSubagents($)
    }
    return answer
  })

  // Background work as the engine reports it when a turn or a subagent stops. Another
  // plugin may answer classic.Stop before this one runs, so workflow runs also show from
  // their agent spawns (activeWork).
  on('classic.Stop', async ($, e, next) => {
    const answer = await next(e)
    await readBackground($, e.background_tasks)
    return answer
  })
  on('classic.SubagentStop', async ($, e, next) => {
    const answer = await next(e)
    await readBackground($, e.background_tasks)
    return answer
  })

  on('command.run', { command: 'taskboard' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Tasks' })
    void askSync($)
    return { text: 'Tasks je otvorené.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button, Link } = ui
    // The terminal draws no Svg: its marks are glyphs there, its chips plain words.
    const Svg = 'Svg' in ui ? ui.Svg : undefined
    const file = await read($, board)
    const config = await read($, settings)
    const pulls = await read($, github)
    const tasks = file.tasks
    const person = personOf(config, pulls.me)
    const shown = await read($, view)
    const crew = await read($, agents)
    const { workflows: workflowRows, shells: shellRows } = activeWork(crew, Date.now())
    const day = today()
    const dayList = rollTodos(file.todos, day)
    const toggleTodo = (todo: Todo) => async () => {
      // Shown at once; the panel writes it, and the next read confirms or undoes it.
      await update($, board, old => ({ ...old, todos: old.todos.map(t => (t.id === todo.id ? { ...t, done: !todo.done, ...(todo.done ? {} : { doneOn: day }) } : t)) }))
      const problem = await post($, '/api/action', { action: 'todo-done', id: todo.id, done: !todo.done })
      if (problem) $.ui.toast(problem)
      await load($)
    }
    const tone = (label: string) => {
      const color = config.repoColors[label]
      return color ? { text: color, edge: edgeOf(color) } : undefined
    }

    const icon = (name: string, color: string, size: number, alt: string) =>
      Svg ? (
        <Svg source={svg(name, color)} alt={alt} width={size} height={size} />
      ) : color === C.dim ? (
        <Text dimColor>{GLYPH[name]}</Text>
      ) : (
        <Text color={color}>{GLYPH[name]}</Text>
      )
    const toggle = (id: string) => async () => {
      await update($, view, v => ({ ...v, open: v.open.includes(id) ? v.open.filter(x => x !== id) : [...v.open, id] }))
    }
    const setFilter = (filter: View['filter']) => async () => {
      await update($, view, v => ({ ...v, filter }))
    }

    const myTasks = tasks.filter(t => t.mine)
    const myPrs = pulls.prs.filter(p => p.mine)
    const mineCount = myTasks.length + myPrs.length
    const allCount = tasks.length + pulls.prs.length

    // Minimised on the desktop: the one answer that matters at a glance.
    if (e.props.placement === 'widget') {
      const first = myTasks[0] ? act(myTasks[0].next) ?? myTasks[0].title : myPrs[0] && verb(myPrs[0])
      return (
        <Box flexDirection="column">
          {mineCount > 0 ? <Text weight="semibold" color={C.accent}>{`${mineCount} na tebe`}</Text> : <Text dimColor>Nič na tebe</Text>}
          {first && <Text dimColor size="footnote" wrap="truncate-end">{first}</Text>}
        </Box>
      )
    }

    const onlyMine = shown.filter === 'me'
    // What is under way shows in either view; the accent edge marks the owner's.
    const nowTasks = tasks.filter(t => t.group === 'now')
    const prRows = pulls.prs.filter(p => !onlyMine || p.involved)
    const issues = pulls.issues ?? []
    const issueRows = onlyMine ? issues.filter(i => i.mine) : issues.slice(0, ISSUES_SHOWN)
    const pad = (n: number) => String(n).padStart(2, '0')
    // Asked for within the last minute and not landed yet.
    const syncing = config.syncAskedAt > pulls.syncedAt && Date.now() - config.syncAskedAt < 60_000

    /** A thin bar across the card: full width on the desktop, line glyphs on the terminal. */
    const bar = (part: number, alt: string) => {
      const filled = Math.round(part * 1000)
      return Svg ? (
        <Svg alt={alt} source={`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="6" viewBox="0 0 1000 6"><rect width="1000" height="6" rx="3" fill="#262626"/><rect width="${filled}" height="6" rx="3" fill="${C.accent}"/></svg>`} />
      ) : (
        <Text wrap="truncate-end"><Text color={C.accent}>{'━'.repeat(Math.round(part * 20))}</Text><Text dimColor>{'─'.repeat(20 - Math.round(part * 20))}</Text></Text>
      )
    }
    const rule = (key: string) =>
      Svg ? (
        <Box key={key} marginY="xs">
          <Svg alt="" source='<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="2" viewBox="0 0 1000 2"><rect width="1000" height="1" fill="#1f1f1f"/></svg>' />
        </Box>
      ) : null
    const chip = (text: string) => {
      const repoTone = tone(text)
      return Svg ? (
        <Box borderStyle="round" borderColor={repoTone?.edge ?? '#3a3a3a'} paddingX={1}>
          <Text mono size="caption" color={repoTone?.text}>{text}</Text>
        </Box>
      ) : repoTone ? (
        <Text color={repoTone.text}>{text}</Text>
      ) : (
        <Text dimColor>{text}</Text>
      )
    }
    /** Overlapping rings, one per reviewer, coloured by what each said. */
    const faces = (pr: PrRow) => {
      if (pr.reviewers.length === 0) return null
      const alt = pr.reviewers.map(r => `${person(r.login).name} ${VERDICT_WORD[r.verdict]}`).join(', ')
      if (!Svg) {
        return <Text>{pr.reviewers.map(r => <Text color={VERDICT_COLOR[r.verdict]}>{`${person(r.login).initials} `}</Text>)}</Text>
      }
      const w = 22 + 15 * (pr.reviewers.length - 1)
      const rings = pr.reviewers
        .map((r, i) => {
          const x = 11 + 15 * i
          const initials = person(r.login).initials.replace(/[^A-Z0-9]/g, '')
          return `<circle cx="${x}" cy="11" r="9.6" fill="#0a0a0a" stroke="${VERDICT_COLOR[r.verdict]}" stroke-width="1.5"/><text x="${x}" y="14" text-anchor="middle" font-family="-apple-system,Helvetica,Arial,sans-serif" font-size="8" font-weight="600" fill="#e5e5e5">${initials}</text>`
        })
        .join('')
      return <Svg alt={alt} width={w} height={22} source={`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="22" viewBox="0 0 ${w} 22">${rings}</svg>`} />
    }
    const title = (text: string, url: string | undefined) =>
      url ? (
        <Link href={url}><Text weight="medium" wrap="truncate-end">{text}</Text></Link>
      ) : (
        <Text weight="medium" wrap="truncate-end">{text}</Text>
      )
    /** A card under the hovered row, in the flow: the desktop paints no fill on one laid over other rows. */
    /**
     * A row's detail, opened and closed by its ⓘ. A hover card reflowed the rows: at the
     * bottom of a scrolled pane the content jumped under the pointer and the cards flickered.
     */
    const detailOpen = (id: string) => shown.open.includes(`d-${id}`)
    const detailToggle = (id: string, name: string) => (
      <Button plain key={`d-btn-${id}`} onPress={toggle(`d-${id}`)} label={`${detailOpen(id) ? 'Skryť' : 'Ukázať'} detail ${name}`}>
        <Text color={detailOpen(id) ? C.accent : undefined} dimColor={!detailOpen(id)}>ⓘ</Text>
      </Button>
    )
    const detail = (id: string, lines: (string | false | undefined)[]) =>
      detailOpen(id) ? (
        <Box flexDirection="column" marginLeft={2} marginTop="xs" paddingX={1} borderStyle="round" borderColor="#3a3a3a" backgroundColor={TIP_FILL}>
          {lines.filter((l): l is string => Boolean(l)).map(l => <Text size="footnote" wrap="wrap">{l}</Text>)}
        </Box>
      ) : null

    const taskCard = (task: Task) => {
      const steps = task.steps ?? []
      const done = steps.filter(s => s.done).length
      return (
        <Box key={task.id} flexDirection="column" gap="xs" paddingX={1} paddingY="xs" marginTop="sm"
          borderStyle="round" borderColor={task.mine ? C.accent : '#2a2a2a'} backgroundColor="#0b0b0b"
          hover={{ backgroundColor: '#121212' }}>
          <Box flexDirection="row" gap={1} alignItems="center">
            {task.repo && chip(task.repo)}
            <Box flexGrow={1} flexShrink={1} minWidth={0}>{title(task.title, task.url)}</Box>
          </Box>
          {steps.length > 0 && bar(done / steps.length, `${done} z ${steps.length} krokov hotových`)}
          {steps.map((s, i) => (
            <Box key={`${task.id}-${i}`} flexDirection="row" gap={1} alignItems="center">
              {icon(s.done ? 'check' : 'circle', s.done ? C.ok : C.dim, 15, s.done ? 'hotovo' : 'zostáva')}
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text dimColor={s.done} strikethrough={s.done} wrap="truncate-end">{s.text}</Text>
              </Box>
            </Box>
          ))}
          {task.next && (taskTone(task)
            ? <Text color={taskTone(task)} mono size="footnote" wrap="truncate-end">{task.mine ? `→ ty → ${act(task.next)}` : `→ ${task.next}`}</Text>
            : <Text dimColor mono size="footnote" wrap="truncate-end">{`→ ${task.next}`}</Text>)}
        </Box>
      )
    }

    const ciIcon: Record<Ci, [string, string]> = { ok: ['check', C.ok], fail: ['x', C.bad], run: ['run', C.run], none: ['circle', C.dim] }
    const prRow = (pr: PrRow) => (
      <Box key={`${pr.repo}-${pr.number}`} flexDirection="column" paddingY="xs" hover={{ backgroundColor: '#111111' }}>
        <Box flexDirection="row" gap={1} alignItems="center">
          {icon('pr', C.dim, 16, 'pull request')}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Link href={pr.url}>
              <Text weight="medium" wrap="truncate-end"><Text dimColor tabular>{`#${pr.number}`}</Text> {short(pr.title)}</Text>
            </Link>
            <Box flexDirection="row" gap={1} alignItems="center">
              {chip(pr.repo)}
              <Text dimColor size="footnote">{`${person(pr.author).name} ·`}</Text>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                {prTone(pr.next)
                  ? <Text color={prTone(pr.next)} weight={pr.mine ? 'semibold' : 'medium'} size="footnote" wrap="truncate-end">{pr.mine ? YOUR_MOVE[pr.next] ?? act(pr.next) : pr.next}</Text>
                  : <Text dimColor size="footnote" wrap="truncate-end">{pr.mine ? YOUR_MOVE[pr.next] ?? act(pr.next) : pr.next}</Text>}
              </Box>
            </Box>
          </Box>
          {icon(ciIcon[pr.ci][0], ciIcon[pr.ci][1], 16, CI_WORD[pr.ci])}
          {faces(pr)}
          {detailToggle(`pr-${pr.repo}-${pr.number}`, `#${pr.number}`)}
        </Box>
        {detail(`pr-${pr.repo}-${pr.number}`, [
          `#${pr.number} ${pr.title}`,
          `${pr.repo} · autor: ${person(pr.author).name}${pr.isDraft ? ' · draft' : ''}`,
          CI_WORD[pr.ci],
          ...pr.reviewers.map(r => `${person(r.login).name} ${VERDICT_WORD[r.verdict]}`),
          pr.reviewers.length === 0 && 'zatiaľ bez recenzentov',
        ])}
      </Box>
    )

    const issueRow = (issue: IssueRow) => (
      <Box key={`i-${issue.repo}-${issue.number}`} flexDirection="column" paddingY="xs" hover={{ backgroundColor: '#111111' }}>
        <Box flexDirection="row" gap={1} alignItems="center">
          {icon('issue', C.ok, 16, 'otvorené issue')}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Link href={issue.url}>
              <Text weight="medium" wrap="truncate-end"><Text dimColor tabular>{`#${issue.number}`}</Text> {issue.title}</Text>
            </Link>
            <Box flexDirection="row" gap={1} alignItems="center">
              {chip(issue.repo)}
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text size="footnote" wrap="truncate-end">
                  {issue.labels.length === 0 ? <Text dimColor>bez labelu</Text> : issue.labels.map((l, i) => (
                    labelTone(l) ? <Text color={labelTone(l)}>{`${i ? ' · ' : ''}${l}`}</Text> : <Text dimColor>{`${i ? ' · ' : ''}${l}`}</Text>
                  ))}
                </Text>
              </Box>
            </Box>
          </Box>
          {issue.mine
            ? <Text color={C.accent} size="footnote" weight="semibold">tvoje</Text>
            : issue.assignees.length > 0 ? <Text dimColor size="footnote">{issue.assignees.map(a => person(a).initials).join(' ')}</Text> : null}
          {detailToggle(`i-${issue.repo}-${issue.number}`, `#${issue.number}`)}
        </Box>
        {detail(`i-${issue.repo}-${issue.number}`, [
          `#${issue.number} ${issue.title}`,
          `${issue.repo}${issue.milestone ? ` · ${issue.milestone}` : ''}`,
          issue.assignees.length > 0 ? `rieši: ${issue.assignees.map(a => person(a).name).join(', ')}` : 'nikto nepridelený',
          issue.labels.length > 0 && `labely: ${issue.labels.join(', ')}`,
          issue.updatedAt > 0 && `naposledy zmenené ${new Date(issue.updatedAt).toLocaleDateString('sk-SK')}`,
        ])}
      </Box>
    )

    const heading = (label: string, count: number, color?: string) => (
      <Box flexDirection="row" justifyContent="space-between" marginTop="lg">
        {color ? <Text color={color} mono size="footnote">{label.toUpperCase()}</Text> : <Text dimColor mono size="footnote">{label.toUpperCase()}</Text>}
        {color ? <Text color={color} mono size="footnote">{pad(count)}</Text> : <Text dimColor mono size="footnote">{pad(count)}</Text>}
      </Box>
    )
    const folded = (id: Group, label: string) => {
      const items = tasks.filter(t => t.group === id)
      if (items.length === 0) return null
      const open = shown.open.includes(id)
      return (
        <Box key={`g-${id}`} flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" marginTop="md">
            <Button plain key={`toggle-${id}`} onPress={toggle(id)} label={`${label}, ${items.length}, ${open ? 'zbaliť' : 'rozbaliť'}`}>
              <Text>{`${open ? '⌄' : '›'}  ${label}`}</Text>
            </Button>
            <Text dimColor mono size="footnote">{pad(items.length)}</Text>
          </Box>
          {open && items.map(taskCard)}
        </Box>
      )
    }
    return (
      <Box flexDirection="column" width={e.props.bodyColumns}>
        {config.problem && <Text color={C.bad} size="footnote" wrap="truncate-end">{config.problem}</Text>}
        {pulls.error && <Text color={C.bad} size="footnote" wrap="truncate-end">{`GitHub nedostupný: ${pulls.error}`}</Text>}
        {pulls.syncedAt > 0 && config.repos.length === 0 && (
          <Text dimColor size="footnote">{`Pridaj repozitáre do ${config.home || '~/.tasks'}/config.json ("repos": ["owner/name"]).`}</Text>
        )}

        <Box flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between">
            <Text color={C.accent} mono size="footnote">DNES</Text>
            <Text color={C.accent} mono size="footnote">{`${dayList.filter(t => t.done).length}/${dayList.length}`}</Text>
          </Box>
          {dayList.length > 0 && bar(dayList.filter(t => t.done).length / dayList.length, `${dayList.filter(t => t.done).length} z ${dayList.length} hotových`)}
          {dayList.length === 0 && <Text dimColor size="footnote">Na dnes nič.</Text>}
          {dayList.map(todo => (
            <Box key={`todo-${todo.id}`} flexDirection="row" gap={1} alignItems="center" marginTop="xs" hover={{ backgroundColor: '#111111' }}>
              <Button plain key={`todo-btn-${todo.id}`} onPress={toggleTodo(todo)}
                label={`${todo.done ? 'Znova otvoriť' : 'Hotové'}: ${todo.text}`}>
                <Text color={todo.done ? C.ok : C.accent}>{todo.done ? '✓' : '○'}</Text>
              </Button>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text dimColor={todo.done} strikethrough={todo.done} wrap="truncate-end">{todo.text}</Text>
              </Box>
              {todo.day !== day && <Text color={C.run} size="caption">{`od ${Number(todo.day.slice(8))}. ${Number(todo.day.slice(5, 7))}.`}</Text>}
              {todo.repo && (tone(todo.repo)
                ? <Text color={tone(todo.repo)!.text} mono size="caption">{todo.repo}</Text>
                : <Text dimColor mono size="caption">{todo.repo}</Text>)}
            </Box>
          ))}
        </Box>

        {workflowRows.length + shellRows.length + crew.subagents.length + (crew.external ?? []).length > 0 && (
          <Box flexDirection="column">
            {heading('Agenti', workflowRows.length + shellRows.length + crew.subagents.length + (crew.external ?? []).length, C.claude)}
            {(crew.external ?? []).map(job => {
              const running = job.status === 'running' || job.status === 'queued'
              const failed = job.status === 'failed' || job.status === 'cancelled'
              return (
                <Box key={`ext-${job.repo}-${job.id}`} flexDirection="row" gap={1} alignItems="center" marginTop="xs">
                  {icon(running ? 'run' : failed ? 'x' : 'check', running ? C.external : failed ? C.bad : C.ok, 15, running ? 'beží' : job.status)}
                  <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                    <Box flexDirection="row" gap={1}>
                      <Text color={C.external} mono size="caption">{job.agent.toLowerCase()}</Text>
                      <Box flexGrow={1} flexShrink={1} minWidth={0}><Text weight="medium" wrap="truncate-end">{job.title}</Text></Box>
                    </Box>
                    <Text dimColor size="footnote" wrap="truncate-end">{`${job.repo} · ${job.phase}${job.elapsed ? ` · ${job.elapsed}` : ''}${job.doing ? ` · ${job.doing}` : ''}`}</Text>
                  </Box>
                </Box>
              )
            })}
            {workflowRows.map(w => (
              <Box key={`wf-${w.id}`} flexDirection="row" gap={1} alignItems="center" marginTop="xs">
                {icon('run', C.claude, 15, 'beží')}
                <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text weight="medium" wrap="truncate-end">{w.title}</Text>
                  <Text dimColor size="footnote" wrap="truncate-end">{w.line}</Text>
                </Box>
              </Box>
            ))}
            {shellRows.map(t => (
              <Box key={`sh-${t.id}`} flexDirection="row" gap={1} alignItems="center" marginTop="xs">
                {icon('run', C.run, 15, 'beží')}
                <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text weight="medium" wrap="truncate-end">{t.title}</Text>
                  <Text dimColor size="footnote">príkaz na pozadí</Text>
                </Box>
              </Box>
            ))}
            {crew.subagents.map(a => (
              <Box key={`ag-${a.id}`} flexDirection="row" gap={1} alignItems="center" marginTop="xs">
                {icon('run', C.claude, 15, 'beží')}
                <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text weight="medium" wrap="truncate-end">{a.title}</Text>
                  <Text dimColor size="footnote" wrap="truncate-end">{`${a.type} · ${a.doing === a.title ? 'pracuje…' : a.doing.split('\n')[0]}`}</Text>
                </Box>
              </Box>
            ))}
          </Box>
        )}

        {heading('Teraz', nowTasks.length)}
        {nowTasks.length === 0
          ? <Text dimColor size="footnote">Teraz nič.</Text>
          : nowTasks.map(taskCard)}

        {heading('Pull requesty', prRows.length, C.prs)}
        {prRows.length === 0
          ? <Text dimColor size="footnote">{onlyMine ? 'Žiadne PR sa ťa netýkajú.' : 'Žiadne otvorené PR.'}</Text>
          : prRows.flatMap((pr, i) => (i === 0 ? [prRow(pr)] : [rule(`rule-${pr.repo}-${pr.number}`), prRow(pr)]))}

        {heading('Issues', onlyMine ? issueRows.length : issues.length, C.issues)}
        {issueRows.length === 0
          ? <Text dimColor size="footnote">{onlyMine ? 'Žiadne issues ti nie sú pridelené.' : 'Žiadne otvorené issues.'}</Text>
          : issueRows.flatMap((issue, i) => (i === 0 ? [issueRow(issue)] : [rule(`rule-i-${issue.repo}-${issue.number}`), issueRow(issue)]))}
        {!onlyMine && issues.length > ISSUES_SHOWN && (
          <Box flexDirection="row" gap={2} marginTop="xs">
            <Text dimColor size="footnote">{`+${issues.length - ISSUES_SHOWN} ďalších:`}</Text>
            {config.repos.map(repo => (
              <Link key={`all-${repo}`} href={`https://github.com/${repo}/issues`}>
                <Text size="footnote">{config.repoAliases[repo] ?? repo.split('/')[1] ?? repo}</Text>
              </Link>
            ))}
          </Box>
        )}

        {folded('next', 'Ďalej')}
        {folded('waiting', 'Čaká na iných')}
        {folded('backlog', 'Backlog')}
        {folded('chores', 'Drobnosti')}
        {tasks.length === 0 && <Box marginTop="lg"><Text dimColor size="footnote">Zatiaľ žiadne tasky.</Text></Box>}

        <Box flexDirection="row" justifyContent="space-between" marginTop="lg">
          <Button plain key="filter" onPress={setFilter(onlyMine ? 'all' : 'me')}
            label={onlyMine ? `Ukázať všetko, ${allCount}` : `Len moje, ${mineCount}`}>
            <Text dimColor mono size="caption">{onlyMine ? `len moje ${mineCount} · ukázať všetko` : `všetko ${allCount} · len moje`}</Text>
          </Button>
          <Button plain key="sync" onPress={() => { void askSync($) }}
            label={pulls.error ? 'Obnoviť PR, posledné čítanie zlyhalo' : pulls.syncedAt ? `Obnoviť PR, naposledy ${clock(pulls.syncedAt)}` : 'Obnoviť PR'}>
            <Text dimColor mono size="caption">{`⟳ ${syncing ? '…' : pulls.error ? 'chyba' : pulls.syncedAt ? clock(pulls.syncedAt) : '…'}`}</Text>
          </Button>
        </Box>
      </Box>
    )
  })
}
