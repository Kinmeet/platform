import { describe, expect, it } from 'vitest'
import { limitRequestBody } from '../../../../server/entry/body-limit'
import { bodyLimitFor } from '../../../../shared/routes'

const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'
/** A response to a stored form (ADR-0011): the route's cap is RESPONSE_BODY_CAP. */
const FORM = '/api/f/sample-form'
const FORM_LIMIT = 160 * 1024
const DRAFT_LIMIT = 3 * 256 * 1024 + 8 * 1024

function bytes(length: number): Uint8Array {
  return new Uint8Array(length).fill(0x61)
}

/** A body with no Content-Length, sent in pieces, as a chunked upload is. */
function chunked(sizes: number[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const size of sizes) controller.enqueue(bytes(size))
      controller.close()
    },
  })
}

function post(path: string, body: BodyInit, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}${path}`, { method: 'POST', body, headers })
}

async function refused(result: Request | Response): Promise<Response> {
  expect(result).toBeInstanceOf(Response)
  const response = result as Response
  expect(response.status).toBe(413)
  return response
}

describe('request body limits', () => {
  it('refuses a body whose Content-Length is over the route limit', async () => {
    // Only the header is over: the check must not need to read the body.
    const request = post(FORM, chunked([10]), { 'Content-Length': String(FORM_LIMIT + 1) })
    await refused(await limitRequestBody(request))
  })

  it('refuses an oversized chunked body as it arrives', async () => {
    const request = post(FORM, chunked([100 * 1024, 100 * 1024]))
    expect(request.headers.get('Content-Length')).toBeNull()
    await refused(await limitRequestBody(request))
  })

  it('refuses a body larger than its declared Content-Length claims', async () => {
    // Content-Length is never trusted: the bytes are counted as well.
    const limitFor = () => 10
    const request = post(FORM, chunked([8, 8]), { 'Content-Length': '5' })
    await refused(await limitRequestBody(request, limitFor))
  })

  it('drops a Content-Length that does not match the body passed on', async () => {
    const limitFor = () => 100
    const result = await limitRequestBody(
      post(FORM, chunked([8, 8]), { 'Content-Length': '5' }),
      limitFor,
    )
    expect(result).toBeInstanceOf(Request)
    expect((result as Request).headers.get('Content-Length')).toBeNull()
    expect((await (result as Request).arrayBuffer()).byteLength).toBe(16)
  })

  it('accepts a body of exactly the limit and passes it on unchanged', async () => {
    const body = bytes(FORM_LIMIT)
    const result = await limitRequestBody(post(FORM, chunked([80 * 1024, 80 * 1024])))
    expect(result).toBeInstanceOf(Request)
    const passed = new Uint8Array(await (result as Request).arrayBuffer())
    expect(passed).toEqual(body)
  })

  it('allows a draft save its own, larger limit', async () => {
    const path = '/api/admin/f/2568c14e-88bd-44c0-b3e2-ca7655c72fc4/draft'
    const put = (size: number) =>
      limitRequestBody(new Request(`${ORIGIN}${path}`, { method: 'PUT', body: bytes(size) }))
    expect(await put(DRAFT_LIMIT)).toBeInstanceOf(Request)
    await refused(await put(DRAFT_LIMIT + 1))
  })

  it('gives an unknown route only the small default limit', async () => {
    const accepted = await limitRequestBody(post('/no-such-route', bytes(1024)))
    expect(accepted).toBeInstanceOf(Request)
    await refused(await limitRequestBody(post('/no-such-route', bytes(1025))))
  })

  it('passes a request with no body straight through', async () => {
    const request = new Request(`${ORIGIN}/`)
    expect(await limitRequestBody(request)).toBe(request)
  })

  it('keeps the security headers on the 413 response', async () => {
    const response = await refused(await limitRequestBody(post(FORM, bytes(FORM_LIMIT + 1024))))
    expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'self'")
    expect(response.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'")
    expect(response.headers.get('Strict-Transport-Security')).toContain('preload')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.text()).toBe('')
  })
})

describe('bodyLimitFor', () => {
  it('gives a response to a stored form its cap, on POST only', () => {
    expect(bodyLimitFor('POST', FORM)).toBe(FORM_LIMIT)
    expect(bodyLimitFor('POST', `${FORM}/`)).toBe(FORM_LIMIT)
    expect(bodyLimitFor('GET', FORM)).toBe(0)
    expect(bodyLimitFor('POST', '/api/f/Not_A_Slug')).toBe(1024)
  })

  it('allows no body on GET or HEAD for other routes', () => {
    expect(bodyLimitFor('GET', '/')).toBe(0)
    expect(bodyLimitFor('HEAD', '/anything')).toBe(0)
  })

  it('allows a small body on other methods for other routes', () => {
    expect(bodyLimitFor('POST', '/anything')).toBe(1024)
  })

  it('has no limit left for the routes phase 4 removed', () => {
    expect(bodyLimitFor('POST', '/api/hello')).toBe(1024)
    expect(bodyLimitFor('POST', '/api/apply')).toBe(1024)
  })

  // The builder's draft save: only PUT, and only a form id.
  it('takes a draft only on its own route and method', () => {
    const id = '2568c14e-88bd-44c0-b3e2-ca7655c72fc4'
    expect(bodyLimitFor('PUT', `/api/admin/f/${id}/draft`)).toBe(DRAFT_LIMIT)
    expect(bodyLimitFor('put', `/api/admin/f/${id}/draft/`)).toBe(DRAFT_LIMIT)
    expect(bodyLimitFor('POST', `/api/admin/f/${id}/draft`)).toBe(1024)
    expect(bodyLimitFor('GET', `/api/admin/f/${id}/draft`)).toBe(0)
    expect(bodyLimitFor('PUT', '/api/admin/f/not-an-id/draft')).toBe(1024)
    expect(bodyLimitFor('PUT', `/api/admin/f/${id}/draft/more`)).toBe(1024)
  })
})
