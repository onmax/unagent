import type { EmbeddingConfig } from '../types'
import { dynamicImport } from '../../_internal/dynamic-import'
import { sdkEmbedding } from './ai-sdk'

export interface OpenAIEmbeddingOptions {
  model?: string
  apiKey?: string
  baseUrl?: string
}

export function openai(options: OpenAIEmbeddingOptions = {}): EmbeddingConfig {
  const { model = 'text-embedding-3-small', apiKey, baseUrl } = options
  return sdkEmbedding(
    model,
    () => dynamicImport<typeof import('@ai-sdk/openai')>('@ai-sdk/openai'),
    ({ createOpenAI }) => createOpenAI({ apiKey, baseURL: baseUrl }).textEmbeddingModel(model),
  )
}
