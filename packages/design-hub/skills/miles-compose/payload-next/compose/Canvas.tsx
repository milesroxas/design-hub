'use client'

import { Component, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { drawPage, listOptions, listPages, readMedia, readPage, searchMedia } from './actions'
import { lineAt, pictureAt, spotAt, wordsAt } from './hits'
import { handOut, lend } from './lend'
import { markBlocks } from './mark-blocks'
import {
  type AskMessage,
  type Data,
  type FromComposer,
  type OverMessage,
  PAGE,
  type PageMessage,
  type SiteList,
} from './types'
import './compose.css'

/** Only a composer on this computer is told anything. */
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

/** Composing shows the page at rest: an entrance would replay over each block that moves. */
if (typeof window !== 'undefined' && !new URLSearchParams(window.location.search).has('preview')) {
  const matchMedia = window.matchMedia.bind(window)
  window.matchMedia = (query) =>
    matchMedia(/prefers-reduced-motion:\s*reduce/.test(query) ? 'all' : query)
}

const KEYS = ['altKey', 'ctrlKey', 'key', 'metaKey', 'shiftKey'] as const

const answer = (message: AskMessage): Promise<unknown> => {
  switch (message.what) {
    case 'pages':
      return listPages()
    case 'page':
      return readPage(message.with)
    case 'media':
      return searchMedia(message.with)
    case 'mediaById':
      return readMedia(message.with)
    case 'options':
      return listOptions(message.with)
  }
}

/** Short: a failed query carries the whole query in its message. */
const reasonOf = (cause: unknown) =>
  (cause instanceof Error ? cause.message : String(cause)).slice(0, 300)

/** The files the composer lent, each as the media document the CMS would have for it. */
const lendFiles = (value: unknown, files: Map<string, object>): unknown => {
  if (Array.isArray(value)) return value.map((item) => lendFiles(item, files))
  if (!value || typeof value !== 'object') return value
  if ('file' in value && typeof value.file === 'string') {
    const file = files.get(value.file)
    return file ? { file } : null
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, lendFiles(item, files)]),
  )
}

/** A component that throws takes its own drawing down, not the canvas: the next one starts afresh. */
class Guard extends Component<{ children: ReactNode; onProblem: (error: string) => void }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(cause: unknown) {
    this.props.onProblem(reasonOf(cause))
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

type Drawn = { node: ReactNode; page: PageMessage }

type Props = { list: SiteList; media: string; preview: boolean }

export function Canvas({ list, media, preview }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLDivElement>(null)
  const [drawn, setDrawn] = useState<Drawn | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const picked = useRef<string | null>(null)
  const origin = useRef<string | null>(null)
  // Goes up when a drawing failed, so the next one gets a new guard.
  const [failures, setFailures] = useState(0)
  const failed = useRef(false)

  useEffect(() => {
    const files = new Map<string, object>()
    const send = (message: object) => {
      if (origin.current) window.parent.postMessage(message, origin.current)
    }
    let waiting: PageMessage | null = null
    let busy = false
    // One drawing at a time, always of the newest page: typing never queues up.
    const draw = async () => {
      if (busy) return
      busy = true
      while (waiting) {
        const page: PageMessage = waiting
        waiting = null
        try {
          const data = lendFiles(page.data, files) as Data
          const node = await drawPage(page.collection, page.id, data)
          if (failed.current) setFailures((count) => count + 1)
          failed.current = false
          setDrawn({ node, page })
        } catch (cause) {
          send({ type: 'problem', version: page.version, error: reasonOf(cause) })
        }
      }
      busy = false
    }
    const reply = async (message: AskMessage) => {
      const { ticket } = message
      try {
        send({ type: 'answer', ticket, value: await answer(message) })
      } catch (cause) {
        send({ type: 'answer', ticket, error: reasonOf(cause) })
      }
    }
    const showLine = (box: ReturnType<typeof lineAt>) => {
      if (!line.current) return
      line.current.hidden = !box
      if (box) Object.assign(line.current.style, box)
    }
    const over = ({ into, what, x, y }: OverMessage) => {
      if (!root.current) return
      const spot =
        what === 'block' ? spotAt(root.current, x, y, into) : pictureAt(root.current, x, y)
      showLine(spot && lineAt(root.current, spot))
      send({ type: 'spot', spot })
      // Near an edge the page scrolls on, so a block can go anywhere.
      const room = window.innerHeight / 8
      const by = y < room ? y - room : Math.max(0, y - window.innerHeight + room)
      if (by) window.scrollBy({ behavior: 'instant', top: by / 4 })
    }
    const onMessage = (event: MessageEvent<FromComposer>) => {
      if (event.source !== window.parent || !LOCAL.test(event.origin)) return
      origin.current = event.origin
      const message = event.data
      if (message.type === 'hello') send({ type: 'ready', ...list })
      else if (message.type === 'ask') void reply(message)
      else if (message.type === 'over') over(message)
      else if (message.type === 'out') showLine(null)
      else if (message.type === 'select') {
        picked.current = message.id
        setSelected(message.id)
      } else if (message.type === 'file') {
        files.set(message.name, lend(message, media))
      } else if (message.type === 'page') {
        waiting = message
        void draw()
      }
    }
    const onClick = (event: MouseEvent) => {
      if (preview) return
      event.preventDefault()
      event.stopPropagation()
      const target = event.target as Element
      const id = target.closest<HTMLElement>('[data-compose-id]')?.dataset.composeId ?? PAGE
      // The first click picks the block, the next one the words in it.
      const words = id === picked.current ? wordsAt(target) : undefined
      send({ type: 'select', id, words })
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab' || (preview && event.key !== 'Escape' && event.key !== 'p')) return
      event.preventDefault()
      event.stopPropagation()
      send({ type: 'key', ...Object.fromEntries(KEYS.map((key) => [key, event[key]])) })
    }
    window.addEventListener('message', onMessage)
    window.addEventListener('click', onClick, true)
    window.addEventListener('keydown', onKey, true)
    const stop = root.current && handOut(root.current)
    return () => {
      stop?.()
      window.removeEventListener('message', onMessage)
      window.removeEventListener('click', onClick, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [list, media, preview])

  useLayoutEffect(() => {
    if (!drawn || !root.current || !origin.current || failed.current) return
    const { collection, data, version } = drawn.page
    const marked = markBlocks(root.current, collection, data, list)
    window.parent.postMessage({ type: 'drawn', marked, version }, origin.current)
  }, [drawn, list])

  // `drawn` too: a new drawing has new elements to outline
  useLayoutEffect(() => {
    const hit = selected && root.current?.querySelector(`[data-compose-id="${selected}"]`)
    if (!hit || !drawn) return
    hit.setAttribute('data-compose-on', '')
    return () => hit.removeAttribute('data-compose-on')
  }, [selected, drawn])

  useEffect(() => {
    const hit = selected && root.current?.querySelector(`[data-compose-id="${selected}"]`)
    if (!hit) return
    const { bottom, top } = hit.getBoundingClientRect()
    if (bottom < 0 || top > window.innerHeight) hit.scrollIntoView({ block: 'center' })
  }, [selected])

  const onProblem = (error: string) => {
    failed.current = true
    const version = drawn?.page.version ?? 0
    window.parent.postMessage({ type: 'problem', error, version }, origin.current ?? '/')
  }

  return (
    <div data-compose={preview ? 'preview' : 'editing'} ref={root}>
      <Guard key={failures} onProblem={onProblem}>
        {drawn?.node}
      </Guard>
      <div data-compose-line hidden ref={line} />
    </div>
  )
}
