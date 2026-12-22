<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  content: string
  mediaMap?: Record<string, string>
}>()

interface Segment {
  type: 'text' | 'img'
  text: string
  name: string
  url: string
}
interface EventRow { label: string, icons: Segment[], friend: string }

function makeText(text: string): Segment {
  return { type: 'text', text, name: '', url: '' }
}
function makeImg(name: string, url: string): Segment {
  return { type: 'img', text: '', name, url }
}

function parseSegments(text: string): Segment[] {
  const out: Segment[] = []
  let last = 0
  let searchFrom = 0
  while (true) {
    const open = text.indexOf('![', searchFrom)
    if (open < 0)
      break
    const closeBracket = text.indexOf('](', open + 2)
    const endParen = closeBracket < 0 ? -1 : text.indexOf(')', closeBracket + 2)
    if (closeBracket < 0 || endParen < 0) {
      searchFrom = open + 2
      continue
    }
    const head = text.slice(open + 2, closeBracket)
    const name = parseAltWithSize(head)
    if (!name) {
      // 不是「名字 #Npx #Npx」形态的图片标记按普通文本放行，继续往后找。
      searchFrom = open + 2
      continue
    }
    if (open > last)
      out.push(makeText(text.slice(last, open)))
    out.push(makeImg(name, text.slice(closeBracket + 2, endParen).trim()))
    last = endParen + 1
    searchFrom = last
  }
  if (last < text.length)
    out.push(makeText(text.slice(last)))
  return out
}

/** 解析「名字 #64px #64px」形态的 alt；不合形态返回 null。无正则量词交换，杜绝回溯。 */
function parseAltWithSize(head: string): string | null {
  const firstIdx = head.indexOf('#')
  if (firstIdx < 0)
    return null
  const name = head.slice(0, firstIdx).trimEnd()
  if (!name)
    return null
  const tokens = head.slice(firstIdx).trim().split(/\s+/)
  if (tokens.length !== 2 || !/^#\d+px$/.test(tokens[0] || '') || !/^#\d+px$/.test(tokens[1] || ''))
    return null
  return name
}

function imgSrc(seg: Segment): string {
  if (/^https?:\/\//i.test(seg.url))
    return seg.url
  const local = props.mediaMap?.[seg.name]
  if (local?.startsWith('/game-config/'))
    return local
  if (/^\d+$/.test(seg.name))
    return `/game-config/seed_images_named/seed_images/${seg.name}.png`
  return ''
}

const parsed = computed(() => {
  const lines = String(props.content || '').split('\n')
  let title = ''
  let subtitle = ''
  const events: Array<EventRow & { body: Segment[], count: string }> = []
  for (const raw of lines) {
    const line = raw.trimEnd()
    if (line.startsWith('## ')) {
      title = line.slice(3).trim()
      continue
    }
    if (line.startsWith('> ')) {
      subtitle = line.slice(2).trim()
      continue
    }
    if (line.startsWith('- ')) {
      const rest = line.slice(2)
      const labelMatch = /^\*\*([^*]+)\*\*/.exec(rest)
      const plainHead = (rest.split('![')[0] || '').trim()
      const label = labelMatch ? (labelMatch[1] || plainHead) : plainHead
      const afterLabel = labelMatch ? rest.slice((labelMatch[0] || '').length) : rest
      const countMatch = /\s*×(\d+)/.exec(afterLabel)
      const count = countMatch ? `×${countMatch[1] || ''}` : ''
      const withoutCount = afterLabel.replace(/\s*×\d+/, '')
      const friend = withoutCount.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/·/g, '').trim()
      const icons = parseSegments(afterLabel).filter(s => s.type === 'img')
      events.push({ label, icons, friend, body: [], count })
      continue
    }
    if (line.trim() && events.length) {
      const lastEvent = events[events.length - 1]
      if (lastEvent)
        lastEvent.body.push(...parseSegments(line.trim()))
    }
  }
  return { title, subtitle, events }
})
</script>

<template>
  <div class="push-msg-card border border-[var(--surface-border)] rounded-xl bg-[var(--surface-1)] p-3 text-sm shadow-sm">
    <div class="mb-1 flex items-baseline justify-between gap-2">
      <span class="text-[var(--theme-text)] font-semibold">{{ parsed.title || '农场动态' }}</span>
    </div>
    <div class="mb-2 text-xs text-[var(--muted-text)]">
      {{ parsed.subtitle }}
    </div>
    <div class="space-y-2">
      <div v-for="(ev, i) in parsed.events" :key="i">
        <div class="flex flex-wrap items-center gap-1">
          <span class="text-[var(--theme-text)] font-medium">{{ ev.label }}</span>
          <template v-for="(seg, j) in ev.icons" :key="`i${j}`">
            <img v-if="imgSrc(seg)" :src="imgSrc(seg)" :alt="seg.name" class="inline-block h-4 w-4 align-middle" loading="lazy">
          </template>
          <span v-if="ev.count" class="text-[var(--muted-text)]">{{ ev.count }}</span>
          <span v-if="ev.friend" class="text-[var(--muted-text)]">· {{ ev.friend }}</span>
        </div>
        <div v-if="ev.body.length" class="mt-0.5 flex flex-wrap items-center gap-0.5 text-xs text-[var(--muted-text)] leading-5">
          <template v-for="(seg, j) in ev.body" :key="`b${j}`">
            <img v-if="seg.type === 'img' && imgSrc(seg)" :src="imgSrc(seg)" :alt="seg.name" class="inline-block h-4 w-4 align-middle" loading="lazy">
            <span v-else-if="seg.type === 'text'">{{ seg.text }}</span>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
