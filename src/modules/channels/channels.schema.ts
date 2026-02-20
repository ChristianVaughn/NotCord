import { t } from 'elysia'
import { createInsertSchema } from 'drizzle-typebox'
import { channels } from '../../db/schema/channels'
import { channelCategories } from '../../db/schema/channels'

const _insertChannel = createInsertSchema(channels, {
  name: t.String({ minLength: 1, maxLength: 100 }),
  topic: t.Optional(t.Nullable(t.String({ maxLength: 1024 }))),
})

export const createChannelBody = t.Object({
  name: t.String({ minLength: 1, maxLength: 100 }),
  type: t.Optional(t.Union([t.Literal('text'), t.Literal('voice')])),
  topic: t.Optional(t.Nullable(t.String({ maxLength: 1024 }))),
  position: t.Optional(t.Number({ minimum: 0 })),
  categoryId: t.Optional(t.Nullable(t.String())),
})

export const updateChannelBody = t.Partial(
  t.Object({
    name: t.String({ minLength: 1, maxLength: 100 }),
    topic: t.Nullable(t.String({ maxLength: 1024 })),
    position: t.Number({ minimum: 0 }),
    categoryId: t.Nullable(t.String()),
  })
)

export const channelResponse = t.Object({
  id: t.String(),
  serverId: t.String(),
  name: t.String(),
  type: t.String(),
  topic: t.Nullable(t.String()),
  position: t.Number(),
  categoryId: t.Nullable(t.String()),
  createdAt: t.String(),
})

export const channelListResponse = t.Array(channelResponse)

export const createCategoryBody = t.Object({
  name: t.String({ minLength: 1, maxLength: 100 }),
  position: t.Optional(t.Number({ minimum: 0 })),
})

export const categoryResponse = t.Object({
  id: t.String(),
  serverId: t.String(),
  name: t.String(),
  position: t.Number(),
})

export const categoryListResponse = t.Array(categoryResponse)
