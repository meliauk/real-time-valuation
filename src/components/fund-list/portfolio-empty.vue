<template>
  <div class="portfolio-empty">
    <svg width="172" height="120" viewBox="0 0 184 128" aria-hidden="true">
      <defs>
        <linearGradient id="folio-paper" x2="0.3" y2="1">
          <stop stop-color="#fff"/><stop offset="1" stop-color="#e8f0ff"/>
        </linearGradient>
        <linearGradient id="folio-blue" x2="0.9" y2="1">
          <stop stop-color="#7cbaff"/><stop offset="1" stop-color="#2455ed"/>
        </linearGradient>
      </defs>
      <ellipse cx="93" cy="109" rx="69" ry="8" fill="#527bf7" opacity=".11"/>
      <circle cx="91" cy="66" r="58" fill="#729dff" opacity=".1"/>
      <g transform="rotate(-13 80 60)">
        <rect x="39" y="22" width="84" height="80" rx="12" fill="#97baff"/>
        <rect x="40" y="21" width="84" height="80" rx="12" fill="#c6dcff"/>
      </g>
      <g transform="rotate(6 100 65)">
        <rect x="55" y="19" width="88" height="86" rx="12" fill="#9cbfff"/>
        <rect x="55" y="16" width="88" height="86" rx="12" fill="url(#folio-paper)" stroke="#c2d7ff"/>
        <path d="M69 30H95 M69 37H84" stroke="#b8cffb" stroke-width="4" stroke-linecap="round"/>
        <path d="M70 89V78H80V89M86 89V66H96V89M102 89V74H112V89M118 89V56H128V89" fill="#c6dcff"/>
        <path d="M69 68L90 51L105 60L128 37M117 37H128V48" fill="none" stroke="url(#folio-blue)" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
      <circle cx="136" cy="94" r="20" fill="url(#folio-blue)" stroke="#f5f9ff" stroke-width="3"/>
      <path d="M136 86V102M128 94H144" stroke="white" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M20 58L23 66L31 69L23 72L20 80L17 72L9 69L17 66ZM161 17L163 23L169 25L163 27L161 33L159 27L153 25L159 23Z" fill="#76abff"/>
      <circle cx="36" cy="26" r="4" fill="#65d9dc"/><circle cx="166" cy="59" r="3" fill="#b2c8ff"/>
    </svg>
    <strong>还没有关注的基金</strong>
    <p>搜索基金名称或代码，开始跟踪净值和收益</p>
    <button @click="$emit('add')"><span aria-hidden="true">＋</span> 添加基金</button>
  </div>
</template>
<script setup lang="ts">
defineEmits<{ add: [] }>()
</script>
<style scoped>
.portfolio-empty { text-align:center; display:flex; flex-direction:column; align-items:center; padding:clamp(24px,7vh,84px) 10px 28px; gap:10px }
strong { font-size:18px; color:var(--text-primary); margin-top:8px }
p { color:var(--text-muted); font-size:14px }
button { display:flex; gap:6px; align-items:center; font-size:15px; font-weight:600; padding:0 24px; height:44px; border-radius:10px; margin-top:13px; color:white; background:#285bec; box-shadow:0 4px 10px #254eed26; cursor:pointer }
button:hover { background:#194bd7 }
button span { font-size:20px }
@media(max-width:650px){.portfolio-empty{padding-top:clamp(10px,4vh,48px);gap:7px}svg{height:clamp(64px,12vh,108px)}strong{font-size:16px}p{font-size:12px}button{height:40px;font-size:14px}}
</style>
