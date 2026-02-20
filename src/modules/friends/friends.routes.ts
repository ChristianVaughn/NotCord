import { Elysia, t } from 'elysia'
import { authGuard } from '../../middleware/auth.guard'
import { AppError } from '../../lib/errors'
import { errorResponse } from '../shared.schema'
import {
  getFriends,
  sendFriendRequest,
  acceptFriendRequest,
  removeFriend,
  blockUser,
  unblockUser,
} from './friends.service'

const friendUserSchema = t.Object({
  id: t.String(),
  username: t.String(),
  displayName: t.String(),
  avatarUrl: t.Nullable(t.String()),
  status: t.String(),
})

const friendWithMeta = t.Object({
  ...friendUserSchema.properties,
  friendship_id: t.String(),
  since: t.String(),
})

export const friendRoutes = new Elysia()
  .use(authGuard)
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  // List friends
  .get(
    '/users/@me/friends',
    async ({ user }) => {
      return getFriends(BigInt(user.id))
    },
    {
      response: {
        200: t.Object({
          friends: t.Array(friendWithMeta),
          incoming: t.Array(friendWithMeta),
          outgoing: t.Array(friendWithMeta),
        }),
      },
    }
  )
  // Send friend request
  .post(
    '/users/@me/friends',
    async ({ body, user }) => {
      return sendFriendRequest(BigInt(user.id), body.username)
    },
    {
      body: t.Object({ username: t.String() }),
      response: {
        200: t.Object({
          status: t.String(),
          user: friendUserSchema,
        }),
        404: errorResponse,
        403: errorResponse,
        409: errorResponse,
      },
    }
  )
  // Accept friend request
  .put(
    '/users/@me/friends/:userId',
    async ({ params, user }) => {
      await acceptFriendRequest(BigInt(user.id), BigInt(params.userId))
      return { success: true }
    },
    {
      params: t.Object({ userId: t.String() }),
      response: {
        200: t.Object({ success: t.Boolean() }),
        404: errorResponse,
      },
    }
  )
  // Remove friend / decline / cancel
  .delete(
    '/users/@me/friends/:userId',
    async ({ params, user, set }) => {
      await removeFriend(BigInt(user.id), BigInt(params.userId))
      set.status = 204
    },
    {
      params: t.Object({ userId: t.String() }),
      response: {
        204: t.Void(),
        404: errorResponse,
      },
    }
  )
  // Block user
  .post(
    '/users/@me/friends/:userId/block',
    async ({ params, user }) => {
      await blockUser(BigInt(user.id), BigInt(params.userId))
      return { success: true }
    },
    {
      params: t.Object({ userId: t.String() }),
      response: {
        200: t.Object({ success: t.Boolean() }),
        403: errorResponse,
        404: errorResponse,
      },
    }
  )
  // Unblock user
  .delete(
    '/users/@me/friends/:userId/block',
    async ({ params, user, set }) => {
      await unblockUser(BigInt(user.id), BigInt(params.userId))
      set.status = 204
    },
    {
      params: t.Object({ userId: t.String() }),
      response: {
        204: t.Void(),
        404: errorResponse,
      },
    }
  )
