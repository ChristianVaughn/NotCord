import { t } from 'elysia'

export const errorResponse = t.Object({
  error: t.String(),
  code: t.String(),
  status: t.Number(),
})

export const snowflakeParam = t.Object({
  id: t.String(),
})

export const serverIdParam = t.Object({
  serverId: t.String(),
})
