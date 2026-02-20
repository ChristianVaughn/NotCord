import { Elysia, t } from 'elysia'
import { eq, and } from 'drizzle-orm'
import { authGuard } from '../../middleware/auth.guard'
import { AppError } from '../../lib/errors'
import { ForbiddenError, NotFoundError } from '../../lib/errors'
import { requireMember, requirePermission, getEffectivePermissions, hasPermission, Permissions } from '../../lib/permissions'
import { getChannel } from '../channels/channels.service'
import { longToBigint } from '../../config/mongodb'
import { db } from '../../config/database'
import { dmChannelMembers } from '../../db/schema/dmChannels'
import {
  createMessageBody,
  updateMessageBody,
  messageResponse,
  messageListResponse,
  messagesQuery,
} from './messages.schema'
import { errorResponse } from '../shared.schema'
import {
  createMessage,
  getMessages,
  getMessage,
  updateMessage,
  deleteMessage,
  addReaction,
  removeReaction,
} from './messages.service'

// Resolves a channel ID to either a server channel or a DM channel.
// Returns { type: 'server', serverId } or { type: 'dm' }
async function resolveChannel(
  channelId: bigint,
  userId: bigint,
): Promise<{ type: 'server'; serverId: bigint } | { type: 'dm' }> {
  // Try server channel first
  try {
    const channel = await getChannel(channelId)
    return { type: 'server', serverId: channel.serverId }
  } catch {
    // Not a server channel, check DM channels
  }

  // Check DM channel membership
  const [membership] = await db
    .select({ dmChannelId: dmChannelMembers.dmChannelId })
    .from(dmChannelMembers)
    .where(
      and(
        eq(dmChannelMembers.dmChannelId, channelId),
        eq(dmChannelMembers.userId, userId),
      )
    )
    .limit(1)

  if (membership) {
    return { type: 'dm' }
  }

  throw new NotFoundError('Channel not found')
}

export const messageRoutes = new Elysia()
  .use(authGuard)
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  // Send message
  .post(
    '/channels/:id/messages',
    async ({ params, body, user }) => {
      const channelId = BigInt(params.id)
      const resolved = await resolveChannel(channelId, BigInt(user.id))
      if (resolved.type === 'server') {
        await requirePermission(BigInt(user.id), resolved.serverId, Permissions.SEND_MESSAGES)
      }
      // DM: membership already verified by resolveChannel
      return createMessage(channelId, BigInt(user.id), body)
    },
    {
      params: t.Object({ id: t.String() }),
      body: createMessageBody,
      response: {
        200: messageResponse,
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  // Get message history
  .get(
    '/channels/:id/messages',
    async ({ params, query, user }) => {
      const channelId = BigInt(params.id)
      const resolved = await resolveChannel(channelId, BigInt(user.id))
      if (resolved.type === 'server') {
        await requirePermission(BigInt(user.id), resolved.serverId, Permissions.VIEW_CHANNELS)
      }
      // DM: membership already verified by resolveChannel

      const limit = query.limit ? Math.min(parseInt(query.limit, 10), 100) : 50
      return getMessages(channelId, { limit, before: query.before })
    },
    {
      params: t.Object({ id: t.String() }),
      query: messagesQuery,
      response: {
        200: messageListResponse,
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  // Edit message
  .patch(
    '/messages/:id',
    async ({ params, body, user }) => {
      const messageId = BigInt(params.id)
      return updateMessage(messageId, BigInt(user.id), body.content)
    },
    {
      params: t.Object({ id: t.String() }),
      body: updateMessageBody,
      response: {
        200: messageResponse,
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  // Delete message
  .delete(
    '/messages/:id',
    async ({ params, user, set }) => {
      const messageId = BigInt(params.id)
      const msg = await getMessage(messageId)
      const channelId = longToBigint(msg.channel_id)

      // Check if this is a server channel or DM
      let canManage = false
      try {
        const channel = await getChannel(channelId)
        const effectivePerms = await getEffectivePermissions(BigInt(user.id), channel.serverId)
        canManage = hasPermission(effectivePerms, Permissions.MANAGE_MESSAGES)
      } catch {
        // DM channel — no MANAGE_MESSAGES, only author can delete
      }

      await deleteMessage(messageId, BigInt(user.id), canManage)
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
  // Add reaction
  .put(
    '/messages/:id/reactions/:emoji',
    async ({ params, user }) => {
      const messageId = BigInt(params.id)
      const msg = await getMessage(messageId)
      const channelId = longToBigint(msg.channel_id)

      const resolved = await resolveChannel(channelId, BigInt(user.id))
      if (resolved.type === 'server') {
        await requirePermission(BigInt(user.id), resolved.serverId, Permissions.ADD_REACTIONS)
      }
      // DM: membership verified by resolveChannel

      await addReaction(messageId, BigInt(user.id), params.emoji)
      return { message_id: params.id, emoji: params.emoji, user_id: user.id }
    },
    {
      params: t.Object({ id: t.String(), emoji: t.String() }),
      response: {
        200: t.Object({
          message_id: t.String(),
          emoji: t.String(),
          user_id: t.String(),
        }),
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  // Remove reaction
  .delete(
    '/messages/:id/reactions/:emoji',
    async ({ params, user, set }) => {
      const messageId = BigInt(params.id)
      const msg = await getMessage(messageId)
      const channelId = longToBigint(msg.channel_id)

      const resolved = await resolveChannel(channelId, BigInt(user.id))
      if (resolved.type === 'server') {
        await requireMember(BigInt(user.id), resolved.serverId)
      }
      // DM: membership verified by resolveChannel

      await removeReaction(messageId, BigInt(user.id), params.emoji)
      set.status = 204
    },
    {
      params: t.Object({ id: t.String(), emoji: t.String() }),
      response: {
        204: t.Void(),
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
