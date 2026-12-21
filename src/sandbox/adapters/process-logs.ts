import { SandboxError } from '../errors'

export abstract class ProcessLogs {
  private stdout = ''
  private stderr = ''
  private pump?: Promise<void>
  private done = false
  private error?: unknown
  private waiters = new Set<() => void>()

  protected abstract readLogs(): Promise<unknown>

  protected append(stream: 'stdout' | 'stderr', chunk: string): void {
    if (stream === 'stdout')
      this.stdout += chunk
    else
      this.stderr += chunk
    this.notify()
  }

  private notify(): void {
    for (const waiter of this.waiters)
      waiter()
  }

  private finish(error?: unknown): void {
    this.error = error
    this.done = true
    this.notify()
  }

  private start(): void {
    this.pump ??= this.readLogs().then(() => this.finish(), error => this.finish(error))
  }

  private async waitForLogEvent(timeoutMs: number): Promise<void> {
    if (timeoutMs <= 0 || this.done)
      return

    return new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout>
      const wake = (): void => {
        clearTimeout(timer)
        this.waiters.delete(wake)
        resolve()
      }
      timer = setTimeout(wake, timeoutMs)
      this.waiters.add(wake)
    })
  }

  async logs(): Promise<{ stdout: string, stderr: string }> {
    this.start()
    await this.waitForLogEvent(10)
    return { stdout: this.stdout, stderr: this.stderr }
  }

  async waitForLog(pattern: string | RegExp, timeout = 30_000): Promise<{ line: string }> {
    const startTime = Date.now()
    const regex = typeof pattern === 'string'
      ? new RegExp(pattern)
      : new RegExp(pattern.source, pattern.flags.replace(/g/g, ''))

    this.start()
    while (true) {
      const matchedLine = `${this.stdout}\n${this.stderr}`.split('\n').find(line => regex.test(line))
      if (matchedLine)
        return { line: matchedLine }
      if (this.error)
        throw this.error

      const remaining = timeout - (Date.now() - startTime)
      if (!(remaining > 0))
        throw new SandboxError(`Timeout waiting for log pattern: ${pattern}`, 'TIMEOUT')
      if (this.done)
        throw new SandboxError(`Process exited before log pattern was found: ${pattern}`, 'PROCESS_EXITED')

      await this.waitForLogEvent(Math.min(remaining, 200))
    }
  }
}
