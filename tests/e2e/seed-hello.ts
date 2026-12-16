// Seeds the signed-in end-to-end Worker's local D1 with made-up say hello messages, so the say
// hello page has people waiting, one past the week we promise, and messages already replied to.
// Answers and addresses are sealed with the made-up E2E_DATA_KEY, as the Worker would seal them.
// Run by playwright.config.ts after seed-directory.ts, local only. Prints the SQL.
import { dataKeyringFromEnv, seal } from '../../server/crypto/envelope'
import { addMonths } from '../../server/utils/retention'
import { addressPlace, answerPlace } from '../../server/forms/sealing'
import { E2E_DATA_KEY } from './signed-in'

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`
const now = Math.floor(Date.now() / 1000)
const DAY = 24 * 60 * 60
const ring = await dataKeyringFromEnv({ DATA_KEY: E2E_DATA_KEY })
if (!ring) throw new Error('the made-up data key was refused')

/** The say hello form and its version 2, as migrations 0011 and 0020 made them. */
export const HELLO_FORM = '16965810-dfdb-40b3-a137-a9cc2e79392b'
const HELLO_VERSION = '91f140f4-a3a7-4d83-b1c3-798286b3b0fb'

/** Made-up messages: who, how many days ago it came in, and how many days ago we replied. */
export const helloMessages: [name: string, days: number, replied: number | null, text: string][] = [
  [
    'Sample Otter',
    9,
    null,
    "Hi! Is there a meet anywhere near the coast, or are they all in cities for now?\n\nI've never been to anything like this before, so I'd like to know what a first meet is like. Thanks!",
  ],
  [
    'Test Kestrel',
    3,
    null,
    "My parent wants to know if they can come along to the first meet with me. I'm 15. Do they need to stay the whole time?",
  ],
  [
    'Example Moth',
    1,
    null,
    "I'd love to help run a local group. Where do I start? I've organised picnics for friends before but nothing bigger.",
  ],
  [
    'Sample Wren',
    14,
    12,
    'Do you have a Discord? A friend mentioned one but I could not find the link.',
  ],
  ['Test Badger', 18, 16, 'Are the meets free? I could not see a price anywhere.'],
  ['Example Heron', 26, 24, 'Just wanted to say thank you for setting this up. It means a lot.'],
]

const lines: string[] = []
let n = 0
for (const [name, days, replied, text] of helloMessages) {
  const id = `00000000-0000-4000-8000-0000000e${String(++n).padStart(4, '0')}`
  const received = now - days * DAY
  const repliedAt = replied === null ? null : now - replied * DAY
  const address = `${name.toLowerCase().replace(' ', '.')}@example.org`
  lines.push(
    `INSERT INTO forms_responses (id, submission_id, form_id, version_id, locale,
       address_ciphertext, stage, received_at, replied_at, delete_after)
     VALUES (${quote(id)}, ${quote(id)}, ${quote(HELLO_FORM)}, ${quote(HELLO_VERSION)}, 'en-GB',
       ${quote(await seal(ring, addressPlace(id), address))}, 'received', ${received},
       ${repliedAt ?? 'NULL'}, ${addMonths(repliedAt ?? received, 12)});`,
  )
  for (const [field, value, cls] of [
    ['call_name', name, 'personal'],
    ['message', text, 'free-text'],
  ] as const)
    lines.push(
      `INSERT INTO forms_answers (response_id, field_id, data_class, value)
       VALUES (${quote(id)}, ${quote(field)}, ${quote(cls)},
         ${quote(await seal(ring, answerPlace(id, field), JSON.stringify(value)))});`,
    )
  if (repliedAt !== null)
    lines.push(
      `INSERT INTO forms_moves (id, response_id, transition, from_stage, to_stage, reason, actor, at)
       VALUES (${quote(`${id.slice(0, -4)}f${id.slice(-3)}`)}, ${quote(id)}, '@replied',
         'received', 'received', NULL, 'e2e-seed', ${repliedAt});`,
    )
}
// Two replied to and deleted since, so the all-time count is more than the kept ones.
lines.push(
  `UPDATE forms_forms SET replied_count = 2 + (SELECT count(*) FROM forms_responses
     WHERE form_id = ${quote(HELLO_FORM)} AND replied_at IS NOT NULL)
   WHERE id = ${quote(HELLO_FORM)};`,
)
process.stdout.write(lines.join('\n') + '\n')
