import { mountSuspended } from '@nuxt/test-utils/runtime'
import { DragDropProvider } from '@dnd-kit/vue'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import FormsResponsesBoard from '../../../app/components/forms/FormsResponsesBoard.vue'
import type { BoardColumn } from '../../../app/components/forms/FormsResponsesBoard.vue'

// The board's own drag handling (#387): what a drag start and end turn into, without a pointer.
// dnd-kit's provider is driven through its events; the page's handling of a drop is tested with
// the page (Theo, #403). Made-up responses only.

let wrappers: { unmount: () => void }[] = []
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

const card = (id: string, stage: string, number: number) => ({
  id,
  number,
  receivedAt: 1_800_000_000 + number,
  deleteAfter: 1_900_000_000,
  stage,
})
const columns: BoardColumn[] = [
  { key: 'new', name: 'New', count: 1, cards: [card('response-a', 'new', 1)] },
  { key: 'checking', name: 'Checking', count: 0, cards: [] },
  { key: 'declined', name: 'Not taken forward', count: 0, cards: [] },
]
// From New, a response can go to Checking only.
const targets = (from: string) => (from === 'new' ? ['checking'] : [])

async function board() {
  const wrapper = await mountSuspended(FormsResponsesBoard, {
    props: { columns, targets, current: null, at: String, day: String },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof board>>
async function drag(wrapper: Wrapper, to: string | null, canceled = false) {
  const provider = wrapper.findComponent(DragDropProvider)
  provider.vm.$emit('dragStart', { operation: { source: { id: 'response-a' } } })
  await nextTick()
  provider.vm.$emit('dragEnd', {
    operation: { source: { id: 'response-a' }, target: to === null ? null : { id: to } },
    canceled,
  })
  await nextTick()
}

describe('dragging a card on the board', () => {
  it('marks the stages the card can go to while it is dragged, and fades the rest', async () => {
    const wrapper = await board()
    wrapper.findComponent(DragDropProvider).vm.$emit('dragStart', {
      operation: { source: { id: 'response-a' } },
    })
    await nextTick()
    const props = wrapper
      .findAllComponents({ name: 'FormsResponsesBoardColumn' })
      .map((c) => [c.props('takes'), c.props('faded')])
    expect(props).toEqual([
      [false, false],
      [true, false],
      [false, true],
    ])
  })

  it('asks the page to move the card when it is dropped on a stage it can go to', async () => {
    const wrapper = await board()
    await drag(wrapper, 'checking')
    expect(wrapper.emitted('drop')).toEqual([['response-a', 'checking']])
  })

  it('does nothing when the drag is cancelled', async () => {
    const wrapper = await board()
    await drag(wrapper, 'checking', true)
    expect(wrapper.emitted('drop')).toBeUndefined()
  })

  it('does nothing when the card is dropped back on its own stage or outside every column', async () => {
    const wrapper = await board()
    await drag(wrapper, 'new')
    await drag(wrapper, null)
    expect(wrapper.emitted('drop')).toBeUndefined()
  })

  it('does nothing when the card is dropped on a stage it cannot go to', async () => {
    const wrapper = await board()
    await drag(wrapper, 'declined')
    expect(wrapper.emitted('drop')).toBeUndefined()
    // And the columns go back to normal once the drag is over.
    const faded = wrapper
      .findAllComponents({ name: 'FormsResponsesBoardColumn' })
      .map((c) => c.props('faded'))
    expect(faded).toEqual([false, false, false])
  })
})
