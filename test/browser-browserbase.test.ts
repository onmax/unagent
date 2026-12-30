import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as loader from '../src/_internal/dynamic-import'
import { createBrowser } from '../src/browser'

const sessionsCreate = vi.fn()
const sessionsUpdate = vi.fn()
const connectOverCDP = vi.fn()

vi.mock('@browserbasehq/sdk', () => {
  return {
    default: class Browserbase {
      sessions = {
        create: sessionsCreate,
        update: sessionsUpdate,
      }

      constructor(_options?: Record<string, unknown>) {}
    },
  }
}, { virtual: true })

vi.mock('playwright', () => ({
  chromium: {
    connectOverCDP,
    launch: vi.fn(),
  },
}), { virtual: true })

describe('browser/browserbase provider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ['missing', /playwright load failed/],
    ['incompatible', /chromium.connectOverCDP is not available/],
  ] as const)('avoids creating a session when playwright is %s', async (mode, message) => {
    const load = loader.dynamicImport
    const spy = vi.spyOn(loader, 'dynamicImport').mockImplementation(async (name) => {
      if (name !== 'playwright')
        return load(name)
      if (mode === 'missing')
        throw new Error('module unavailable')
      return { chromium: { connectOverCDP: true } }
    })
    try {
      const client = await createBrowser({
        provider: { name: 'browserbase', apiKey: 'api-key', projectId: 'project-id' },
      })
      expect(spy).not.toHaveBeenCalled()
      await expect(client.newSession()).rejects.toThrow(message)
      expect(sessionsCreate).not.toHaveBeenCalled()
      expect(sessionsUpdate).not.toHaveBeenCalled()
      await client.close()
    }
    finally {
      spy.mockRestore()
    }
  })

  it.each([undefined, 'wss://browserbase.example/ws'])('releases the session if connection fails with URL %s', async (connectUrl) => {
    sessionsCreate.mockResolvedValue({ id: 'sess-3', connectUrl })
    connectOverCDP.mockRejectedValue(new Error('connection failed'))
    const client = await createBrowser({
      provider: { name: 'browserbase', apiKey: 'api-key', projectId: 'project-id' },
    })
    await expect(client.newSession()).rejects.toThrow(connectUrl ? 'connection failed' : 'missing connectUrl')
    await client.close()
    expect(sessionsUpdate).toHaveBeenCalledTimes(1)
    expect(sessionsUpdate).toHaveBeenCalledWith('sess-3', { projectId: 'project-id', status: 'REQUEST_RELEASE' })
  })

  it('creates a browserbase session and requests release on close', async () => {
    const page = {
      goto: vi.fn(async () => {}),
      click: vi.fn(async () => {}),
      fill: vi.fn(async () => {}),
      type: vi.fn(async () => {}),
      press: vi.fn(async () => {}),
      waitForSelector: vi.fn(async () => {}),
      url: vi.fn(() => 'https://example.com'),
      content: vi.fn(async () => '<html></html>'),
      screenshot: vi.fn(async () => new Uint8Array([1])),
      evaluate: vi.fn(async (fn: (...args: any[]) => unknown, ...args: any[]) => fn(...args)),
      close: vi.fn(async () => {}),
    }

    const context = {
      newPage: vi.fn(async () => page),
      pages: vi.fn(() => [page]),
      close: vi.fn(async () => {}),
    }

    const browser = {
      contexts: vi.fn(() => [context]),
      newContext: vi.fn(async () => context),
      close: vi.fn(async () => {}),
    }

    sessionsCreate.mockResolvedValue({
      id: 'sess-1',
      connectUrl: 'wss://browserbase.example/ws',
    })
    sessionsUpdate.mockResolvedValue({ ok: true })
    connectOverCDP.mockResolvedValue(browser)

    const client = await createBrowser({
      provider: {
        name: 'browserbase',
        apiKey: 'api-key',
        projectId: 'project-id',
      },
    })

    const session = await client.newSession()
    const browserPage = await session.newPage({ url: 'https://example.com' })

    const title = await browserPage.extract({
      kind: 'json',
      evaluate: () => ({ title: 'ok' }),
      schema: {
        type: 'object',
        properties: { title: { type: 'string' } },
        required: ['title'],
        additionalProperties: false,
      },
    })

    expect(title).toEqual({ title: 'ok' })
    expect(session.id).toBe('sess-1')
    expect(client.browserbase.activeSessionIds()).toContain('sess-1')

    await session.close()

    expect(sessionsUpdate).toHaveBeenCalledWith('sess-1', {
      projectId: 'project-id',
      status: 'REQUEST_RELEASE',
    })
    expect(client.browserbase.activeSessionIds()).not.toContain('sess-1')

    await client.close()
  })

  it('releases browserbase session when setup fails after session creation', async () => {
    const setupError = new Error('context setup failed')
    const browser = {
      contexts: vi.fn(() => []),
      newContext: vi.fn(async () => {
        throw setupError
      }),
      close: vi.fn(async () => {}),
    }

    sessionsCreate.mockResolvedValue({
      id: 'sess-2',
      connectUrl: 'wss://browserbase.example/ws',
    })
    sessionsUpdate.mockResolvedValue({ ok: true })
    connectOverCDP.mockResolvedValue(browser)

    const client = await createBrowser({
      provider: {
        name: 'browserbase',
        apiKey: 'api-key',
        projectId: 'project-id',
      },
    })

    await expect(client.newSession()).rejects.toBe(setupError)

    expect(browser.close).toHaveBeenCalled()
    expect(sessionsUpdate).toHaveBeenCalledWith('sess-2', {
      projectId: 'project-id',
      status: 'REQUEST_RELEASE',
    })
    expect(client.browserbase.activeSessionIds()).not.toContain('sess-2')

    await client.close()
  })
})
