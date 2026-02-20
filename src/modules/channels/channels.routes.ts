import { Elysia, t } from 'elysia'
import { authGuard } from '../../middleware/auth.guard'
import { AppError } from '../../lib/errors'
import { requireMember, requirePermission, Permissions } from '../../lib/permissions'
import {
  createChannelBody,
  updateChannelBody,
  channelResponse,
  channelListResponse,
  createCategoryBody,
  categoryResponse,
  categoryListResponse,
} from './channels.schema'
import { errorResponse } from '../shared.schema'
import {
  createChannel,
  getServerChannels,
  getChannel,
  updateChannel,
  deleteChannel,
  createCategory,
  getServerCategories,
} from './channels.service'

export const channelRoutes = new Elysia()
  .use(authGuard)
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  .post(
    '/servers/:id/channels',
    async ({ params, body, user }) => {
      const serverId = BigInt(params.id)
      await requirePermission(BigInt(user.id), serverId, Permissions.MANAGE_CHANNELS)
      return createChannel(serverId, body)
    },
    {
      params: t.Object({ id: t.String() }),
      body: createChannelBody,
      response: {
        200: channelResponse,
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  .get(
    '/servers/:id/channels',
    async ({ params, user }) => {
      const serverId = BigInt(params.id)
      await requireMember(BigInt(user.id), serverId)
      return getServerChannels(serverId)
    },
    {
      params: t.Object({ id: t.String() }),
      response: {
        200: channelListResponse,
        403: errorResponse,
      },
    }
  )
  .patch(
    '/channels/:id',
    async ({ params, body, user }) => {
      const channelId = BigInt(params.id)
      const channel = await getChannel(channelId)
      await requirePermission(BigInt(user.id), channel.serverId, Permissions.MANAGE_CHANNELS)
      return updateChannel(channelId, body)
    },
    {
      params: t.Object({ id: t.String() }),
      body: updateChannelBody,
      response: {
        200: channelResponse,
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  .delete(
    '/channels/:id',
    async ({ params, user, set }) => {
      const channelId = BigInt(params.id)
      const channel = await getChannel(channelId)
      await requirePermission(BigInt(user.id), channel.serverId, Permissions.MANAGE_CHANNELS)
      await deleteChannel(channelId)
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
    '/servers/:id/categories',
    async ({ params, user }) => {
      const serverId = BigInt(params.id)
      await requireMember(BigInt(user.id), serverId)
      return getServerCategories(serverId)
    },
    {
      params: t.Object({ id: t.String() }),
      response: {
        200: categoryListResponse,
        403: errorResponse,
      },
    }
  )
  .post(
    '/servers/:id/categories',
    async ({ params, body, user }) => {
      const serverId = BigInt(params.id)
      await requirePermission(BigInt(user.id), serverId, Permissions.MANAGE_CHANNELS)
      return createCategory(serverId, body)
    },
    {
      params: t.Object({ id: t.String() }),
      body: createCategoryBody,
      response: {
        200: categoryResponse,
        403: errorResponse,
      },
    }
  )
