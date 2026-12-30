type LogStream = 'stdout' | 'stderr'

/** Holds the log text a `waitForLog` call has not ruled out yet: new chunks and each stream's unfinished last line. */
export class LogScanner {
  private pending: Record<LogStream, string>

  constructor(private readonly regex: RegExp, stdout: string, stderr: string) {
    this.pending = { stdout, stderr }
  }

  append(stream: LogStream, chunk: string): void {
    this.pending[stream] += chunk
  }

  findMatchingLine(): string | undefined {
    for (const stream of ['stdout', 'stderr'] as const) {
      const lines = this.pending[stream].split('\n')
      for (const line of lines) {
        if (this.regex.test(line)) {
          return line
        }
      }
      this.pending[stream] = lines.at(-1)!
    }
    return undefined
  }
}
