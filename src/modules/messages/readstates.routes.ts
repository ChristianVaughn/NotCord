import { Elysia, t } from 'elysia'
import { eq, and } from 'drizzle-orm'
import { authGuard } from '../../middleware/auth.guard'
import { AppError } from '../../lib/errors'
import { requireMember, Permissions } from '../../lib/permissions'
import { getChannel } from '../channels/channels.service'
import { db } from '../../config/database'
import { readStates } from '../../db/schema/readStates'
import { errorResponse } from '../shared.schema'

export const readStateRoutes = new Elysia()
  .use(authGuard)
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  .post(
    '/channels/:id/ack',
    async ({ params, body, user }) => {
      const channelId = BigInt(params.id)
      const channel = await getChannel(channelId)
      await requireMember(BigInt(user.id), channel.serverId)

      const messageId = BigInt(body.message_id)

      await db
        .insert(readStates)
        .values({
          userId: BigInt(user.id),
          channelId,
          lastReadMessageId: messageId,
        })
        .onConflictDoUpdate({
          target: [readStates.userId, readStates.channelId],
          set: { lastReadMessageId: messageId },
        })

      return { channel_id: params.id, last_read_message_id: body.message_id }
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({ message_id: t.String() }),
      response: {
        200: t.Object({
          channel_id: t.String(),
          last_read_message_id: t.String(),
        }),
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
