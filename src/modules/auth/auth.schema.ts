import { t } from 'elysia'

export const registerBody = t.Object({
  email: t.String({ format: 'email' }),
  username: t.String({ minLength: 2, maxLength: 32 }),
  displayName: t.String({ minLength: 1, maxLength: 64 }),
  password: t.String({ minLength: 8, maxLength: 128 }),
})

export const loginBody = t.Object({
  email: t.String({ format: 'email' }),
  password: t.String(),
})

export const refreshBody = t.Object({
  refreshToken: t.String(),
})

export const tokenResponse = t.Object({
  accessToken: t.String(),
  refreshToken: t.String(),
})

export const userResponse = t.Object({
  id: t.String(),
  email: t.String(),
  username: t.String(),
  displayName: t.String(),
  avatarUrl: t.Nullable(t.String()),
  bio: t.Nullable(t.String()),
  profileColor: t.Nullable(t.String()),
  status: t.String(),
  createdAt: t.String(),
})

export const authErrorResponse = t.Object({
  error: t.String(),
  code: t.String(),
  status: t.Number(),
})
