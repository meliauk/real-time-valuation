import { defineStore } from 'pinia'
import { computed } from 'vue'
import { authenticate, currentEmail, signOut } from '@/modules/sync/supabase-client'

export const useAuthStore = defineStore('auth', () => {
  const currentUserName = computed(() => currentEmail())
  const login = (email: string, password: string) => authenticate(email, password, false)
  const register = (email: string, password: string) => authenticate(email, password, true)
  return { currentUserName, login, register, logout: signOut }
})
