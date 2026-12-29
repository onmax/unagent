import { spawnSync } from 'node:child_process'

export interface GitExecOptions {
  cwd?: string
  timeout?: number
}

export function git(args: string[], opts?: GitExecOptions): string {
  const result = spawnSync('git', args, {
    cwd: opts?.cwd,
    env: { GIT_TERMINAL_PROMPT: '0', ...process.env },
    timeout: opts?.timeout,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  if (result.error)
    throw result.error
  if (result.status !== 0)
    throw new Error(result.stderr || `git ${args[0]} failed with code ${result.status}`)
  return (result.stdout ?? '').trim()
}

export interface GitStatusParsed {
  branch: string
  ahead: number
  behind: number
  staged: string[]
  modified: string[]
  untracked: string[]
}

export function parseGitStatus(output: string): GitStatusParsed {
  const lines = output.split('\n').filter(Boolean)
  const result: GitStatusParsed = { branch: 'HEAD', ahead: 0, behind: 0, staged: [], modified: [], untracked: [] }

  for (const line of lines) {
    if (line.startsWith('# branch.head ')) {
      result.branch = line.slice(14)
    }
    else if (line.startsWith('# branch.ab ')) {
      const match = line.match(/\+(\d+) -(\d+)/)
      if (match) {
        result.ahead = Number.parseInt(match[1], 10)
        result.behind = Number.parseInt(match[2], 10)
      }
    }
    else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const xy = line.slice(2, 4)
      const path = line.split('\t').pop() || line.split(' ').pop() || ''
      if (xy[0] !== '.')
        result.staged.push(path)
      if (xy[1] !== '.')
        result.modified.push(path)
    }
    else if (line.startsWith('? ')) {
      result.untracked.push(line.slice(2))
    }
  }
  return result
}
