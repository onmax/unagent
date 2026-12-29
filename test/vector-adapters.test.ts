import { describe, expect, it, vi } from 'vitest'
import { CloudflareVectorAdapter } from '../src/vector/adapters/cloudflare'
import { PgvectorAdapter } from '../src/vector/adapters/pgvector'
import { createSqliteVecAdapter, SqliteVecAdapter } from '../src/vector/adapters/sqlite-vec'
import { UpstashVectorAdapter } from '../src/vector/adapters/upstash'
import { NotSupportedError } from '../src/vector/errors'

describe('vector adapters', () => {
  it('cloudflare search respects filter and returnMetadata', async () => {
    const binding = {
      upsert: vi.fn(async () => {}),
      query: vi.fn(async () => ({
        matches: [
          { id: 'keep', score: 0.9, metadata: { category: 'keep', _content: 'hello world' } },
          { id: 'drop', score: 0.1, metadata: { category: 'drop', _content: 'bye world' } },
        ],
      })),
      insert: vi.fn(async () => {}),
      deleteByIds: vi.fn(async () => {}),
    }

    const embedder = vi.fn(async (texts: string[]) => texts.map(() => [0.1, 0.2]))
    const adapter = new CloudflareVectorAdapter(binding, embedder)

    const results = await adapter.search('hello', { filter: { category: 'keep' }, returnContent: true, returnMetadata: false })
    expect(results).toHaveLength(1)
    expect(results[0].id).toBe('keep')
    expect(results[0].metadata).toBeUndefined()
    expect(results[0].content).toContain('hello')
  })

  it('cloudflare clear throws NotSupportedError', async () => {
    const binding = {
      upsert: vi.fn(async () => {}),
      query: vi.fn(async () => ({ matches: [] })),
      insert: vi.fn(async () => {}),
      deleteByIds: vi.fn(async () => {}),
    }
    const embedder = vi.fn(async () => [])
    const adapter = new CloudflareVectorAdapter(binding, embedder)
    await expect(adapter.clear()).rejects.toBeInstanceOf(NotSupportedError)
  })

  it('upstash search respects filter and returnMetadata', async () => {
    const index = {
      upsert: vi.fn(async () => {}),
      query: vi.fn(async () => ([
        { id: 'keep', score: 0.7, metadata: { tag: 'keep', _content: 'alpha beta' } },
        { id: 'drop', score: 0.2, metadata: { tag: 'drop', _content: 'gamma delta' } },
      ])),
      delete: vi.fn(async () => {}),
      reset: vi.fn(async () => {}),
    }

    const adapter = new UpstashVectorAdapter(index, 'ns')
    const results = await adapter.search('alpha', { filter: { tag: 'keep' }, returnContent: true, returnMetadata: false })
    expect(results).toHaveLength(1)
    expect(results[0].id).toBe('keep')
    expect(results[0].metadata).toBeUndefined()
    expect(results[0].content).toContain('alpha')
  })

  it('pgvector index throws on embedding count mismatch', async () => {
    const pool = {
      query: vi.fn(async () => ({ rows: [] })),
      end: vi.fn(async () => {}),
    }
    const badEmbedder = vi.fn(async () => [[0.1, 0.2]])
    const adapter = new PgvectorAdapter(pool, 'vectors', 'cosine', badEmbedder)
    await expect(adapter.index([{ id: '1', content: 'a' }, { id: '2', content: 'b' }])).rejects.toThrow('Embedding count mismatch')
  })

  it('sqlite-vec index throws on vector dimension mismatch', async () => {
    const db = {
      exec: vi.fn(() => {}),
      prepare: vi.fn((_sql: string) => ({
        run: () => ({ lastInsertRowid: 1 }),
        get: () => undefined,
        all: () => [],
      })),
      close: vi.fn(() => {}),
    }

    const embedder = vi.fn(async () => [[0.1, 0.2]])
    const adapter = new SqliteVecAdapter(db, embedder, 3)
    await expect(adapter.index([{ id: '1', content: 'a' }])).rejects.toThrow('Vector dimension mismatch')
  })

  describe('sqlite-vec storage', () => {
    const docs = Array.from({ length: 1500 }, (_, i) => ({ id: `doc${i}`, content: `${i}` }))
    const ids = docs.map(doc => doc.id)

    async function setup() {
      const adapter = await createSqliteVecAdapter(undefined, {
        resolve: async () => ({ embedder: async texts => texts.map(text => [Number(text), 1]), dimensions: 2 }),
      })
      const { db } = adapter.sqliteVec
      const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
      return { adapter, db, count }
    }

    it('clear and remove free the emptied chunks', async () => {
      const { adapter, count } = await setup()
      await adapter.index(docs)
      const chunks = count('vectors_chunks')

      await adapter.clear()
      await adapter.index(docs)
      expect(count('vectors_chunks')).toBe(chunks)

      await adapter.remove(ids)
      await adapter.index(docs)
      expect(count('vectors_chunks')).toBe(chunks)
      expect((await adapter.search('7', { limit: 1 }))[0]!.id).toBe('doc7')
      await adapter.close()
    })

    it('clear frees dead chunks left by older sqlite-vec versions', async () => {
      const { adapter, db, count } = await setup()
      await adapter.index(docs)
      const chunks = count('vectors_chunks')
      // Same on-disk state as rows deleted before sqlite-vec 0.1.7: chunk kept, no row pointing to it.
      // Newer Node versions block writes to the internal tables unless defensive mode is off.
      ;(db as { enableDefensive?: (active: boolean) => void }).enableDefensive?.(false)
      db.exec('UPDATE vectors_chunks SET validity = zeroblob(length(validity)); DELETE FROM vectors_rowids; DELETE FROM vector_metadata')

      await adapter.clear()
      await adapter.index(docs)
      expect(count('vectors_chunks')).toBe(chunks)
      await adapter.close()
    })

    it('clear keeps vectors and metadata when it fails halfway', async () => {
      const { adapter, db, count } = await setup()
      await adapter.index(docs)
      db.exec(`CREATE TRIGGER fail BEFORE DELETE ON vector_metadata BEGIN SELECT RAISE(ABORT, 'interrupted'); END`)

      await expect(adapter.clear()).rejects.toThrow('interrupted')
      expect(count('vectors_rowids')).toBe(docs.length)
      expect(count('vector_metadata')).toBe(docs.length)
      await adapter.close()
    })
  })
})
