import childProcess, { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import { join } from 'pathe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installSkillBatch } from '../src/skill'
import { useAgentHome } from './helpers/agent-home'

const getAgentHome = useAgentHome()

describe('skill/batch', () => {
  let tempDir: string
  let clones: string[]
  let clonesOnDisk: number[]

  function git(cwd: string, ...args: string[]): void {
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, stdio: 'ignore' })
  }

  function commitSkill(repo: string, path: string, body: string): void {
    const dir = join(getAgentHome(), 'remotes', repo)
    mkdirSync(join(dir, path), { recursive: true })
    writeFileSync(join(dir, path, 'SKILL.md'), `---\nname: x\ndescription: x\n---\n${body}`)
    git(dir, 'init', '-qb', 'main')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'x')
  }

  function installed(skill: string): string {
    return readFileSync(join(getAgentHome(), '.claude', 'skills', skill, 'SKILL.md'), 'utf8').split('---\n')[2]
  }

  beforeEach(() => {
    tempDir = join(getAgentHome(), 'tmp')
    clones = []
    clonesOnDisk = []
    mkdirSync(tempDir)
    mkdirSync(join(getAgentHome(), '.claude'))
    vi.stubEnv('GIT_CONFIG_COUNT', '1')
    vi.stubEnv('GIT_CONFIG_KEY_0', `url.file://${getAgentHome()}/remotes/.insteadOf`)
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'https://github.com/')
    vi.spyOn(os, 'tmpdir').mockReturnValue(tempDir)

    const spawnSync = childProcess.spawnSync
    vi.spyOn(childProcess, 'spawnSync').mockImplementation(((command: string, args: string[], options: object) => {
      const result = spawnSync(command, args, options)
      if (args[0] === 'clone') {
        clones.push(args.at(-2)!)
        clonesOnDisk.push(readdirSync(tempDir).length)
      }
      return result
    }) as typeof childProcess.spawnSync)
    syncBuiltinESMExports()

    commitSkill('o/one.git', 'skills/a', 'a main')
    commitSkill('o/one.git', 'skills/b', 'b main')
    commitSkill('o/one.git', 'other/c', 'c main')
  })

  it('clones a repository once for sources that share it, in callback order', async () => {
    const events: string[] = []
    const result = await installSkillBatch([
      { source: 'o/one/skills', skills: ['a'] },
      { source: 'github:o/one/skills', skills: ['nope'] },
      { source: 'https://github.com/o/one/tree/main/other' },
      { source: 'o/one/other' },
      { source: 'o/one/skills', skills: ['b'] },
    ], {
      onStart: s => events.push(`start ${s.source}`),
      onSuccess: (_, r) => events.push(`ok ${r.installed.map(i => i.skill)}`),
      onError: (_, e) => events.push(`error ${e}`),
    })

    expect(events).toEqual([
      'start o/one/skills',
      'ok a',
      'start github:o/one/skills',
      'error Skill not found in source',
      'start https://github.com/o/one/tree/main/other',
      'ok c',
      'start o/one/other',
      'ok c',
      'start o/one/skills',
      'ok b',
    ])
    expect(result).toMatchObject({ totalInstalled: 4, totalErrors: 1 })
    // The third source names the ref, so it does not share the default-branch clone.
    expect(clones).toHaveLength(2)
    expect([installed('a'), installed('b'), installed('c')]).toEqual(['a main', 'b main', 'c main'])
    expect(readdirSync(tempDir)).toEqual([])
  })

  it('installs each ref from its own clone', async () => {
    git(join(getAgentHome(), 'remotes/o/one.git'), 'checkout', '-qb', 'next')
    commitSkill('o/one.git', 'skills/b', 'b next')
    git(join(getAgentHome(), 'remotes/o/one.git'), 'checkout', '-q', 'HEAD~1', '-B', 'stable')

    await installSkillBatch([
      { source: 'o/one/skills#stable', skills: ['a'] },
      { source: 'o/one/skills#next', skills: ['b'] },
      { source: 'o/one/other#stable' },
    ])
    expect(installed('b')).toBe('b next')
    await installSkillBatch([{ source: 'o/one/skills#next', skills: ['b'] }, { source: 'o/one/skills#stable', skills: ['b'] }])
    expect(installed('b')).toBe('b main')
    expect(clones).toHaveLength(4)
  })

  it('retries a failed clone for the next source', async () => {
    const result = await installSkillBatch([{ source: 'o/late/skills' }, { source: 'o/late/skills' }], {
      onError: () => commitSkill('o/late.git', 'skills/late', 'late'),
    })

    expect(result).toMatchObject({ totalInstalled: 1, totalErrors: 1 })
    expect(clones).toHaveLength(2)
    expect(installed('late')).toBe('late')
  })

  it('removes a clone once no later source needs it', async () => {
    commitSkill('o/two.git', 'skills/two', 'two')
    commitSkill('o/three.git', 'skills/three', 'three')

    await installSkillBatch([{ source: 'o/one/skills' }, { source: 'o/two' }, { source: 'o/one/other' }, { source: 'o/three' }])
    expect(clones).toHaveLength(3)
    expect(clonesOnDisk).toEqual([1, 2, 1])
  })

  it('removes the clone when a callback throws', async () => {
    const fail = (): never => {
      expect(readdirSync(tempDir)).toHaveLength(1)
      throw new Error('stop')
    }

    await expect(installSkillBatch([{ source: 'o/one' }, { source: 'o/one' }], { onSuccess: fail, onError: fail })).rejects.toThrow('stop')
    expect(existsSync(tempDir)).toBe(true)
    expect(readdirSync(tempDir)).toEqual([])
  })
})
