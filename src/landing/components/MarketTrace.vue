<script setup lang="ts">
import { ref } from 'vue'

const samples = [0,2,1,4,3,7,5,6,3,4,2,7,8,13,10,12,11,17,18,15,16,12,14,9,10,8,11,10,14,13,19,17,20,18,24,23,28,25,27,26,30,32,29,31,27,28,24,25,23,27,31,29,33,32,36,34,38]
const active = ref(samples.length - 1)
const x = (i: number) => 22 + i * 10
const y = (i: number) => 345 - samples[i] * 6.5
const trace = samples.map((_, i) => x(i) + ',' + y(i)).join(' ')
function inspect(event: PointerEvent) {
  const box = (event.currentTarget as SVGElement).getBoundingClientRect()
  active.value = Math.max(0, Math.min(samples.length - 1, Math.round(((event.clientX - box.left) / box.width * 630 - 22) / 10)))
}
</script>
<template>
  <figure>
    <figcaption>今日估算收益 <small>示例数据</small></figcaption>
    <output>+{{ (samples[active] * 326 / 38).toFixed(2) }} <span>CNY</span></output>
    <svg viewBox="0 0 630 430" @pointermove="inspect" @pointerleave="active = samples.length - 1" aria-label="示例基金盘中估算收益走势">
      <defs>
        <linearGradient id="fill" x2="0" y2="1">
          <stop stop-color="#ff3e2e" stop-opacity=".48"/>
          <stop offset="1" stop-color="#ff3729" stop-opacity="0"/>
        </linearGradient>
        <pattern id="grid" width="56" height="51" x="22" y="39" patternUnits="userSpaceOnUse">
          <path d="M56 0H0V51" stroke="#ffffff21" fill="none"/>
        </pattern>
      </defs>
      <rect x="22" y="40" width="561" height="357" fill="url(#grid)"/>
      <polygon :points="trace + ' 582,398 22,398'" fill="url(#fill)"/>
      <g stroke="#ff6854">
        <path v-for="(_,i) in samples" :key="i" :d="'M'+x(i)+' 385v-'+(7+Math.abs(Math.sin(i*42))*33)" stroke-width="5" opacity=".25"/>
        <polyline :points="trace" fill="none" stroke-width="3.6" stroke-linejoin="round" class="curve" pathLength="1"/>
        <path :d="'M'+x(active)+' '+y(active)+'V396'" stroke-dasharray="4 5"/>
        <circle :cx="x(active)" :cy="y(active)" r="17" fill="#ff453548" class="pulse"/>
        <circle :cx="x(active)" :cy="y(active)" r="6" fill="white" stroke-width="3"/>
      </g>
      <g fill="#a99fa2" font-size="14">
        <text x="22" y="422">09:30</text><text x="262" y="422">11:30 / 13:00</text><text x="548" y="422">15:00</text>
      </g>
    </svg>
  </figure>
</template>
<style scoped>
figure{position:relative;margin:0;border:1px solid #ffdfdf1c;border-radius:22px;box-shadow:inset 0 1px #ffffff08,0 20px 55px #0003;background:radial-gradient(ellipse at 72% 61%,#fa35152a,transparent 64%)}
figcaption,output{position:absolute;left:3.5%;top:10%;pointer-events:none}
figcaption{font-size:14px;color:#d9ced0}
small{border:1px solid #ffffff38;padding:2px 6px;border-radius:5px;margin-left:6px}
output{top:18%;font:bold clamp(28px,4vw,58px) Arial;color:#ff584b;letter-spacing:-.03em}
span{font-size:14px;letter-spacing:0}
svg{display:block;width:100%;cursor:crosshair}
output{font-variant-numeric:tabular-nums}
@media(max-width:520px){
  figcaption,span{font-size:12px}
  figcaption{top:6%}
  output{top:17%;font-size:24px}
}
.curve{filter:drop-shadow(0 0 9px #ff3126);stroke-dasharray:1;animation:draw 1.4s ease-out}
.pulse{animation:glow 1.7s infinite alternate}
@keyframes draw{from{stroke-dashoffset:1}}
@keyframes glow{to{opacity:.18}}
</style>
