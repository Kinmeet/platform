import { defineEventHandler } from 'h3'
import { requirePermission } from '../../utils/auth/actor'
import { listHelloMessages, recordListView } from '../../utils/db/admin'
import { useDb } from '../../utils/db/env'

/** Say hello messages for the admin page, newest first. Behind the admin sign-in (#174). */
export default defineEventHandler(async (event) => {
  // Throws unless the admin middleware verified an Access token, so the list
  // is never served if the route is ever reached without it (Theo, #51).
  const { id: sub } = requirePermission(event, 'submissions.read')
  const db = useDb(event)
  // The view is recorded before anything is read, so a list is never served
  // unless its audit entry was written (Nadia, Ezra, #51).
  await recordListView(db, 'hello_messages', sub)
  return { messages: await listHelloMessages(db) }
})
