/**
 * 路由配置 - 单页应用路由定义
 */

import { createRouter, createWebHashHistory } from 'vue-router'
import { loadFundDetailView } from '@/modules/fund/prefetch-fund-detail'

// 两个首屏共用列表、搜索和资产组件，避免挂载后再串行请求整组依赖。
import { DESKTOP_QUERY } from '@/composables/use-breakpoint'
import Home from '@/views/home.vue'
import PcHome from '@/views/pcHome.vue'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: '/',
      name: 'Home',
      component: Home,
    },
    {
      path: '/pc',
      name: 'PC',
      component: PcHome,
    },
    {
      path: '/charity',
      name: 'Charity',
      component: () => import('@/views/charity.vue'),
    },
    {
      path: '/market',
      name: 'Market',
      component: () => import('@/views/stock-news-hub.vue'),
    },
    {
      path: '/news/detail',
      name: 'NewsDetail',
      component: () => import('@/views/market-news.vue'),
    },
    {
      path: '/mine',
      name: 'Mine',
      component: () => import('@/views/mine.vue'),
    },
    {
      path: '/login',
      name: 'Login',
      component: () => import('@/views/login.vue'),
    },
    {
      path: '/register',
      name: 'Register',
      component: () => import('@/views/register.vue'),
    },
    {
      path: '/settings',
      name: 'Settings',
      component: () => import('@/views/settings.vue'),
    },
    {
      path: '/settings/appearance',
      name: 'SettingsAppearance',
      component: () => import('@/views/settings/appearance.vue'),
    },
    {
      path: '/settings/fund',
      name: 'SettingsFund',
      component: () => import('@/views/settings/fund-settings.vue'),
    },
    {
      path: '/settings/stock',
      name: 'SettingsStock',
      component: () => import('@/views/settings/stock-settings.vue'),
    },
    {
      path: '/settings/news',
      name: 'SettingsNews',
      component: () => import('@/views/settings/news-settings.vue'),
    },
    {
      path: '/settings/sector',
      name: 'SettingsSector',
      component: () => import('@/views/settings/sector-settings.vue'),
    },
    {
      path: '/settings/data',
      name: 'DataManagement',
      component: () => import('@/views/settings/data-management.vue'),
    },
    {
      path: '/settings/about',
      name: 'About',
      component: () => import('@/views/settings/about.vue'),
    },
    {
      path: '/settings/indices',
      name: 'IndicesSettings',
      component: () => import('@/views/settings/indices-settings.vue'),
    },
    {
      path: '/manage',
      name: 'Manage',
      component: () => import('@/views/manage.vue'),
    },
    {
      path: '/fund/:code',
      name: 'FundDetail',
      // 走共享加载器：与首屏空闲预热/列表悬停预热同一份动态 import（见 prefetch-fund-detail），
      // 预热命中时懒加载即时 resolve，避免"第一次点详情没反应"。
      component: loadFundDetailView,
    },
  ],
})

// 直接打开、收藏链接与站内首页链接共用同一视口规则。
router.beforeEach(to => {
  if (to.path !== '/' && to.path !== '/pc') return
  const path = window.matchMedia(DESKTOP_QUERY).matches ? '/pc' : '/'
  if (path !== to.path) return { path, query: to.query, hash: to.hash }
})

export default router
