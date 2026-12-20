import type { VectorConfigValidationIssue, VectorConfigValidationResult } from './types/common'
import type { VectorProviderOptions } from './types/index'
import type { PineconeProviderOptions } from './types/pinecone'
import type { SqliteVecProviderOptions } from './types/sqlite-vec'
import { canResolve } from '../_internal/resolve'

function sqliteVecValidation(provider: SqliteVecProviderOptions): VectorConfigValidationIssue[] {
  const issues: VectorConfigValidationIssue[] = []
  if (!provider.embeddings) {
    issues.push({
      code: 'SQLITE_VEC_EMBEDDINGS_REQUIRED',
      field: 'embeddings',
      severity: 'error',
      message: '[sqlite-vec] embeddings is required',
    })
  }

  const nodeSqlite = globalThis.process?.getBuiltinModule?.('node:sqlite') as unknown
  if (!nodeSqlite) {
    issues.push({
      code: 'SQLITE_VEC_RUNTIME_UNSUPPORTED',
      field: 'runtime',
      severity: 'error',
      message: '[sqlite-vec] node:sqlite runtime is required (Node.js >= 22.5)',
    })
  }

  if (!canResolve(import.meta, 'sqlite-vec')) {
    issues.push({
      code: 'SQLITE_VEC_PACKAGE_MISSING',
      field: 'package',
      severity: 'error',
      message: '[sqlite-vec] sqlite-vec package is required. Install it to use this provider.',
    })
  }

  return issues
}

function pineconeValidation(provider: PineconeProviderOptions): VectorConfigValidationIssue[] {
  const issues: VectorConfigValidationIssue[] = []
  if (!provider.embeddings) {
    issues.push({
      code: 'PINECONE_EMBEDDINGS_REQUIRED',
      field: 'embeddings',
      severity: 'error',
      message: '[pinecone] embeddings is required',
    })
  }
  if (!provider.apiKey && !process.env.PINECONE_API_KEY) {
    issues.push({
      code: 'PINECONE_API_KEY_REQUIRED',
      field: 'apiKey',
      severity: 'error',
      message: '[pinecone] apiKey is required',
    })
  }
  if (!provider.host && !provider.index) {
    issues.push({
      code: 'PINECONE_HOST_OR_INDEX_REQUIRED',
      field: 'host|index',
      severity: 'error',
      message: '[pinecone] host or index is required',
    })
  }
  return issues
}

export function validateVectorConfig(provider: VectorProviderOptions): VectorConfigValidationResult {
  const issues: VectorConfigValidationIssue[] = []

  if (provider.name === 'sqlite-vec')
    issues.push(...sqliteVecValidation(provider))

  if (provider.name === 'pinecone')
    issues.push(...pineconeValidation(provider))

  return {
    provider: provider.name,
    ok: issues.every(issue => issue.severity !== 'error'),
    issues,
  }
}
