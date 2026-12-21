<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'
import Mascot from './components/Mascot.vue'
import { mockReply } from './core/mock-reply'

type Message = { id: number; role: 'assistant' | 'user'; text: string }
const expanded = ref(true)
const draft = ref('')
const mood = ref<'idle' | 'thinking' | 'happy'>('idle')
const busy = ref(false)
const error = ref('')
const messages = ref<Message[]>([
  { id: 0, role: 'assistant', text: 'Oi! Eu sou o Pingo. Ainda estou aprendendo. Quer conversar um pouco?' },
])
const history = ref<HTMLElement>()
const composer = ref<HTMLInputElement>()
let sequence = 1
let timer: ReturnType<typeof setTimeout> | undefined

async function toggle() {
  const next = !expanded.value
  error.value = ''
  try {
    await window.pingo?.setExpanded(next)
    expanded.value = next
    if (next) {
      await nextTick()
      composer.value?.focus()
      scrollToEnd()
    }
  } catch {
    error.value = 'Não consegui ajustar a janela.'
  }
}

function scrollToEnd() {
  void nextTick(() => {
    if (history.value) history.value.scrollTop = history.value.scrollHeight
  })
}

function send() {
  const text = draft.value.trim()
  if (!text || busy.value) return
  messages.value.push({ id: sequence++, role: 'user', text })
  draft.value = ''
  busy.value = true
  mood.value = 'thinking'
  scrollToEnd()
  timer = setTimeout(() => {
    messages.value.push({ id: sequence++, role: 'assistant', text: mockReply(text) })
    busy.value = false
    mood.value = 'happy'
    scrollToEnd()
  }, 420)
}
onBeforeUnmount(() => { if (timer) clearTimeout(timer) })
</script>

<template>
  <main class="desktop" :class="{ 'desktop--compact': !expanded }">
    <section v-if="expanded" class="panel" aria-label="Conversa com Pingo">
      <header class="panel__header drag">
        <div class="brand"><span class="brand__dot"></span><strong>pingo.</strong></div>
        <button class="icon-button no-drag" type="button" aria-label="Recolher conversa" @click="toggle">−</button>
      </header>
      <div class="status"><span></span> Modo demonstração · local</div>
      <div ref="history" class="history" role="log" aria-live="polite" aria-label="Mensagens">
        <div v-for="message in messages" :key="message.id" class="message" :class="'message--' + message.role">
          <span class="message__author">{{ message.role === 'assistant' ? 'Pingo' : 'Você' }}</span>
          <p>{{ message.text }}</p>
        </div>
        <p v-if="busy" class="thinking" role="status">Pensando…</p>
      </div>
      <form class="composer" @submit.prevent="send">
        <input ref="composer" v-model="draft" maxlength="2000" placeholder="Fale com o Pingo…" aria-label="Sua mensagem" autocomplete="off" />
        <button type="submit" class="send" :disabled="!draft.trim() || busy">Enviar</button>
      </form>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <footer class="panel__footer">Nenhum dado é enviado à internet.</footer>
    </section>
    <button class="mascot-button no-drag" type="button" :aria-label="expanded ? 'Recolher Pingo' : 'Abrir Pingo'" :aria-expanded="expanded" @click="toggle">
      <Mascot :mood="mood" />
    </button>
  </main>
</template>
