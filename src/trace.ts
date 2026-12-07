import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

/**
 * Startup trace: what Paneworks does with workspaces and panes, with timestamps, written to
 * <Tabby config folder>/paneworks/trace.log (on Windows %APPDATA%\tabby\paneworks\trace.log).
 * Restarted on every Tabby start and capped, so it stays small. Also on the console.
 */
const MAX_BYTES = 512 * 1024
const START = Date.now()

function traceFile(): string {
  const base = process.env.APPDATA ? path.join(process.env.APPDATA, 'tabby') : os.tmpdir()
  return path.join(base, 'paneworks', 'trace.log')
}

let file: string | null = null
let written = 0

function open(): string | null {
  if (file) return file
  try {
    const f = traceFile()
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, `Paneworks trace, Tabby started ${new Date(START).toISOString()}\n`)
    file = f
  } catch {
    file = null
  }
  return file
}

export function trace(message: string, data?: unknown): void {
  const ms = String(Date.now() - START).padStart(6)
  let line = `+${ms}ms ${message}`
  if (data !== undefined) {
    try {
      line += ' ' + JSON.stringify(data)
    } catch {
      line += ' [unserialisable]'
    }
  }
  console.log('[Paneworks]', line)
  const f = open()
  if (!f || written > MAX_BYTES) return
  try {
    fs.appendFileSync(f, line + '\n')
    written += line.length + 1
  } catch {
    // tracing must never break the plugin
  }
}

/** Short id for logs: first 8 characters. */
export const short = (id: string | undefined | null): string => (id ?? '-').slice(0, 8)
