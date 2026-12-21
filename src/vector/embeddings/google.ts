import type { EmbeddingConfig } from '../types'
import { dynamicImport } from '../../_internal/dynamic-import'
import { sdkEmbedding } from './ai-sdk'

export interface GoogleEmbeddingOptions {
  model?: string
  apiKey?: string
  baseUrl?: string
}

export function google(options: GoogleEmbeddingOptions = {}): EmbeddingConfig {
  const { model = 'text-embedding-004', apiKey, baseUrl } = options
  return sdkEmbedding(
    model,
    () => dynamicImport<typeof import('@ai-sdk/google')>('@ai-sdk/google'),
    ({ createGoogleGenerativeAI }) => createGoogleGenerativeAI({ apiKey, baseURL: baseUrl }).textEmbeddingModel(model),
  )
}
