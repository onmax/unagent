import { afterEach, describe, expect, it, vi } from 'vitest'

import { createQueue, QueueError, validateQueueConfig, verifyQStashSignature } from '../src/queue'

vi.mock('@upstash/qstash', () => {
  const verify = vi.fn(async () => true)
  class Receiver {
    verify = verify
    constructor(_opts: any) {}
  }
  return { Receiver, __verify: verify }
}, { virtual: true })

function getHeader(input: any, name: string): string | null {
  const headers = new Headers(input)
  return headers.get(name)
}

describe('queue/qstash provider', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sends messages via fetch with mapped headers', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ messageId: 'msg-1' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const queue = await createQueue({
      provider: {
        name: 'qstash',
        token: 'token',
        destination: 'https://example.com/webhook',
      },
    })

    const res = await queue.send({ ok: true }, { idempotencyKey: 'k', delaySeconds: 10 })
    expect(res.messageId).toBe('msg-1')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toBe(`https://qstash.upstash.io/v2/publish/${encodeURIComponent('https://example.com/webhook')}`)
    expect(getHeader((init as any).headers, 'authorization')).toBe('Bearer token')
    expect(getHeader((init as any).headers, 'upstash-deduplication-id')).toBe('k')
    expect(getHeader((init as any).headers, 'upstash-delay')).toBe('10s')
  })

  it('sends batches via /v2/batch', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([{ messageId: 'msg-1' }]), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const queue = await createQueue({
      provider: {
        name: 'qstash',
        token: 'token',
        destination: 'https://example.com/webhook',
      },
    })

    await queue.sendBatch?.([{ body: { a: 1 }, contentType: 'json' }], { delaySeconds: 5 })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toContain('/v2/batch')
    expect(getHeader((init as any).headers, 'authorization')).toBe('Bearer token')

    const body = JSON.parse((init as any).body)
    expect(body[0].destination).toBe('https://example.com/webhook')
    expect(body[0].headers['upstash-delay']).toBe('5s')
  })

  it('allows createQueue without destination for preflight checks', async () => {
    const queue = await createQueue({
      provider: {
        name: 'qstash',
        token: 'token',
      },
    })

    expect(queue.provider).toBe('qstash')
    expect(queue.qstash.destination).toBeUndefined()
  })

  it('throws structured config error when send is called without destination', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const queue = await createQueue({
      provider: {
        name: 'qstash',
        token: 'token',
      },
    })

    await expect(queue.send({ ok: true })).rejects.toMatchObject({
      name: 'QueueError',
      code: 'QSTASH_CONFIG_INVALID',
      provider: 'qstash',
      httpStatus: 400,
    })
  })

  it('throws structured config error when sendBatch is called without destination', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const queue = await createQueue({
      provider: {
        name: 'qstash',
        token: 'token',
      },
    })

    await expect(queue.sendBatch?.([{ body: { ok: true } }])).rejects.toMatchObject({
      name: 'QueueError',
      code: 'QSTASH_CONFIG_INVALID',
      provider: 'qstash',
      httpStatus: 400,
    })
  })

  it('returns structured publish diagnostics for upstream failures', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: 'unauthorized token' }), { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)

    const queue = await createQueue({
      provider: {
        name: 'qstash',
        token: 'token',
        destination: 'https://example.com/webhook',
      },
    })

    const failure = {
      code: 'QSTASH_AUTH_FAILED',
      provider: 'qstash',
      httpStatus: 401,
      upstreamError: 'unauthorized token',
    }
    const single = queue.send({ ok: true })
    await expect(single).rejects.toBeInstanceOf(QueueError)
    await expect(single).rejects.toMatchObject({
      ...failure,
      message: '[qstash] publish failed (401): unauthorized token',
      details: { status: 401, endpoint: `https://qstash.upstash.io/v2/publish/${encodeURIComponent('https://example.com/webhook')}` },
    })

    const batch = queue.sendBatch?.([{ body: { ok: true } }])
    await expect(batch).rejects.toBeInstanceOf(QueueError)
    await expect(batch).rejects.toMatchObject({
      ...failure,
      message: '[qstash] batch publish failed (401): unauthorized token',
      details: { status: 401, endpoint: 'https://qstash.upstash.io/v2/batch' },
    })
  })
})

describe('queue/qstash signature verify', () => {
  it('delegates to @upstash/qstash Receiver', async () => {
    const req = new Request('https://example.com/webhook', {
      method: 'POST',
      headers: {
        'Upstash-Signature': 'sig',
      },
    })

    const mod: any = await import('@upstash/qstash')
    const ok = await verifyQStashSignature(req, {
      currentSigningKey: 'cur',
      nextSigningKey: 'next',
      body: '{"ok":true}',
    })

    expect(ok).toBe(true)
    expect(mod.__verify).toHaveBeenCalledWith({ body: '{"ok":true}', signature: 'sig', url: 'https://example.com/webhook' })
  })
})

describe('queue/qstash validation', () => {
  it('returns warning when destination is omitted', () => {
    const preflight = validateQueueConfig({
      name: 'qstash',
      token: 'token',
    })
    expect(preflight.ok).toBe(true)
    expect(preflight.issues).toEqual([
      expect.objectContaining({
        code: 'QSTASH_DESTINATION_MISSING',
        severity: 'warning',
      }),
    ])
  })
})
