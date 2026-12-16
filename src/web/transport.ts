// One session per desktop window. Keep the token out of the UI's project state.
let session = ''

export type DesktopSettings = Readonly<{native: boolean; background: boolean}>

// Migrated feature operations validate their own response. Legacy modules
// still call api directly until their operations have typed interfaces.
export async function api(path: `/api/${string}`, data?: unknown, signal?: AbortSignal): Promise<unknown> {
  if (!path.startsWith('/api/')) throw Error('Expected a local application request')
  const request: RequestInit = {
    method: data === undefined ? 'GET' : 'POST',
    headers: {'X-Harness': '1', 'X-Session': session, 'Content-Type': 'application/json'}
  }
  if (data !== undefined) request.body = JSON.stringify(data)
  if (signal) request.signal = signal

  const response = await fetch(path, request)
  const text = await response.text()
  let result: unknown
  try {
    result = JSON.parse(text)
  } catch {
    // File pickers and plain HTTP failures may return text.
    result = text
  }
  if (!response.ok) {
    if (result && typeof result === 'object' && 'error' in result &&
        typeof result.error === 'string' && result.error) {
      throw Error(result.error)
    }
    throw Error(text || 'Request failed')
  }
  return result
}

async function settings(background?: boolean): Promise<DesktopSettings> {
  const change = background === undefined ? undefined : {action: 'background', background}
  const result = await api('/api/session', change)
  if (!result || typeof result !== 'object' ||
      !('session' in result) || typeof result.session !== 'string' || !result.session ||
      !('native' in result) || typeof result.native !== 'boolean' ||
      !('background' in result) || typeof result.background !== 'boolean' ||
      (change && result.session !== session)) {
    throw Error('Invalid desktop session. Restart Harness.')
  }
  session = result.session
  return {native: result.native, background: result.background}
}

export function openSession(): Promise<DesktopSettings> {
  return settings()
}

export function setBackground(enabled: boolean): Promise<DesktopSettings> {
  return settings(enabled)
}
