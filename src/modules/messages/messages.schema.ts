import { t } from 'elysia'

export const createMessageBody = t.Object({
  content: t.String({ minLength: 1, maxLength: 4000 }),
  attachments: t.Optional(
    t.Array(
      t.Object({
        url: t.String(),
        filename: t.String(),
        content_type: t.Optional(t.String()),
        size: t.Optional(t.Number()),
      })
    )
  ),
})

export const updateMessageBody = t.Object({
  content: t.String({ minLength: 1, maxLength: 4000 }),
})

const authorSchema = t.Object({
  id: t.String(),
  username: t.String(),
  displayName: t.String(),
  avatarUrl: t.Nullable(t.String()),
})

const reactionSchema = t.Object({
  emoji: t.String(),
  count: t.Number(),
  user_ids: t.Array(t.String()),
})

const attachmentSchema = t.Object({
  url: t.String(),
  filename: t.String(),
  content_type: t.Optional(t.String()),
  size: t.Optional(t.Number()),
})

export const messageResponse = t.Object({
  id: t.String(),
  channel_id: t.String(),
  author: authorSchema,
  content: t.String(),
  attachments: t.Array(attachmentSchema),
  reactions: t.Array(reactionSchema),
  edited_at: t.Nullable(t.String()),
  created_at: t.String(),
})

export const messageListResponse = t.Array(messageResponse)

export const messagesQuery = t.Object({
  limit: t.Optional(t.String()),
  before: t.Optional(t.String()),
})

export const reactionResponse = t.Object({
  message_id: t.String(),
  emoji: t.String(),
  user_id: t.String(),
})
