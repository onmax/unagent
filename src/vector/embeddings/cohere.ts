import type { EmbeddingConfig } from '../types'
import { dynamicImport } from '../../_internal/dynamic-import'
import { sdkEmbedding } from './ai-sdk'

export interface CohereEmbeddingOptions {
  model?: string
  apiKey?: string
  baseUrl?: string
}

export function cohere(options: CohereEmbeddingOptions = {}): EmbeddingConfig {
  const { model = 'embed-english-v3.0', apiKey, baseUrl } = options
  return sdkEmbedding(
    model,
    () => dynamicImport<typeof import('@ai-sdk/cohere')>('@ai-sdk/cohere'),
    ({ createCohere }) => createCohere({ apiKey, baseURL: baseUrl }).textEmbeddingModel(model),
  )
}
