import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { git } from '../src/skill/_internal/git/_exec'

function askForCredentials(helper: string): string {
  const ask = '!printf "protocol=https\\nhost=example.invalid\\n\\n" | git credential fill'
  return git(['-c', 'credential.helper=', '-c', `credential.helper=${helper}`, '-c', `alias.ask=${ask}`, 'ask'])
}

describe('skill/git credentials', () => {
  beforeEach(() => {
    vi.stubEnv('GIT_TERMINAL_PROMPT', undefined)
    vi.stubEnv('GIT_ASKPASS', '')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('fails instead of prompting on the terminal', () => {
    expect(() => askForCredentials('')).toThrow('terminal prompts disabled')
  })

  it('still uses a credential helper', () => {
    expect(askForCredentials('!echo username=me; echo password=token; :')).toContain('password=token')
  })

  it('keeps an explicit GIT_TERMINAL_PROMPT', () => {
    vi.stubEnv('GIT_TERMINAL_PROMPT', '1')
    expect(git(['-c', 'alias.show-prompt=!echo $GIT_TERMINAL_PROMPT', 'show-prompt'])).toBe('1')
  })
})
