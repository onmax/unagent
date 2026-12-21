import type { EmbeddingConfig, EmbeddingProvider, VectorDocument, VectorSearchOptions, VectorSearchResult } from '../types'
import type { PineconeIndexLike, PineconeNamespace } from '../types/pinecone'
import { resolveEmbedding } from '../embeddings/resolve'
import { indexEmbeddedVectors, searchEmbeddedVectors } from '../utils/hosted-vector'
import { BaseVectorAdapter } from './base'

export async function createPineconeAdapter(index: PineconeIndexLike, options: { embeddings: EmbeddingConfig, namespace?: string }): Promise<PineconeVectorAdapter> {
  const { embedder } = await resolveEmbedding(options.embeddings)
  return new PineconeVectorAdapter(index, embedder, options.namespace)
}

export class PineconeVectorAdapter extends BaseVectorAdapter {
  readonly provider = 'pinecone' as const
  readonly supports = {
    remove: true,
    clear: true,
    close: false,
    filter: true,
  }

  private indexClient: PineconeIndexLike
  private embedder: EmbeddingProvider
  private namespace?: string

  constructor(index: PineconeIndexLike, embedder: EmbeddingProvider, namespace?: string) {
    super()
    this.indexClient = index
    this.embedder = embedder
    this.namespace = namespace
  }

  async index(docs: VectorDocument[]): Promise<{ count: number }> {
    return indexEmbeddedVectors(docs, texts => this.embedder(texts), records => this.indexClient.upsert({ records, namespace: this.namespace }))
  }

  async search(query: string, options: VectorSearchOptions = {}): Promise<VectorSearchResult[]> {
    return searchEmbeddedVectors(query, options, texts => this.embedder(texts), (vector, topK) =>
      this.indexClient.query({ vector, topK, includeMetadata: true, namespace: this.namespace }), 0)
  }

  override async remove(ids: string[]): Promise<{ count: number }> {
    await this.indexClient.deleteMany({ ids, namespace: this.namespace })
    return { count: ids.length }
  }

  override async clear(): Promise<void> {
    await this.indexClient.deleteAll({ namespace: this.namespace })
  }

  override async close(): Promise<void> {
    // no-op
  }

  override get pinecone(): PineconeNamespace {
    return { index: this.indexClient, namespace: this.namespace }
  }
}
