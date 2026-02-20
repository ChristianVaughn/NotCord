import { Elysia, t } from 'elysia'
import { authGuard } from '../../middleware/auth.guard'
import { AppError } from '../../lib/errors'
import { requireMember, requirePermission, Permissions } from '../../lib/permissions'
import { memberListResponse } from './members.schema'
import { errorResponse } from '../shared.schema'
import {
  getServerMembers,
  kickMember,
  leaveServer,
  assignRole,
  removeRole,
} from './members.service'

export const memberRoutes = new Elysia()
  .use(authGuard)
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  .get(
    '/servers/:id/members',
    async ({ params, user }) => {
      const serverId = BigInt(params.id)
      await requireMember(BigInt(user.id), serverId)
      return getServerMembers(serverId)
    },
    {
      params: t.Object({ id: t.String() }),
      response: {
        200: memberListResponse,
        403: errorResponse,
      },
    }
  )
  .delete(
    '/servers/:id/members/:userId',
    async ({ params, user, set }) => {
      const serverId = BigInt(params.id)
      await requirePermission(BigInt(user.id), serverId, Permissions.KICK_MEMBERS)
      await kickMember(serverId, BigInt(params.userId))
      set.status = 204
    },
    {
      params: t.Object({ id: t.String(), userId: t.String() }),
      response: {
        204: t.Void(),
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  .post(
    '/servers/:id/leave',
    async ({ params, user, set }) => {
      const serverId = BigInt(params.id)
      await leaveServer(serverId, BigInt(user.id))
      set.status = 204
    },
    {
      params: t.Object({ id: t.String() }),
      response: {
        204: t.Void(),
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  .put(
    '/servers/:id/members/:userId/roles/:roleId',
    async ({ params, user, set }) => {
      const serverId = BigInt(params.id)
      await requirePermission(BigInt(user.id), serverId, Permissions.MANAGE_ROLES)
      await assignRole(serverId, BigInt(params.userId), BigInt(params.roleId))
      set.status = 204
    },
    {
      params: t.Object({ id: t.String(), userId: t.String(), roleId: t.String() }),
      response: {
        204: t.Void(),
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  .delete(
    '/servers/:id/members/:userId/roles/:roleId',
    async ({ params, user, set }) => {
      const serverId = BigInt(params.id)
      await requirePermission(BigInt(user.id), serverId, Permissions.MANAGE_ROLES)
      await removeRole(serverId, BigInt(params.userId), BigInt(params.roleId))
      set.status = 204
    },
    {
      params: t.Object({ id: t.String(), userId: t.String(), roleId: t.String() }),
      response: {
        204: t.Void(),
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
