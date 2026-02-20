import { Elysia, t } from 'elysia'
import { authGuard } from '../../middleware/auth.guard'
import { AppError } from '../../lib/errors'
import { requireMember, requirePermission, Permissions } from '../../lib/permissions'
import {
  createServerBody,
  updateServerBody,
  serverResponse,
  serverListResponse,
} from './servers.schema'
import { errorResponse } from '../shared.schema'
import {
  createServer,
  getServer,
  updateServer,
  deleteServer,
  getUserServers,
} from './servers.service'

export const serverRoutes = new Elysia()
  .use(authGuard)
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  .post(
    '/servers',
    async ({ body, user }) => {
      return createServer(BigInt(user.id), body)
    },
    {
      body: createServerBody,
      response: {
        200: serverResponse,
      },
    }
  )
  .get(
    '/servers/:id',
    async ({ params, user }) => {
      const serverId = BigInt(params.id)
      await requireMember(BigInt(user.id), serverId)
      return getServer(serverId)
    },
    {
      params: t.Object({ id: t.String() }),
      response: {
        200: serverResponse,
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  .patch(
    '/servers/:id',
    async ({ params, body, user }) => {
      const serverId = BigInt(params.id)
      await requirePermission(BigInt(user.id), serverId, Permissions.MANAGE_SERVER)
      return updateServer(serverId, body)
    },
    {
      params: t.Object({ id: t.String() }),
      body: updateServerBody,
      response: {
        200: serverResponse,
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  .delete(
    '/servers/:id',
    async ({ params, user, set }) => {
      const serverId = BigInt(params.id)
      await deleteServer(serverId, BigInt(user.id))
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
  .get(
    '/users/@me/servers',
    async ({ user }) => {
      return getUserServers(BigInt(user.id))
    },
    {
      response: {
        200: serverListResponse,
      },
    }
  )
