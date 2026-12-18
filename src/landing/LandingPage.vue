<script setup lang="ts">
import { ref } from 'vue'
import MarketTrace from './components/MarketTrace.vue'
import './landing.css'

const cinema = ref<HTMLDialogElement>()
const film = ref<HTMLVideoElement>()
function play() {
  if (!film.value) return
  cinema.value?.showModal()
  const format = matchMedia('(orientation: portrait)').matches ? 'portrait' : 'wide'
  film.value.poster = '/landing/' + format + '.jpg'
  film.value.src = '/landing/' + format + '.mp4'
  film.value.play().catch(() => {})
}
const features = [
  ['盘中估值', '对照盘中估算与昨日净值，查看自选基金当天的变化。'],
  ['持仓收益', '录入持仓后，把今日收益、累计收益和收益率放在一起看。'],
  ['市场行情', '从基金看板切到指数、ETF 排行与市场资讯，了解当天的市场动向。'],
]
</script>
<template>
  <header class="wrap">
    <a class="brand" href="/"><img src="/favicon.svg" alt="" width="36">涨停了</a>
    <nav><a href="#features">产品功能</a><a href="#faq">常见问题</a><a href="https://github.com/meliauk/real-time-valuation">GitHub ↗</a></nav>
    <a class="outline" href="/#/">进入看板 ↗</a>
  </header>
  <main>
    <section class="wrap hero">
      <div>
        <div class="tag"><i></i> 基金实时估值看板</div>
        <h1>你的基金，<br><em>今天怎么样了？</em></h1>
        <p>盘中估算、持仓收益、市场行情，一屏看清。</p>
        <div class="actions">
          <a class="primary" href="/#/">立即体验　→</a>
          <button @click="play"><span>▶</span> 观看宣传片 <small>00:30</small></button>
        </div>
      </div>
      <MarketTrace />
    </section>
    <section id="features" class="wrap showcase">
      <div class="screens">
        <img src="/landing/1440.jpg" alt="电脑基金看板，示例数据" loading="lazy">
        <img src="/landing/390.jpg" alt="手机持仓列表，示例数据" loading="lazy">
        <small>产品界面 · 示例数据</small>
      </div>
      <div>
        <h2>手机、电脑，随时查看</h2>
        <article v-for="([title, body], i) in features" :key="title">
          <b>0{{ i+1 }}</b><h3>{{ title }}</h3><p>{{ body }}</p>
        </article>
      </div>
    </section>
    <section class="wrap faq" id="faq">
      <h2>常见问题</h2>
      <details><summary>盘中估算等于最终收益吗？</summary><p>盘中数据可能仅基于前十大持仓，无法覆盖全部持仓变化。确认收益时请核对基金公司披露的净值和所属日期。</p></details>
      <details><summary>行情从哪里来？</summary><p>看板汇集天天基金、东方财富等公开数据。来源更新频率和网络状况会影响展示时间。</p></details>
      <details><summary>第一次使用，如何添加基金？</summary><p>进入看板，搜索基金名称或代码，添加到自选。无需登录即可在本机使用。清理浏览器数据前请备份。</p></details>
    </section>
    <section class="end"><h2>今天的持仓，打开看看。</h2><a class="primary" href="/#/">进入基金看板　→</a></section>
  </main>
  <footer class="wrap"><strong>涨停了</strong><small>估算仅供参考，不构成投资建议。基金有风险，投资需谨慎。</small><a href="https://github.com/meliauk/real-time-valuation">GitHub ↗</a></footer>
  <dialog ref="cinema" aria-label="涨停了宣传片" @close="film?.pause()" @click.self="cinema?.close()">
    <button aria-label="关闭" @click="cinema?.close()">×</button>
    <video ref="film" controls playsinline preload="none"></video>
  </dialog>
</template>
