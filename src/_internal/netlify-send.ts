import type { JobsError } from '../jobs/errors'
import type { QueueError } from '../queue/errors'
import type { NetlifySendEventOptions, NetlifySendEventResult } from './netlify-types'

interface SendOptions extends NetlifySendEventOptions {
  delaySeconds?: number
}

function toNetlifyDelayUntil(options?: SendOptions): number | string | undefined {
  if (!options)
    return undefined
  if (options.delayUntil !== undefined)
    return options.delayUntil
  if (typeof options.delaySeconds === 'number')
    return Math.max(0, Math.round(options.delaySeconds * 1000))
  return undefined
}

export function netlifySendOptions(options: SendOptions, payload?: { data: unknown }): NetlifySendEventOptions {
  const delayUntil = toNetlifyDelayUntil(options)
  // Direct sends always pass data, even when undefined. The namespace can omit it.
  const data = payload ?? (options.data !== undefined ? { data: options.data } : {})
  return {
    ...data,
    ...(delayUntil !== undefined ? { delayUntil } : {}),
    ...(options.priority !== undefined ? { priority: options.priority } : {}),
  }
}

export function netlifySendResult(
  eventName: string,
  response: NetlifySendEventResult,
  ProviderError: typeof JobsError | typeof QueueError,
): { messageId: string, sendStatus: NetlifySendEventResult['sendStatus'] } {
  if (response.sendStatus === 'failed') {
    throw new ProviderError(`@netlify/async-workloads AsyncWorkloadsClient.send failed for event "${eventName}"`, {
      code: 'NETLIFY_SEND_FAILED',
      provider: 'netlify',
      upstreamError: response,
      details: {
        eventId: response.eventId,
        eventName,
        sendStatus: response.sendStatus,
      },
    })
  }
  return { messageId: response.eventId, sendStatus: response.sendStatus }
}
