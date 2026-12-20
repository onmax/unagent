import type { NetlifyAsyncWorkloadsClient, NetlifySdk } from '../../_internal/netlify-types'
import type { QueueCapabilities, QueueSendOptions, QueueSendResult } from '../types/common'
import type { NetlifyQueueNamespace, NetlifyQueueProviderOptions, NetlifyQueueSendOptions, NetlifyQueueSendResult } from '../types/netlify'
import { netlifySendOptions, netlifySendResult } from '../../_internal/netlify-send'
import { QueueError } from '../errors'
import { BaseQueueAdapter } from './base'

export class NetlifyQueueAdapter extends BaseQueueAdapter {
  readonly provider = 'netlify' as const
  readonly supports: QueueCapabilities = { sendBatch: false }

  private event: string
  private sdk: NetlifySdk
  private client: NetlifyAsyncWorkloadsClient | NonNullable<NetlifyQueueProviderOptions['client']>

  constructor(provider: NetlifyQueueProviderOptions, sdk: NetlifySdk) {
    super()
    this.event = provider.event
    this.sdk = sdk
    this.client = provider.client || new sdk.AsyncWorkloadsClient({
      ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
      ...(provider.apiKey ? { apiKey: provider.apiKey } : {}),
    })
  }

  async send<T = unknown>(payload: T, options: QueueSendOptions = {}): Promise<QueueSendResult> {
    if (!this.client || typeof this.client.send !== 'function')
      throw new QueueError('@netlify/async-workloads AsyncWorkloadsClient.send is not available')

    const response = await this.client.send(this.event, netlifySendOptions(options, { data: payload }))
    return netlifySendResult(this.event, response, QueueError)
  }

  override get netlify(): NetlifyQueueNamespace {
    const client = this.client
    const sdk = this.sdk
    return {
      event: this.event,
      native: client,
      send: async (eventName: string, options: NetlifyQueueSendOptions = {}): Promise<NetlifyQueueSendResult> => {
        if (typeof client.send !== 'function')
          throw new QueueError('@netlify/async-workloads AsyncWorkloadsClient.send is not available')

        const response = await client.send(eventName, netlifySendOptions(options))
        return netlifySendResult(eventName, response, QueueError)
      },
      asyncWorkloadFn: sdk.asyncWorkloadFn as NetlifyQueueNamespace['asyncWorkloadFn'],
      ErrorDoNotRetry: sdk.ErrorDoNotRetry,
      ErrorRetryAfterDelay: sdk.ErrorRetryAfterDelay,
    }
  }
}
