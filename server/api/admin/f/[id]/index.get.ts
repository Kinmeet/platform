import { defineEventHandler, getRouterParam } from 'h3'
import { secondApprovalReasons } from '../../../../../shared/forms/policy'
import { anotherApproverExists } from '../../../../forms/approvers'
import {
  findForm,
  liveVersion,
  problemsOf,
  sameSignInIds,
  workingVersion,
} from '../../../../forms/store'
import { refuse } from '../../../../forms/access'
import { requireAnyPermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'

/**
 * One form for the builder: its state, the live version, the draft or pending version, what
 * stops the working version being published, and the revision a save starts from (#173). Holds
 * admin-written text only. A first save after a publish must carry the live version's revision
 * (`saveDraft`), so `revision` is the working version's, else the live one's, else 0.
 *
 * Someone who reviews without editing (`forms.review`, #165) sees the live version and a version
 * waiting for approval, never a draft still being written, so they approve exactly the version
 * they were shown. `can` tells the screen which controls to offer; every route checks again.
 *
 * `approval` is set while a version waits for approval: why it needs a second person, and
 * whether this person is the only one who can approve (`alone`), in which case they may approve
 * their own version (the founder, 16 December 2026).
 */
export default defineEventHandler(async (event) => {
  const actor = requireAnyPermission(event, ['forms.edit', 'forms.review'])
  const editor = actor.permissions.has('forms.edit')
  const db = useDb(event)
  const form = await findForm(db, getRouterParam(event, 'id') ?? '')
  if (!form) refuse(404, 'not_found')
  const [live, found] = await Promise.all([liveVersion(db, form), workingVersion(db, form.id)])
  const working = editor || found?.state === 'pending' ? found : null
  if (!editor && !live && !working) refuse(404, 'not_found')
  const mayApprove = actor.permissions.has('forms.approve_second')
  const approval =
    working?.state === 'pending'
      ? {
          reasons: secondApprovalReasons(
            live && { definition: live.definition, settings: live.settings },
            working,
          ),
          alone:
            mayApprove && !(await anotherApproverExists(db, await sameSignInIds(db, actor.id))),
        }
      : null
  return {
    ok: true,
    form,
    live,
    working,
    revision: working?.editRevision ?? live?.editRevision ?? 0,
    problems: working ? problemsOf(working.definition, working.settings) : null,
    approval,
    can: {
      edit: editor,
      publish: actor.permissions.has('forms.publish'),
      approve: mayApprove,
    },
  }
})
