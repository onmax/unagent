import { describe, expect, it } from 'vitest'
import { createTaskRunner, TaskError } from '../src/task'

function createGatedRunner(getResult: (runs: number) => unknown) {
  const gate = Promise.withResolvers<void>()
  let runs = 0

  async function run() {
    runs++
    await gate.promise
    return { result: getResult(runs) }
  }

  const runner = createTaskRunner({ tasks: { t: { run } } })
  return { runner, gate, getRuns: () => runs }
}

function createParallelRunner() {
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let runs = 0

  async function run() {
    const index = runs++
    await gates[index].promise
    return { result: index }
  }

  const runner = createTaskRunner({ tasks: { t: { run } } })
  return { runner, gates, getRuns: () => runs }
}

describe('task runner', () => {
  it('dedup is stable across payload key order', async () => {
    const { runner, gate, getRuns } = createGatedRunner(runs => runs)

    const p1 = runner.runTask('t', { payload: { a: 1, b: 2 } })
    const p2 = runner.runTask('t', { payload: { b: 2, a: 1 } })

    expect(p1).toBe(p2)

    gate.resolve()
    await Promise.all([p1, p2])
    expect(getRuns()).toBe(1)
  })

  it('dedup key generation does not throw on circular payload', async () => {
    const { runner, gate, getRuns } = createGatedRunner(() => true)

    const payload: any = {}
    payload.self = payload

    const p = runner.runTask('t', { payload })
    gate.resolve()
    await p
    expect(getRuns()).toBe(1)
  })

  it('dedupeKey overrides computed key', async () => {
    const { runner, gate, getRuns } = createGatedRunner(() => true)

    const p1 = runner.runTask('t', { payload: { a: 1 }, dedupeKey: 'k' })
    const p2 = runner.runTask('t', { payload: { a: 2 }, dedupeKey: 'k' })

    expect(p1).toBe(p2)

    gate.resolve()
    await Promise.all([p1, p2])
    expect(getRuns()).toBe(1)
  })

  it('dedupe=false disables dedup', async () => {
    const { runner, gates, getRuns } = createParallelRunner()

    const p1 = runner.runTask('t', { payload: { a: 1 }, dedupe: false })
    const p2 = runner.runTask('t', { payload: { a: 1 }, dedupe: false })

    expect(p1).not.toBe(p2)

    gates[0].resolve()
    gates[1].resolve()
    await Promise.all([p1, p2])
    expect(getRuns()).toBe(2)
  })

  it('dedupeContext=true includes context in key', async () => {
    const { runner, gates, getRuns } = createParallelRunner()

    const p1 = runner.runTask('t', { payload: { a: 1 }, context: { reqId: 1 }, dedupeContext: true })
    const p2 = runner.runTask('t', { payload: { a: 1 }, context: { reqId: 2 }, dedupeContext: true })

    expect(p1).not.toBe(p2)

    gates[0].resolve()
    gates[1].resolve()
    await Promise.all([p1, p2])
    expect(getRuns()).toBe(2)
  })

  it('runCronTasks missing cron: throw by default, noop when configured', async () => {
    const runner = createTaskRunner({
      tasks: { t: { run: () => ({ result: true }) } },
      scheduledTasks: { '* * * * *': ['t'] },
    })

    expect(() => runner.runCronTasks('missing')).toThrow(TaskError)

    await expect(runner.runCronTasks('missing', { onMissing: 'noop' })).resolves.toEqual([])
  })
})
