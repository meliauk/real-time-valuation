<template>
  <button type="button" class="fund-pin" :aria-pressed="pinned"
    :title="pinned ? '取消置顶' : '置顶基金'"
    :aria-label="(pinned ? '取消置顶 ' : '置顶 ') + name"
    @touchstart.stop @click.stop="emit('toggle')">
    <svg width="15" height="15" viewBox="0 0 24 24" stroke="currentColor"
      stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="none" aria-hidden="true">
      <path d="M8 3h8l-1 7 4 4v1H5v-1l4-4z" :fill="pinned ? 'currentColor' : 'none'"/>
      <path d="M12 15v6"/>
    </svg>
  </button>
</template>

<script setup lang="ts">
defineProps<{ pinned: boolean; name: string }>()
const emit = defineEmits<{ toggle: [] }>()
</script>

<style scoped>
.fund-pin {
  display:inline-grid;
  place-items:center;
  flex:none;
  width:26px;
  height:26px;
  margin-block:-3px;
  border-radius:6px;
  color:var(--text-muted);
  cursor:pointer;
}
.fund-pin:hover,.fund-pin[aria-pressed="true"] {
  color:var(--color-primary);
  background:color-mix(in srgb,currentColor 10%,transparent);
}
.fund-pin[aria-pressed="false"] svg {transform:rotate(35deg)}
</style>
