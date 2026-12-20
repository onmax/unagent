import type { EmbeddingModel } from 'ai'
import type { EmbeddingConfig, EmbeddingProvider, ResolvedEmbedding } from '../types'
import { dynamicImport } from '../../_internal/dynamic-import'
import { getModelDimensions } from './model-info'

export function sdkEmbedding<T>(model: string, load: () => Promise<T>, createModel: (sdk: T) => EmbeddingModel): EmbeddingConfig {
  let cached: ResolvedEmbedding | null = null

  return {
    async resolve() {
      if (cached)
        return cached

      const sdk = await load()
      const { embed, embedMany } = await dynamicImport<typeof import('ai')>('ai')
      const embeddingModel = createModel(sdk)

      let dimensions = getModelDimensions(model)
      if (!dimensions) {
        const { embedding } = await embed({ model: embeddingModel, value: 'test' })
        dimensions = embedding.length
      }

      const embedder: EmbeddingProvider = async (texts) => {
        if (texts.length === 0)
          return []
        if (texts.length === 1) {
          const { embedding } = await embed({ model: embeddingModel, value: texts[0] })
          return [embedding]
        }
        const { embeddings } = await embedMany({ model: embeddingModel, values: texts })
        return embeddings
      }

      cached = { embedder, dimensions }
      return cached
    },
  }
}
