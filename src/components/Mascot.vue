<script setup lang="ts">
defineProps<{ mood: 'idle' | 'thinking' | 'happy' }>()
</script>

<template>
  <span class="mascot" :class="'mascot--' + mood" aria-hidden="true">
    <span class="mascot__shine"></span>
    <span class="mascot__face">
      <span class="mascot__eyes"><i></i><i></i></span>
      <span class="mascot__mouth"></span>
    </span>
  </span>
</template>
