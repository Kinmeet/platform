import { defineEventHandler } from 'h3'
import { preflight } from '../../utils/oauth/http'

/** CORS preflight for a public client revoking from the browser. */
export default defineEventHandler((event) => preflight(event, 'POST'))
