import { expect, test } from 'claude-code/testing'

import { act, activeWork, codexJobsOf, edgeOf, labelTone, personOf, prTone, rollTodos, short, taskTone, today } from '../hooks/register'
import type { PaneSettings } from '../types'

const PANE = {
  plugin: 'tasks',
  component: 'Pane',
  requestId: 'tasks',
  props: {
    title: 'Tasks',
    isFocused: false,
    bodyColumns: 44,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const SETTINGS: PaneSettings = {
  home: '/home/me/.tasks',
  port: 4777,
  repos: ['acme/shop', 'acme/platform-monorepo'],
  repoAliases: { 'acme/platform-monorepo': 'platform' },
  repoColors: { platform: '#2dd4bf' },
  people: { alice: { name: 'Alice', initials: 'AL' }, bob: { name: 'Bob', initials: 'BO' } },
  codexWorkspaces: [],
  problem: null,
  syncAskedAt: 0,
}

const seeded: Record<string, { shape: string; value: unknown }> = {
  board: {
    shape: 'board-1',
    value: {
      tasks: [
        {
          id: 'erasure',
          title: '8.4.2 Account erasure',
          group: 'now',
          repo: 'shop',
          mine: true,
          next: 'ty → restart the dev server',
          url: 'https://github.com/acme/shop/issues/100',
          steps: [
            { text: 'Upgrade 0.16.1', done: true },
            { text: 'Try it live', done: false },
          ],
        },
        { id: 'legal', title: 'Legal wording D6', group: 'waiting', repo: 'shop', next: 'client' },
      ],
      todos: [],
    },
  },
  github: {
    shape: 'github-1',
    value: {
      prs: [
        {
          repo: 'platform',
          number: 430,
          title: 'feat(100): erasure',
          url: 'https://github.com/acme/platform-monorepo/pull/430',
          author: 'me',
          isDraft: false,
          ci: 'ok',
          reviewers: [
            { login: 'bob', verdict: 'changes' },
            { login: 'alice', verdict: 'approved' },
          ],
          next: 'ty: opravy',
          mine: true,
          involved: true,
        },
      ],
      issues: [
        { repo: 'shop', number: 100, title: 'Support account erasure requests', url: 'https://github.com/acme/shop/issues/100', updatedAt: 1, labels: ['enhancement', 'needs-triage'], assignees: ['me'], milestone: null, mine: true },
        { repo: 'platform', number: 432, title: 'Erasure nits', url: 'https://github.com/acme/platform-monorepo/issues/432', updatedAt: 2, labels: [], assignees: ['alice'], milestone: null, mine: false },
      ],
      me: 'me',
      syncedAt: Date.now(),
      error: null,
    },
  },
  settings: { shape: 'settings-1', value: SETTINGS },
  // The PR's detail is open; the issue's is not.
  view: { shape: 'view-3', value: { filter: 'me', open: ['d-pr-platform-430'] } },
}

/** What state.get answers: the seeded value for a key, or nothing. */
const answer = (values: Record<string, { shape: string; value: unknown }>) => (_: unknown, e: unknown) => {
  const key = (e as { key?: string }).key ?? ''
  const found = values[key]
  return found ? { value: { value: found, version: 1 } } : { value: { value: undefined, version: 0 } }
}

test('the pane says there are no tasks and no PRs, on every surface', async ($, on) => {
  on('state.get', () => ({ value: { value: undefined, version: 0 } }))
  for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Teraz nič/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Zatiaľ žiadne tasky/ })).toBeDefined()
    await ui.unmount()
  }
})

test("Na mne shows the owner's cards with steps, his PRs with who said what, the rest folded", async ($, on) => {
  on('state.get', answer(seeded))
  for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^8\.4\.2 Account erasure$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Try it live$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^→ ty → restart the dev server$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^oprav podľa review$/ })).toBeDefined()
    // The open detail names each reviewer, by the name the config gives, and the verdict in words.
    expect(await ui.find({ type: 'Text', text: /Alice ✓ schválil/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Bob ✕ chce zmeny/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^rieši: / })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /Support account erasure/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /needs-triage/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Erasure nits/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /Čaká na iných/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Legal wording D6$/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('minimised, the pane answers how much waits on the owner', async ($, on) => {
  on('state.get', answer(seeded))
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'widget' }, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^2 na tebe$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^restart the dev server$/ })).toBeDefined()
  await ui.unmount()
})

test('the pane lists the day with a tick for each item', async ($, on) => {
  const day = today()
  const todos = [
    { id: 'a', text: 'Fixes for #437', done: false, day, repo: 'platform' },
    { id: 'b', text: 'Comment on #77', done: true, day },
  ]
  on('state.get', answer({ board: { shape: 'board-1', value: { tasks: [], todos } }, settings: seeded.settings! }))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^DNES$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^1\/2$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Fixes for #437$/ })).toBeDefined()
    expect(await ui.find({ type: 'Button', label: /Hotové: Fixes for #437/ } as never)).toBeDefined()
    await ui.unmount()
  }
})

test('the pane shows what the subagents and workflows are doing', async ($, on) => {
  const crew = {
    subagents: [{ id: 'a1', title: 'Review 8.4.2', type: 'general-purpose', doing: 'Reading erasure-card.tsx', startedAt: 1 }],
    workflows: [{ id: 't1', name: 'review', title: 'Independent review' }],
    runs: { wf_1: { agents: 4, latest: 'verify:security', at: 2 } },
    external: [],
  }
  on('state.get', answer({ agents: { shape: 'agents-2', value: crew } }))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^AGENTI$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Review 8\.4\.2$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Reading erasure-card\.tsx/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /workflow · 4 agentov · teraz: verify:security/ })).toBeDefined()
    await ui.unmount()
  }
})

test("the owner's move reads without its prefix, a PR title without its commit type", async () => {
  expect(act('ty → áno na commit')).toBe('áno na commit')
  expect(act('ty: merge')).toBe('merge')
  expect(act('Bob')).toBe('Bob')
  expect(act(undefined)).toBeUndefined()
  expect(short('feat(9.5.1): reading bar')).toBe('9.5.1: reading bar')
  expect(short('fix!: outage')).toBe('outage')
  expect(short('Bump deps')).toBe('Bump deps')
})

test('people get the names the config gives; the owner is "ty"', async () => {
  const person = personOf(SETTINGS, 'me')
  expect(person('alice')).toEqual({ name: 'Alice', initials: 'AL' })
  expect(person('me').name).toBe('ty')
  expect(person('zed')).toEqual({ name: 'zed', initials: 'ZE' })
  expect(edgeOf('#2dd4bf')).toBe('#0e4039')
})

test('a next line takes the colour of its state', async () => {
  expect(prTone('ty: review')).toBe('#c6ff00')
  expect(prTone('ty: opravy')).toBe('#ff7373')
  expect(prTone('ty: merge')).toBe('#3ddc84')
  expect(prTone('čaká na review')).toBe('#f5b301')
  expect(prTone('bez teba')).toBeUndefined()
  expect(taskTone({ id: 'a', title: 'x', group: 'now', mine: true, next: 'áno na commit' })).toBe('#c6ff00')
  expect(taskTone({ id: 'b', title: 'x', group: 'now', next: 'Claude: checks' })).toBe('#a78bfa')
  expect(taskTone({ id: 'c', title: 'x', group: 'waiting', next: 'Bob' })).toBe('#f5b301')
  expect(taskTone({ id: 'd', title: 'x', group: 'next', next: 'after the release' })).toBeUndefined()
})

test('a label takes the colour of its state', async () => {
  expect(labelTone('bug')).toBe('#ff7373')
  expect(labelTone('needs-triage')).toBe('#f5b301')
  expect(labelTone('ready-for-agent')).toBe('#3ddc84')
  expect(labelTone('enhancement')).toBe('#60a5fa')
  expect(labelTone('wontfix')).toBeUndefined()
})

test('a new day keeps what is undone and drops what an earlier day finished', async () => {
  const list = [
    { id: 'a', text: 'Fixes #437', done: false, day: '2026-12-11' },
    { id: 'b', text: 'Merge #117', done: true, day: '2026-12-11' },
    { id: 'c', text: 'Review #85', done: true, day: '2026-12-12' },
    { id: 'd', text: 'Mail', done: false, day: '2026-12-12' },
  ]
  expect(rollTodos(list, '2026-12-12').map(t => t.id)).toEqual(['a', 'c', 'd'])
  expect(today(new Date(2026, 11, 12, 10))).toBe('2026-12-12')
})

test('Codex jobs show while running and for a while after they finish', async () => {
  const now = Date.parse('2026-12-12T10:00:00Z')
  const jobs = codexJobsOf(
    'platform',
    {
      running: [{ id: 'r1', title: 'Codex Review', status: 'running', phase: 'reviewing', elapsed: '2m 10s', progressPreview: ['Reading shipping.ts'] }],
      latestFinished: { id: 'f1', title: 'Codex Rescue', status: 'completed', duration: '4m', completedAt: '2026-12-12T09:55:00Z', summary: 'Fixed the test' },
    },
    now,
  )
  expect(jobs.map(j => [j.id, j.phase, j.doing])).toEqual([
    ['r1', 'reviewing', 'Reading shipping.ts'],
    ['f1', 'completed', 'Fixed the test'],
  ])
  expect(codexJobsOf('platform', { running: [], latestFinished: { id: 'f2', status: 'completed', completedAt: '2026-12-12T09:00:00Z' } }, now)).toEqual([])
  expect(codexJobsOf('platform', null, now)).toEqual([])
})

test('workflow runs show from their spawns when no stop report came', async () => {
  const now = Date.parse('2026-12-12T12:00:00Z')
  const crew = {
    subagents: [],
    workflows: [],
    external: [],
    runs: {
      wf_new: { agents: 3, latest: 'review:logic', at: now - 60_000 },
      wf_old: { agents: 9, latest: 'verify:x', at: now - 60 * 60_000 },
    },
    shells: [{ id: 's1', title: 'Run the smoke' }],
  }
  const work = activeWork(crew, now)
  expect(work.workflows.map(w => [w.id, w.line])).toEqual([['wf_new', '3 agentov · teraz: review:logic']])
  expect(work.shells).toEqual([{ id: 's1', title: 'Run the smoke' }])
})
