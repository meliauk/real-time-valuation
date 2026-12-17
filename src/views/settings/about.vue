<template>
  <SettingsLayout title="关于">
    <SettingsSection>
      <div class="about-info">
        <div class="about-row">
          <span>版本</span>
          <span class="about-value">v2.0.0</span>
        </div>
        <div class="about-row">
          <span>数据来源</span>
          <span class="about-value">天天基金 · 东方财富 · 新浪财经 · 腾讯</span>
        </div>
        <div class="about-row">
          <span>GitHub 源码</span>
          <a class="about-value about-link" href="https://github.com/L-newbie/real-time-valuation" target="_blank" rel="noopener noreferrer">
            https://github.com/L-newbie/real-time-valuation
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M7 17L17 7" />
              <path d="M7 7h10v10" />
            </svg>
          </a>
        </div>
      </div>
    </SettingsSection>

    <SettingsSection title="免责声明">
      <div class="about-disclaimer">
        <p>本应用提供的基金估值、股票行情、财经资讯等数据均来自公开第三方数据源，仅供学习研究参考，不构成任何投资建议。</p>
        <p>数据可能存在延迟或误差，请以官方披露为准。据此操作风险自负，本应用及作者不对因使用本应用产生的任何直接或间接损失承担责任。</p>
        <p>请遵守所在地区的相关法律法规，理性投资。</p>
      </div>
    </SettingsSection>
  </SettingsLayout>
</template>

<script setup lang="ts">
/** 关于页 - 从 settings.vue 拆出的关于分区，独立成二级栏目 */
import SettingsLayout from '@/components/shared/settings-layout.vue'
import SettingsSection from '@/views/settings/settings-section.vue'

</script>

<style scoped>
/* 关于信息 */
.about-info {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}
.about-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  font-size: var(--font-sm);
  color: var(--text-secondary);
  gap: var(--spacing-md);
}
.about-value {
  color: var(--text-muted);
  text-align: right;
  flex-shrink: 0;
}
.about-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--text-muted);
  text-decoration: none;
  transition: color var(--transition-fast);
}
.about-link:hover { color: var(--text-primary); }

/* 免责声明 */
.about-disclaimer {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}
.about-disclaimer p {
  margin: 0;
  font-size: var(--font-xs);
  color: var(--text-muted);
  line-height: 1.7;
}


.about-row { gap: 16px; align-items: baseline; }
.about-row > :first-child { flex: none; }
.about-row .about-value { min-width: 0; flex-shrink: 1; overflow-wrap: anywhere; }
.about-link svg { flex: none; }
</style>
