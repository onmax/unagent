import * as nodeFs from 'node:fs/promises'
import { dirname, join, normalize } from 'pathe'

export interface FileStat {
  size: number
  isFile: boolean
  isDirectory: boolean
  mtime?: Date
}

function ensureLeadingSlash(path: string): string {
  return path.startsWith('/') ? path : `/${path}`
}

export interface VirtualFS {
  readFile: (path: string) => Promise<string>
  writeFile: (path: string, content: string) => Promise<void>
  exists: (path: string) => Promise<boolean>
  readdir: (path: string) => Promise<string[]>
  mkdir: (path: string, options?: { recursive?: boolean }) => Promise<void>
  rm: (path: string, options?: { recursive?: boolean }) => Promise<void>
  stat: (path: string) => Promise<FileStat>
}

// Maps a directory prefix ('/', '/src/') to the full paths one level below it.
// An entry never stays empty, and every ancestor of an entry is linked too.
type ChildIndex = Map<string, Set<string>>

function linkPath(children: ChildIndex, path: string): void {
  while (path) {
    const slash = path.lastIndexOf('/')
    const prefix = path.slice(0, slash + 1)
    const siblings = children.get(prefix)
    if (siblings) {
      siblings.add(path)
      return
    }
    children.set(prefix, new Set([path]))
    path = path.slice(0, slash)
  }
}

function unlinkPath(children: ChildIndex, paths: { has: (path: string) => boolean }, path: string): void {
  // '/' is reached only from '//x', where it stands for an empty name, not the root directory.
  while (path && !children.has(`${path}/`) && (path === '/' || !paths.has(path))) {
    const slash = path.lastIndexOf('/')
    const prefix = path.slice(0, slash + 1)
    const siblings = children.get(prefix)
    siblings?.delete(path)
    if (siblings?.size)
      return
    children.delete(prefix)
    path = path.slice(0, slash)
  }
}

export class InMemoryFS implements VirtualFS {
  private files = new Map<string, string>()
  private dirs = new Set<string>(['/'])
  // Separate indexes keep readdir listing names that hold files before empty directories.
  private fileChildren: ChildIndex = new Map()
  private dirChildren: ChildIndex = new Map()

  private normalizePath(path: string): string {
    return ensureLeadingSlash(path)
  }

  async readFile(path: string): Promise<string> {
    const p = this.normalizePath(path)
    const content = this.files.get(p)
    if (content === undefined)
      throw new Error(`ENOENT: no such file: ${p}`)
    return content
  }

  async writeFile(path: string, content: string): Promise<void> {
    const p = this.normalizePath(path)
    const dir = dirname(p)
    if (dir !== '/' && !this.dirs.has(dir))
      throw new Error(`ENOENT: no such directory: ${dir}`)
    if (!this.files.has(p))
      linkPath(this.fileChildren, p)
    this.files.set(p, content)
  }

  async exists(path: string): Promise<boolean> {
    const p = this.normalizePath(path)
    return this.files.has(p) || this.dirs.has(p)
  }

  async readdir(path: string): Promise<string[]> {
    const p = this.normalizePath(path)
    if (!this.dirs.has(p))
      throw new Error(`ENOENT: no such directory: ${p}`)

    const entries = new Set<string>()
    const prefix = p === '/' ? '/' : `${p}/`

    for (const children of [this.fileChildren, this.dirChildren]) {
      for (const child of children.get(prefix) ?? []) {
        const name = child.slice(prefix.length)
        if (name)
          entries.add(name)
      }
    }

    return [...entries]
  }

  private addDir(path: string): void {
    if (this.dirs.has(path))
      return
    this.dirs.add(path)
    if (path !== '/')
      linkPath(this.dirChildren, path)
  }

  async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    const p = this.normalizePath(path)
    if (this.dirs.has(p))
      return

    if (options?.recursive) {
      const parts = p.split('/').filter(Boolean)
      let current = ''
      for (const part of parts) {
        current += `/${part}`
        this.addDir(current)
      }
    }
    else {
      const parent = dirname(p)
      if (parent !== '/' && !this.dirs.has(parent))
        throw new Error(`ENOENT: no such directory: ${parent}`)
      this.addDir(p)
    }
  }

  async rm(path: string, options?: { recursive?: boolean }): Promise<void> {
    const p = this.normalizePath(path)

    if (this.files.delete(p)) {
      unlinkPath(this.fileChildren, this.files, p)
      return
    }

    if (!this.dirs.has(p))
      throw new Error(`ENOENT: no such file or directory: ${p}`)

    const prefix = p === '/' ? '/' : `${p}/`
    const hasChildren = this.fileChildren.has(prefix) || this.dirChildren.has(prefix)

    if (hasChildren && !options?.recursive)
      throw new Error(`ENOTEMPTY: directory not empty: ${p}`)

    this.dirs.delete(p)
    for (const [children, paths] of [[this.fileChildren, this.files], [this.dirChildren, this.dirs]] as const) {
      const pending = [prefix]
      for (const current of pending) {
        for (const child of children.get(current) ?? []) {
          paths.delete(child)
          pending.push(`${child}/`)
        }
        children.delete(current)
      }
      unlinkPath(children, paths, p)
    }
  }

  async stat(path: string): Promise<FileStat> {
    const p = this.normalizePath(path)
    if (this.files.has(p)) {
      return { size: this.files.get(p)!.length, isFile: true, isDirectory: false }
    }
    if (this.dirs.has(p)) {
      return { size: 0, isFile: false, isDirectory: true }
    }
    throw new Error(`ENOENT: no such file or directory: ${p}`)
  }
}

export class OverlayFS implements VirtualFS {
  private overlay: InMemoryFS
  private deleted = new Set<string>()

  constructor(private base: VirtualFS) {
    this.overlay = new InMemoryFS()
  }

  private normalizePath(path: string): string {
    return ensureLeadingSlash(path)
  }

  async readFile(path: string): Promise<string> {
    const p = this.normalizePath(path)
    if (this.deleted.has(p))
      throw new Error(`ENOENT: no such file: ${p}`)
    try {
      return await this.overlay.readFile(p)
    }
    catch {
      return await this.base.readFile(p)
    }
  }

  async writeFile(path: string, content: string): Promise<void> {
    const p = this.normalizePath(path)
    this.deleted.delete(p)
    const dir = dirname(p)
    if (dir !== '/') {
      try {
        await this.overlay.mkdir(dir, { recursive: true })
      }
      catch {}
    }
    await this.overlay.writeFile(p, content)
  }

  async exists(path: string): Promise<boolean> {
    const p = this.normalizePath(path)
    if (this.deleted.has(p))
      return false
    if (await this.overlay.exists(p))
      return true
    return await this.base.exists(p)
  }

  async readdir(path: string): Promise<string[]> {
    const p = this.normalizePath(path)
    const entries = new Set<string>()

    try {
      for (const e of await this.base.readdir(p))
        entries.add(e)
    }
    catch {}

    try {
      for (const e of await this.overlay.readdir(p))
        entries.add(e)
    }
    catch {}

    for (const deleted of this.deleted) {
      const prefix = p === '/' ? '/' : `${p}/`
      if (deleted.startsWith(prefix)) {
        const name = deleted.slice(prefix.length).split('/')[0]
        if (name && !deleted.slice(prefix.length).includes('/'))
          entries.delete(name)
      }
    }

    return [...entries]
  }

  async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    const p = this.normalizePath(path)
    this.deleted.delete(p)
    await this.overlay.mkdir(p, options)
  }

  async rm(path: string, options?: { recursive?: boolean }): Promise<void> {
    const p = this.normalizePath(path)
    try {
      await this.overlay.rm(p, options)
    }
    catch {}
    this.deleted.add(p)
    if (options?.recursive) {
      const prefix = p === '/' ? '/' : `${p}/`
      for (const deleted of [...this.deleted]) {
        if (deleted.startsWith(prefix))
          this.deleted.add(deleted)
      }
    }
  }

  async stat(path: string): Promise<FileStat> {
    const p = this.normalizePath(path)
    if (this.deleted.has(p))
      throw new Error(`ENOENT: no such file or directory: ${p}`)
    try {
      return await this.overlay.stat(p)
    }
    catch {
      return await this.base.stat(p)
    }
  }
}

export class RealFS implements VirtualFS {
  private normalizedBase: string

  constructor(private basePath: string = '/') {
    // Normalize once; treat '/' as a special case.
    const n = normalize(basePath)
    this.normalizedBase = n === '/' ? '/' : n.replace(/\/+$/, '')
  }

  private resolve(path: string): string {
    const resolved = normalize(join(this.basePath, path))
    // Prevent path traversal attacks
    if (this.normalizedBase !== '/' && resolved !== this.normalizedBase && !resolved.startsWith(`${this.normalizedBase}/`))
      throw new Error(`EACCES: path traversal not allowed: ${path}`)
    return resolved
  }

  async readFile(path: string): Promise<string> {
    return await nodeFs.readFile(this.resolve(path), 'utf-8')
  }

  async writeFile(path: string, content: string): Promise<void> {
    await nodeFs.writeFile(this.resolve(path), content, 'utf-8')
  }

  async exists(path: string): Promise<boolean> {
    try {
      await nodeFs.access(this.resolve(path))
      return true
    }
    catch {
      return false
    }
  }

  async readdir(path: string): Promise<string[]> {
    return await nodeFs.readdir(this.resolve(path))
  }

  async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    await nodeFs.mkdir(this.resolve(path), options)
  }

  async rm(path: string, options?: { recursive?: boolean }): Promise<void> {
    await nodeFs.rm(this.resolve(path), options)
  }

  async stat(path: string): Promise<FileStat> {
    const stats = await nodeFs.stat(this.resolve(path))
    return { size: stats.size, isFile: stats.isFile(), isDirectory: stats.isDirectory(), mtime: stats.mtime }
  }
}

export interface Storage {
  getItem: (key: string) => Promise<string | null> | string | null
  setItem: (key: string, value: string) => Promise<void> | void
  removeItem: (key: string) => Promise<void> | void
  getKeys: (base?: string) => Promise<string[]> | string[]
}

export function createFSFromStorage(storage: Storage): VirtualFS {
  const dirs = new Set<string>(['/'])

  return {
    async readFile(path) {
      const content = await storage.getItem(path)
      if (content === null)
        throw new Error(`ENOENT: no such file: ${path}`)
      return content
    },

    async writeFile(path, content) {
      const dir = dirname(path)
      if (dir !== '/')
        dirs.add(dir)
      await storage.setItem(path, content)
    },

    async exists(path) {
      if (dirs.has(path))
        return true
      const content = await storage.getItem(path)
      return content !== null
    },

    async readdir(path) {
      const keys = await storage.getKeys(path)
      const prefix = path === '/' ? '' : path
      const entries = new Set<string>()
      for (const key of keys) {
        if (key.startsWith(prefix)) {
          const relative = key.slice(prefix.length).replace(/^\//, '')
          const name = relative.split('/')[0]
          if (name)
            entries.add(name)
        }
      }
      return [...entries]
    },

    async mkdir(path, options) {
      if (options?.recursive) {
        const parts = path.split('/').filter(Boolean)
        let current = ''
        for (const part of parts) {
          current += `/${part}`
          dirs.add(current)
        }
      }
      else {
        dirs.add(path)
      }
    },

    async rm(path) {
      await storage.removeItem(path)
      dirs.delete(path)
    },

    async stat(path) {
      if (dirs.has(path))
        return { size: 0, isFile: false, isDirectory: true }
      const content = await storage.getItem(path)
      if (content === null)
        throw new Error(`ENOENT: no such file or directory: ${path}`)
      return { size: content.length, isFile: true, isDirectory: false }
    },
  }
}
