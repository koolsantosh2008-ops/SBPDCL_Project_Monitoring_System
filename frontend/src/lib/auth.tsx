import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, setAccessToken, setSessionExpiredHandler } from './api'
import type { User } from './types'

interface AuthCtx {
  user: User | null
  ready: boolean // false until the stored session has been checked
  signIn: (accessToken: string, user: User) => void
  signOut: () => Promise<void>
}

const Ctx = createContext<AuthCtx>(null as never)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setSessionExpiredHandler(() => {
      setAccessToken(null)
      setUser(null)
    })
    api.restore().then(setUser).catch(() => setUser(null)).finally(() => setReady(true))
  }, [])

  const signIn = useCallback((token: string, u: User) => {
    setAccessToken(token)
    setUser(u)
  }, [])

  const signOut = useCallback(async () => {
    await api.logout().catch(() => {})
    setAccessToken(null)
    setUser(null)
  }, [])

  return <Ctx.Provider value={{ user, ready, signIn, signOut }}>{children}</Ctx.Provider>
}

export const useAuth = () => useContext(Ctx)
export const useUser = () => useContext(Ctx).user!
