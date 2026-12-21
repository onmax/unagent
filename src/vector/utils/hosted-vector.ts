import type { EmbeddingProvider, VectorDocument, VectorSearchOptions, VectorSearchResult } from '../types'
import { matchesFilter } from '../filter'
import { extractSnippet } from './extract-snippet'

interface EmbeddedVectorRecord {
  id: string
  values: number[]
  metadata: Record<string, any>
}

interface HostedVectorMatch {
  id: string
  score?: number
  metadata?: Record<string, any>
}

export async function indexEmbeddedVectors(
  docs: VectorDocument[],
  embed: EmbeddingProvider,
  upsert: (records: EmbeddedVectorRecord[]) => Promise<void>,
): Promise<{ count: number }> {
  if (docs.length === 0)
    return { count: 0 }

  const embeddings = await embed(docs.map(d => d.content))
  if (embeddings.length !== docs.length)
    throw new Error(`Embedding count mismatch: expected ${docs.length}, got ${embeddings.length}`)

  await upsert(docs.map((doc, i) => ({
    id: doc.id,
    values: embeddings[i]!,
    metadata: { ...doc.metadata, _content: doc.content },
  })))

  return { count: docs.length }
}

export async function searchEmbeddedVectors(
  query: string,
  options: VectorSearchOptions,
  embed: EmbeddingProvider,
  runQuery: (embedding: number[], topK: number) => Promise<{ matches?: HostedVectorMatch[] }>,
  defaultScore?: number,
): Promise<VectorSearchResult[]> {
  const { limit = 10, returnContent = false, returnMetadata = true, returnMeta = true, filter } = options
  const topK = filter ? limit * 4 : limit
  const [embedding] = await embed([query])
  if (!embedding)
    throw new Error('Failed to generate query embedding')

  const results = await runQuery(embedding, topK)

  let mapped = (results.matches || []).map((m) => {
    const { _content, ...rest } = m.metadata || {}
    const meta = Object.keys(rest).length > 0 ? rest : undefined
    const score = defaultScore !== undefined && typeof m.score !== 'number' ? defaultScore : m.score!
    const result: VectorSearchResult = { id: m.id, score: Math.max(0, Math.min(1, score)) }

    if (returnContent && _content) {
      const { snippet, highlights } = extractSnippet(_content, query)
      result.content = snippet
      if (returnMeta && highlights.length)
        result._meta = { ...result._meta, highlights }
    }

    if ((returnMetadata || filter) && meta)
      result.metadata = meta

    return result
  })

  if (filter)
    mapped = mapped.filter(r => matchesFilter(filter, r.metadata))

  if (!returnMetadata)
    mapped.forEach((r) => { delete r.metadata })

  return mapped.slice(0, limit)
}
