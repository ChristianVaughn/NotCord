import { Elysia, t } from 'elysia'
import { authGuard } from '../../middleware/auth.guard'
import { AppError } from '../../lib/errors'
import { requireMember, requirePermission, getEffectivePermissions, hasPermission, Permissions } from '../../lib/permissions'
import { errorResponse } from '../shared.schema'
import {
  createInvite,
  getInviteInfo,
  acceptInvite,
  getServerInvites,
  revokeInvite,
} from './invites.service'

const inviteInfoResponse = t.Object({
  code: t.String(),
  server: t.Object({
    id: t.String(),
    name: t.String(),
    iconUrl: t.Nullable(t.String()),
    description: t.Nullable(t.String()),
    member_count: t.Number(),
  }),
  valid: t.Boolean(),
  expires_at: t.Nullable(t.String()),
  max_uses: t.Nullable(t.Number()),
  uses: t.Number(),
})

const serverResponse = t.Object({
  id: t.String(),
  name: t.String(),
  iconUrl: t.Nullable(t.String()),
  description: t.Nullable(t.String()),
  ownerId: t.String(),
  createdAt: t.String(),
})

const inviteResponse = t.Object({
  code: t.String(),
  server_id: t.String(),
  creator_id: t.String(),
  max_uses: t.Nullable(t.Number()),
  uses: t.Number(),
  expires_at: t.Nullable(t.String()),
  created_at: t.String(),
})

const inviteWithCreator = t.Object({
  ...inviteResponse.properties,
  creator: t.Nullable(
    t.Object({
      id: t.String(),
      username: t.String(),
    })
  ),
})

// Public routes (no auth required)
export const invitePublicRoutes = new Elysia()
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  .get(
    '/invites/:code',
    async ({ params }) => {
      return getInviteInfo(params.code)
    },
    {
      params: t.Object({ code: t.String() }),
      response: {
        200: inviteInfoResponse,
        404: errorResponse,
      },
    }
  )

// Authenticated routes
export const inviteRoutes = new Elysia()
  .use(authGuard)
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  // Create invite
  .post(
    '/servers/:id/invites',
    async ({ params, body, user }) => {
      const serverId = BigInt(params.id)
      await requireMember(BigInt(user.id), serverId)
      return createInvite(serverId, BigInt(user.id), body)
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({
        max_uses: t.Optional(t.Number({ minimum: 1 })),
        expires_in: t.Optional(t.String()),
      }),
      response: {
        200: inviteResponse,
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  // Accept invite
  .post(
    '/invites/:code/accept',
    async ({ params, user }) => {
      return acceptInvite(params.code, BigInt(user.id))
    },
    {
      params: t.Object({ code: t.String() }),
      response: {
        200: serverResponse,
        403: errorResponse,
        404: errorResponse,
        409: errorResponse,
      },
    }
  )
  // List server invites
  .get(
    '/servers/:id/invites',
    async ({ params, user }) => {
      const serverId = BigInt(params.id)
      await requirePermission(BigInt(user.id), serverId, Permissions.MANAGE_SERVER)
      return getServerInvites(serverId)
    },
    {
      params: t.Object({ id: t.String() }),
      response: {
        200: t.Array(inviteWithCreator),
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  // Revoke invite
  .delete(
    '/servers/:id/invites/:code',
    async ({ params, user, set }) => {
      const serverId = BigInt(params.id)
      await requireMember(BigInt(user.id), serverId)
      const effectivePerms = await getEffectivePermissions(BigInt(user.id), serverId)
      const canManage = hasPermission(effectivePerms, Permissions.MANAGE_SERVER)
      await revokeInvite(serverId, params.code, BigInt(user.id), canManage)
      set.status = 204
    },
    {
      params: t.Object({ id: t.String(), code: t.String() }),
      response: {
        204: t.Void(),
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
