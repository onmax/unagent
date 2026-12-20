import type { EmbeddingConfig, EmbeddingProvider, VectorDocument, VectorSearchOptions, VectorSearchResult } from '../types'
import type { CloudflareVectorNamespace, VectorizeIndexBinding } from '../types/cloudflare'
import { resolveEmbedding } from '../embeddings/resolve'
import { indexEmbeddedVectors, searchEmbeddedVectors } from '../utils/hosted-vector'
import { BaseVectorAdapter } from './base'

export async function createCloudflareVectorAdapter(binding: VectorizeIndexBinding, embeddings: EmbeddingConfig): Promise<CloudflareVectorAdapter> {
  const { embedder } = await resolveEmbedding(embeddings)
  return new CloudflareVectorAdapter(binding, embedder)
}

export class CloudflareVectorAdapter extends BaseVectorAdapter {
  readonly provider = 'cloudflare' as const
  readonly supports = {
    remove: true,
    clear: false,
    close: false,
    filter: true,
  }

  private binding: VectorizeIndexBinding
  private embedder: EmbeddingProvider

  constructor(binding: VectorizeIndexBinding, embedder: EmbeddingProvider) {
    super()
    this.binding = binding
    this.embedder = embedder
  }

  async index(docs: VectorDocument[]): Promise<{ count: number }> {
    return indexEmbeddedVectors(docs, texts => this.embedder(texts), vectors => this.binding.upsert(vectors))
  }

  async search(query: string, options: VectorSearchOptions = {}): Promise<VectorSearchResult[]> {
    return searchEmbeddedVectors(query, options, texts => this.embedder(texts), (embedding, topK) =>
      this.binding.query(embedding, { topK, returnValues: false, returnMetadata: true }))
  }

  override async remove(ids: string[]): Promise<{ count: number }> {
    await this.binding.deleteByIds(ids)
    return { count: ids.length }
  }

  override async close(): Promise<void> {
    // no-op
  }

  override get cloudflare(): CloudflareVectorNamespace {
    return { binding: this.binding }
  }
}
