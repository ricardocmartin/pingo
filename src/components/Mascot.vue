<script setup lang="ts">
defineProps<{
  mood: 'idle' | 'thinking' | 'happy' | 'error'
  muted?: boolean
}>()
</script>

<template>
  <span
    class="mascot"
    :class="['mascot--' + mood, { 'mascot--muted': muted }]"
    aria-hidden="true"
  >
    <span class="mascot__shine"></span>
    <span class="mascot__face">
      <span class="mascot__eyes"><i></i><i></i></span>
      <span class="mascot__mouth"></span>
    </span>
  </span>
</template>
