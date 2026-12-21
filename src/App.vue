<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Mascot from './components/Mascot.vue'
import { mockReply } from './core/mock-reply'
import type { PingoDesktopState } from './env'

type Message = { id: number; role: 'assistant' | 'user'; text: string }
type Mood = 'idle' | 'thinking' | 'happy' | 'error'

const DRAG_THRESHOLD_PX = 5

const expanded = ref(true)
const muted = ref(false)
const draft = ref('')
const mood = ref<Mood>('idle')
const busy = ref(false)
const error = ref('')
const announcement = ref('')
const dragging = ref(false)
const messages = ref<Message[]>([
  { id: 0, role: 'assistant', text: 'Oi! Eu sou o Pingo. Ainda estou aprendendo. Quer conversar um pouco?' },
])

const history = ref<HTMLElement>()
const composer = ref<HTMLInputElement>()
const mascotButton = ref<HTMLButtonElement>()

let sequence = 1
let replyTimer: ReturnType<typeof setTimeout> | undefined
let moodTimer: ReturnType<typeof setTimeout> | undefined
let unsubscribeState: (() => void) | undefined

let activePointerId: number | null = null
let startScreenX = 0
let startScreenY = 0
let lastScreenX = 0
let lastScreenY = 0
let didDrag = false
let suppressNextClick = false
let pendingDx = 0
let pendingDy = 0
let dragFrameId: number | undefined

const mascotAriaLabel = computed(() => {
  const action = expanded.value ? 'Recolher Pingo' : 'Abrir Pingo'
  return muted.value ? `${action} (modo silencioso ativo)` : action
})

const statusText = computed(() =>
  muted.value ? 'Modo demonstração · local · silencioso' : 'Modo demonstração · local',
)

function announce(message: string) {
  announcement.value = ''
  void nextTick(() => {
    announcement.value = message
  })
}

function clearMoodTimer() {
  if (moodTimer) {
    clearTimeout(moodTimer)
    moodTimer = undefined
  }
}

function scheduleIdleMood() {
  clearMoodTimer()
  moodTimer = setTimeout(() => {
    moodTimer = undefined
    if (!busy.value && mood.value === 'happy') {
      mood.value = 'idle'
    }
  }, 1800)
}

function scrollToEnd() {
  void nextTick(() => {
    if (history.value) history.value.scrollTop = history.value.scrollHeight
  })
}

async function applyDesktopState(nextState: PingoDesktopState) {
  const wasExpanded = expanded.value
  const wasMuted = muted.value
  expanded.value = nextState.expanded
  muted.value = nextState.muted
  if (wasExpanded !== nextState.expanded) {
    await nextTick()
    if (nextState.expanded) {
      composer.value?.focus()
      scrollToEnd()
      announce('Conversa com Pingo aberta.')
    } else {
      mascotButton.value?.focus()
      announce('Conversa com Pingo recolhida.')
    }
  } else if (wasMuted !== nextState.muted) {
    announce(nextState.muted ? 'Modo silencioso ativado.' : 'Modo silencioso desativado.')
  }
}

async function setExpanded(next: boolean) {
  error.value = ''
  try {
    if (window.pingo) {
      const updated = await window.pingo.setExpanded(next)
      await applyDesktopState(updated)
    } else {
      await applyDesktopState({
        expanded: next,
        muted: muted.value,
        shortcut: '',
        shortcutActive: false,
      })
    }
    if (mood.value === 'error') mood.value = 'idle'
  } catch {
    error.value = 'Não consegui ajustar a janela.'
    mood.value = 'error'
  }
}

function toggle() {
  void setExpanded(!expanded.value)
}

async function toggleMuted() {
  const next = !muted.value
  error.value = ''
  try {
    if (window.pingo) {
      const updated = await window.pingo.setMuted(next)
      await applyDesktopState(updated)
    } else {
      muted.value = next
      announce(next ? 'Modo silencioso ativado.' : 'Modo silencioso desativado.')
    }
    if (mood.value === 'error') mood.value = 'idle'
  } catch {
    error.value = 'Não consegui alterar o modo silencioso.'
    mood.value = 'error'
  }
}

function flushDragMove() {
  dragFrameId = undefined
  if (pendingDx === 0 && pendingDy === 0) return
  const dx = pendingDx
  const dy = pendingDy
  pendingDx = 0
  pendingDy = 0
  void window.pingo?.moveBy(dx, dy).catch(() => {
    error.value = 'Não consegui mover a janela.'
    mood.value = 'error'
  })
}

function onMascotPointerDown(event: PointerEvent) {
  if (!window.pingo || event.button !== 0) return
  activePointerId = event.pointerId
  startScreenX = event.screenX
  startScreenY = event.screenY
  lastScreenX = event.screenX
  lastScreenY = event.screenY
  didDrag = false
  mascotButton.value?.setPointerCapture(event.pointerId)
}

function onMascotPointerMove(event: PointerEvent) {
  if (activePointerId !== event.pointerId) return
  const totalDx = event.screenX - startScreenX
  const totalDy = event.screenY - startScreenY
  if (!didDrag && Math.hypot(totalDx, totalDy) >= DRAG_THRESHOLD_PX) {
    didDrag = true
    dragging.value = true
  }
  if (!didDrag) return
  const stepDx = event.screenX - lastScreenX
  const stepDy = event.screenY - lastScreenY
  lastScreenX = event.screenX
  lastScreenY = event.screenY
  pendingDx += stepDx
  pendingDy += stepDy
  if (dragFrameId === undefined) {
    dragFrameId = requestAnimationFrame(flushDragMove)
  }
}

function finishPointerDrag(event: PointerEvent) {
  if (activePointerId !== event.pointerId) return
  if (mascotButton.value?.hasPointerCapture(event.pointerId)) {
    mascotButton.value.releasePointerCapture(event.pointerId)
  }
  if (dragFrameId !== undefined) {
    cancelAnimationFrame(dragFrameId)
    flushDragMove()
  }
  if (didDrag) {
    suppressNextClick = true
  }
  activePointerId = null
  didDrag = false
  dragging.value = false
}

function onMascotClick() {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  toggle()
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && expanded.value) {
    event.preventDefault()
    void setExpanded(false)
  }
}

function send() {
  const text = draft.value.trim()
  if (!text || busy.value) return
  error.value = ''
  clearMoodTimer()
  messages.value.push({ id: sequence++, role: 'user', text })
  draft.value = ''
  busy.value = true
  mood.value = 'thinking'
  scrollToEnd()
  replyTimer = setTimeout(() => {
    replyTimer = undefined
    messages.value.push({ id: sequence++, role: 'assistant', text: mockReply(text) })
    busy.value = false
    mood.value = 'happy'
    scrollToEnd()
    scheduleIdleMood()
  }, 420)
}

onMounted(async () => {
  window.addEventListener('keydown', onKeyDown)
  if (window.pingo) {
    unsubscribeState = window.pingo.onStateChange((state) => {
      void applyDesktopState(state)
    })
    try {
      const initial = await window.pingo.getState()
      expanded.value = initial.expanded
      muted.value = initial.muted
    } catch {
      // Preserva estado padrão local caso o estado inicial falhe
    }
  }
  if (expanded.value) {
    await nextTick()
    composer.value?.focus()
    scrollToEnd()
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  if (unsubscribeState) unsubscribeState()
  if (replyTimer) clearTimeout(replyTimer)
  clearMoodTimer()
  if (dragFrameId !== undefined) cancelAnimationFrame(dragFrameId)
})
</script>

<template>
  <main class="desktop" :class="{ 'desktop--compact': !expanded }">
    <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ announcement }}</div>
    <section v-if="expanded" class="panel" aria-label="Conversa com Pingo">
      <header class="panel__header drag">
        <div class="brand"><span class="brand__dot" aria-hidden="true"></span><strong>pingo.</strong></div>
        <div class="panel__actions no-drag">
          <button
            class="icon-button icon-button--mute"
            :class="{ 'icon-button--active': muted }"
            type="button"
            :aria-pressed="muted"
            :aria-label="muted ? 'Desativar modo silencioso' : 'Ativar modo silencioso'"
            :title="muted ? 'Modo silencioso ativo' : 'Ativar modo silencioso'"
            @click="toggleMuted"
          >
            <svg v-if="!muted" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            <svg v-else viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              <path d="M18.63 13A17.89 17.89 0 0 1 18 8" />
              <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
              <path d="M18 8a6 6 0 0 0-9.33-5" />
              <line x1="1" y1="1" x2="23" y2="23" />
            </svg>
          </button>
          <button
            class="icon-button"
            type="button"
            aria-label="Recolher conversa"
            title="Recolher conversa (Esc)"
            @click="toggle"
          >
            −
          </button>
        </div>
      </header>
      <div class="status" :class="{ 'status--muted': muted }">
        <span aria-hidden="true"></span>
        {{ statusText }}
      </div>
      <div ref="history" class="history" role="log" aria-live="polite" aria-label="Mensagens">
        <div v-for="message in messages" :key="message.id" class="message" :class="'message--' + message.role">
          <span class="message__author">{{ message.role === 'assistant' ? 'Pingo' : 'Você' }}</span>
          <p>{{ message.text }}</p>
        </div>
        <p v-if="busy" class="thinking" role="status">Pensando…</p>
      </div>
      <form class="composer" @submit.prevent="send">
        <input
          ref="composer"
          v-model="draft"
          maxlength="2000"
          placeholder="Fale com o Pingo…"
          aria-label="Sua mensagem"
          autocomplete="off"
        />
        <button type="submit" class="send" :disabled="!draft.trim() || busy">Enviar</button>
      </form>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <footer class="panel__footer">Nenhum dado é enviado à internet.</footer>
    </section>
    <button
      ref="mascotButton"
      class="mascot-button no-drag"
      :class="{ 'mascot-button--dragging': dragging }"
      type="button"
      :aria-label="mascotAriaLabel"
      :aria-expanded="expanded"
      :title="expanded ? 'Recolher Pingo (arraste para mover)' : 'Abrir Pingo (arraste para mover)'"
      @pointerdown="onMascotPointerDown"
      @pointermove="onMascotPointerMove"
      @pointerup="finishPointerDrag"
      @pointercancel="finishPointerDrag"
      @click="onMascotClick"
    >
      <Mascot :mood="mood" :muted="muted" />
    </button>
  </main>
</template>
