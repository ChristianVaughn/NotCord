import { t } from 'elysia'
import { createInsertSchema, createSelectSchema } from 'drizzle-typebox'
import { servers } from '../../db/schema/servers'

const _insertServer = createInsertSchema(servers, {
  name: t.String({ minLength: 1, maxLength: 100 }),
  description: t.Optional(t.String({ maxLength: 1024 })),
  iconUrl: t.Optional(t.String()),
})

const _selectServer = createSelectSchema(servers)

export const createServerBody = t.Omit(_insertServer, ['id', 'ownerId', 'createdAt'])

export const updateServerBody = t.Partial(
  t.Object({
    name: t.String({ minLength: 1, maxLength: 100 }),
    description: t.Nullable(t.String({ maxLength: 1024 })),
    iconUrl: t.Nullable(t.String()),
  })
)

export const serverResponse = t.Object({
  id: t.String(),
  name: t.String(),
  iconUrl: t.Nullable(t.String()),
  description: t.Nullable(t.String()),
  ownerId: t.String(),
  createdAt: t.String(),
})

export const serverListResponse = t.Array(serverResponse)
