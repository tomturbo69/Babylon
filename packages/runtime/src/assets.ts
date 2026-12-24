/** Error thrown when an asset cannot be fetched or does not compile. `diagnostics` is set for HTTP 422 compiler failures. */
export class AssetError extends Error {
  constructor(message: string, readonly path: string, readonly status: number, readonly diagnostics: { line: number; column: number; message: string }[] = []) {
    super(message)
    this.name = 'AssetError'
  }
}

/** Resolves project paths against a base URL (`project://.../asset/<rev>/` in the editor, `game/` in a build). */
export class AssetSource {
  readonly base: string
  private readonly versions = new Map<string, number>()
  private readonly jsonCache = new Map<string, Promise<unknown>>()

  /** `builtScripts`: the base is an exported game, where `X.ts` is published as `X.ts.js` because web hosts serve .ts as video. */
  constructor(base: string, private readonly options: { builtScripts?: boolean } = {}) { this.base = base.endsWith('/') ? base : base + '/' }

  url(path: string): string {
    const version = this.versions.get(path)
    const suffix = this.options.builtScripts && path.endsWith('.ts') ? '.js' : ''
    return this.base + path.split('/').map(encodeURIComponent).join('/') + suffix + (version ? `?v=${version}` : '')
  }

  async fetch(path: string): Promise<Response> {
    let response: Response
    try { response = await fetch(this.url(path)) } catch (e) { throw new AssetError(`Could not load ${path}: ${(e as Error).message}`, path, 0) }
    if (response.ok) return response
    if (response.status === 422) {
      const diagnostics = await response.json().catch(() => []) as { line: number; column: number; message: string }[]
      const first = diagnostics[0]
      throw new AssetError(first ? `${path}:${first.line}:${first.column} ${first.message}` : `${path} failed to compile`, path, 422, diagnostics)
    }
    throw new AssetError(`Could not load ${path} (HTTP ${response.status})`, path, response.status)
  }

  /** Parsed JSON, cached until invalidated. Callers must not mutate the result. */
  json<T>(path: string): Promise<T> {
    let pending = this.jsonCache.get(path)
    if (!pending) {
      const request = this.fetch(path).then(r => r.json())
      pending = request
      this.jsonCache.set(path, request)
      request.catch(() => { if (this.jsonCache.get(path) === request) this.jsonCache.delete(path) })
    }
    return pending as Promise<T>
  }

  /** Drops cached data and changes the asset's URL so browser and engine caches miss. */
  invalidate(path: string): void {
    this.jsonCache.delete(path)
    this.versions.set(path, (this.versions.get(path) ?? 0) + 1)
  }
}
