export function resolveModule(meta: ImportMeta, moduleName: string): string {
  try {
    const resolve = globalThis.require?.resolve
    if (resolve)
      return resolve(moduleName)
  }
  catch {
    // The dependency may only expose an ESM entry.
  }

  const resolve = meta.resolve
  return resolve(moduleName)
}

export function canResolve(meta: ImportMeta, moduleName: string): boolean {
  try {
    resolveModule(meta, moduleName)
    return true
  }
  catch {
    return false
  }
}
