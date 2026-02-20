import { Elysia, t } from 'elysia'
import { authGuard } from '../../middleware/auth.guard'
import { AppError } from '../../lib/errors'
import { errorResponse } from '../shared.schema'
import { getUserDmChannels, openDmChannel } from './dms.service'

const recipientSchema = t.Object({
  id: t.String(),
  username: t.String(),
  displayName: t.String(),
  avatarUrl: t.Nullable(t.String()),
  status: t.String(),
})

const lastMessageSchema = t.Nullable(
  t.Object({
    id: t.String(),
    content: t.String(),
    author_id: t.String(),
    created_at: t.String(),
  })
)

const dmChannelSchema = t.Object({
  id: t.String(),
  recipient: recipientSchema,
  last_message: lastMessageSchema,
  created_at: t.Nullable(t.String()),
})

export const dmRoutes = new Elysia()
  .use(authGuard)
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  // List DM channels
  .get(
    '/users/@me/channels',
    async ({ user }) => {
      return getUserDmChannels(BigInt(user.id))
    },
    {
      response: {
        200: t.Array(dmChannelSchema),
      },
    }
  )
  // Open/create DM channel
  .post(
    '/users/@me/channels',
    async ({ body, user }) => {
      return openDmChannel(BigInt(user.id), BigInt(body.recipient_id))
    },
    {
      body: t.Object({ recipient_id: t.String() }),
      response: {
        200: dmChannelSchema,
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
