import { t } from 'elysia'

export const memberResponse = t.Object({
  userId: t.String(),
  serverId: t.String(),
  nickname: t.Nullable(t.String()),
  joinedAt: t.String(),
  user: t.Object({
    id: t.String(),
    username: t.String(),
    displayName: t.String(),
    avatarUrl: t.Nullable(t.String()),
    status: t.String(),
  }),
  roles: t.Array(
    t.Object({
      id: t.String(),
      name: t.String(),
      color: t.Nullable(t.String()),
      position: t.Number(),
    })
  ),
})

export const memberListResponse = t.Array(memberResponse)
