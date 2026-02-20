import { Elysia, t } from 'elysia'
import { authGuard } from '../../middleware/auth.guard'
import { AppError } from '../../lib/errors'
import { requireMember, requirePermission, Permissions } from '../../lib/permissions'
import {
  createRoleBody,
  updateRoleBody,
  roleResponse,
  roleListResponse,
} from './roles.schema'
import { errorResponse } from '../shared.schema'
import {
  createRole,
  getServerRoles,
  updateRole,
  deleteRole,
} from './roles.service'

export const roleRoutes = new Elysia()
  .use(authGuard)
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  .post(
    '/servers/:id/roles',
    async ({ params, body, user }) => {
      const serverId = BigInt(params.id)
      await requirePermission(BigInt(user.id), serverId, Permissions.MANAGE_ROLES)
      return createRole(serverId, body)
    },
    {
      params: t.Object({ id: t.String() }),
      body: createRoleBody,
      response: {
        200: roleResponse,
        403: errorResponse,
      },
    }
  )
  .get(
    '/servers/:id/roles',
    async ({ params, user }) => {
      const serverId = BigInt(params.id)
      await requireMember(BigInt(user.id), serverId)
      return getServerRoles(serverId)
    },
    {
      params: t.Object({ id: t.String() }),
      response: {
        200: roleListResponse,
        403: errorResponse,
      },
    }
  )
  .patch(
    '/servers/:id/roles/:roleId',
    async ({ params, body, user }) => {
      const serverId = BigInt(params.id)
      await requirePermission(BigInt(user.id), serverId, Permissions.MANAGE_ROLES)
      return updateRole(serverId, BigInt(params.roleId), body)
    },
    {
      params: t.Object({ id: t.String(), roleId: t.String() }),
      body: updateRoleBody,
      response: {
        200: roleResponse,
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  .delete(
    '/servers/:id/roles/:roleId',
    async ({ params, user, set }) => {
      const serverId = BigInt(params.id)
      await requirePermission(BigInt(user.id), serverId, Permissions.MANAGE_ROLES)
      await deleteRole(serverId, BigInt(params.roleId))
      set.status = 204
    },
    {
      params: t.Object({ id: t.String(), roleId: t.String() }),
      response: {
        204: t.Void(),
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
