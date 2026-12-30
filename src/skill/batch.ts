import type { InstallSkillResult, SkillClones } from './install'
import { parseSource } from './_internal/source/parse'
import { getCloneKey, installSkillFromClones, removeClones } from './install'

export interface SkillSource {
  /** Remote URL (github, etc) or local path */
  source: string
  /** Specific skills to install, or undefined for all */
  skills?: string[]
  /** Display label for progress messages */
  label?: string
  /** Install mode: symlink for local, copy for remote */
  mode?: 'symlink' | 'copy'
}

export interface BatchInstallCallbacks {
  onStart?: (source: SkillSource) => void
  onSuccess?: (source: SkillSource, result: InstallSkillResult) => void
  onError?: (source: SkillSource, error: string) => void
}

export interface BatchInstallResultEntry {
  source: SkillSource
  result?: InstallSkillResult
  error?: string
}

export interface BatchInstallResult {
  results: BatchInstallResultEntry[]
  totalInstalled: number
  totalErrors: number
}

/**
 * Install skills from multiple sources with progress callbacks.
 * Sources that share a repository and ref share one clone.
 */
export async function installSkillBatch(sources: SkillSource[], callbacks?: BatchInstallCallbacks): Promise<BatchInstallResult> {
  const results: BatchInstallResultEntry[] = []
  let totalInstalled = 0
  let totalErrors = 0
  const clones: SkillClones = new Map()

  try {
    for (const [index, source] of sources.entries()) {
      callbacks?.onStart?.(source)

      try {
        const result = await installSkillFromClones({
          source: source.source,
          skills: source.skills,
          mode: source.mode ?? 'copy',
        }, clones)

        results.push({ source, result })
        totalInstalled += result.installed.length
        totalErrors += result.errors.length

        if (result.installed.length > 0)
          callbacks?.onSuccess?.(source, result)
        if (result.errors.length > 0)
          callbacks?.onError?.(source, result.errors.map(e => e.error).join(', '))
      }
      catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error)
        results.push({ source, error: msg })
        callbacks?.onError?.(source, msg)
        totalErrors++
      }

      const pending = sources.slice(index + 1).map(next => getCloneKey(parseSource(next.source)))
      removeClones(clones, pending)
    }
  }
  finally {
    removeClones(clones)
  }

  return { results, totalInstalled, totalErrors }
}
