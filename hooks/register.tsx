import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Board } from '../types'

// 진행상황 패널: E:\music\진행상황.md 를 옆 패널에 보여 준다 (파일이 바뀔 만한 순간에만 다시 읽음).
// 파일 형식: "# 제목" 줄은 구역 제목, "- 내용" 줄은 항목, 나머지 줄은 그대로.
const PANE = 'progress'
const TITLE = '진행상황'
const FILE = 'E:\\music\\진행상황.md'
const board = atom({ plugin: 'progress-pane', key: 'board' } as const, { text: '', mtimeMs: 0 }, {
  shape: 'board-1',
})

const hhmm = (ms: number) => {
  if (!ms) return ''
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
}

// 시계로 몇 초마다 보지 않고, 파일이 바뀌었을 수 있는 순간에만 새로 읽는다:
// 켤 때 · Claude가 파일을 고치는 도구(Edit/Write/Bash)를 쓴 직후 · 사람이 글을 보낼 때 · /progress
// (바뀌었는지는 고친 시각만 보고, 바뀌었을 때만 내용을 읽음)
const refresh = async ($: any) => {
  const st = await $.fs.stat(FILE).catch(() => undefined)
  const mtimeMs = st?.mtimeMs ?? 0
  const now = await read($, board)
  if (mtimeMs === now.mtimeMs && now.text !== '') return
  const text = st ? await $.fs.read(FILE).catch(() => '') : ''
  await update($, board, () => ({ text: String(text), mtimeMs }))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'progress', description: '진행상황 패널 열기' })
    await refresh($)
    void $.ui.open({ id: PANE, title: TITLE })
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'Bash' || e.tool === 'PowerShell') await refresh($).catch(() => {})
    return ran
  })

  on('prompt.submit', async ($, e, next) => {
    await refresh($).catch(() => {})
    return next(e)
  })

  on('command.run', { command: 'progress' }, async $ => {
    await refresh($)
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: '진행상황 패널을 열었어요.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const b = await read($, board)
    const lines = b.text.replace(/\r/g, '').split('\n')
    // 루카스님 11/28: 아래 패널을 가로로 세 칸으로 나눠 보여 준다 (12/1부터 시작 | 종료/결정대기 | 할일). 진행상황.md 의 「# 작업표」 줄을 쓴다.
    const t = lines.findIndex(l => /^#+\s.*작업표/.test(l))
    const rows: string[][] = []
    if (t >= 0) for (let i = t + 1; i < lines.length && !/^#+\s/.test(lines[i]); i++)
      if (/^\s*[-*]\s/.test(lines[i])) rows.push(lines[i].replace(/^\s*[-*]\s+/, '').split('|').map(x => x.trim()))
    // 루카스님 11/28 「종료는 아래로」: 진행중 → 중단·결정대기 → 끝난 일 순서 (같은 무리 안은 최신 번호가 위)
    const rank = (r: string[]) => /진행/.test(r[2] ?? '') || !(r[2] ?? '') ? 0 : /중단|실패/.test(r[2] ?? '') || (r[3] ?? '') ? 1 : 2
    rows.sort((x, y) => rank(x) - rank(y) || (+y[0] || 0) - (+x[0] || 0))
    const col = (title: string, items: { text: string, color?: string }[]) => (
      <Box flexDirection="column" width="33%" paddingRight={1}>
        <Text weight="bold" color="warning">■ {title} ({items.filter(x => x.text).length})</Text>
        {items.map(x => <Text color={x.color as any} wrap="truncate-end">{x.text || ' '}</Text>)}
      </Box>)
    const no = (r: string[]) => (r[0] ? r[0] + '.' : '')
    // 루카스님 12/1: 세 칸을 「시작 | 종료/결정대기 | 할일」로. 📌 메모·작업대기 줄과 「# 다음 할 일」 항목은 할일 칸으로.
    const isTodo = (r: string[]) => /📌/.test(r[1] ?? '') || /^작업대기/.test(r[2] ?? '')
    const work = rows.filter(r => !isTodo(r))
    const start = work.map(r => ({ text: no(r) + (r[1] ?? '') }))
    const end = work.map(r => {
      const v = [r[2], r[3]].filter(Boolean).join(' / ')
      return { text: v ? no(r) + v : '', color: /중단|실패/.test(v) ? 'error' : /진행/.test(v) ? 'success' : r[3] ? 'warning' : undefined }
    })
    const n = lines.findIndex(l => /^#+\s.*다음 할 일/.test(l))
    const next: string[] = []
    if (n >= 0) for (let i = n + 1; i < lines.length && !/^#+\s/.test(lines[i]); i++)
      if (/^\s*[-*]\s/.test(lines[i])) next.push(lines[i].replace(/^\s*[-*]\s+/, '').trim())
    const todo = [
      ...rows.filter(isTodo).map(r => ({ text: no(r) + (r[1] ?? '').replace(/^📌\s*메모:\s*/, '') + (r[3] ? ' / ' + r[3] : ''), color: 'warning' })),
      ...next.map(x => ({ text: '· ' + x })),
    ]
    return (
      <Box flexDirection="column">
        {rows.length === 0 && <Text dimColor>{FILE} 에 「# 작업표」 줄이 없어요.</Text>}
        <Box flexDirection="row">
          {col('시작', start)}
          {col('종료 / 결정대기', end)}
          {col('할일', todo)}
        </Box>
        {b.mtimeMs > 0 && <Text dimColor>— 고친 시각 {hhmm(b.mtimeMs)}</Text>}
      </Box>
    )
  })
}
