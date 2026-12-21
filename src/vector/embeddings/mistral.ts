import type { EmbeddingConfig } from '../types'
import { dynamicImport } from '../../_internal/dynamic-import'
import { sdkEmbedding } from './ai-sdk'

export interface MistralEmbeddingOptions {
  model?: string
  apiKey?: string
  baseUrl?: string
}

export function mistral(options: MistralEmbeddingOptions = {}): EmbeddingConfig {
  const { model = 'mistral-embed', apiKey, baseUrl } = options
  return sdkEmbedding(
    model,
    () => dynamicImport<typeof import('@ai-sdk/mistral')>('@ai-sdk/mistral'),
    ({ createMistral }) => createMistral({ apiKey, baseURL: baseUrl }).textEmbeddingModel(model),
  )
}
