import { t } from 'elysia'

export const createRoleBody = t.Object({
  name: t.String({ minLength: 1, maxLength: 100 }),
  color: t.Optional(t.Nullable(t.String({ maxLength: 7 }))),
  permissions: t.Optional(t.String()),
  position: t.Optional(t.Number({ minimum: 0 })),
})

export const updateRoleBody = t.Partial(
  t.Object({
    name: t.String({ minLength: 1, maxLength: 100 }),
    color: t.Nullable(t.String({ maxLength: 7 })),
    permissions: t.String(),
    position: t.Number({ minimum: 0 }),
  })
)

export const roleResponse = t.Object({
  id: t.String(),
  serverId: t.String(),
  name: t.String(),
  color: t.Nullable(t.String()),
  position: t.Number(),
  permissions: t.String(),
  createdAt: t.String(),
})

export const roleListResponse = t.Array(roleResponse)
