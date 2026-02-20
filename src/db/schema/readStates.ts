import { pgTable, bigint, primaryKey } from 'drizzle-orm/pg-core'
import { users } from './users'
import { channels } from './channels'

export const readStates = pgTable(
  'read_states',
  {
    userId: bigint('user_id', { mode: 'bigint' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    channelId: bigint('channel_id', { mode: 'bigint' })
      .notNull()
      .references(() => channels.id, { onDelete: 'cascade' }),
    lastReadMessageId: bigint('last_read_message_id', { mode: 'bigint' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.channelId] }),
  ]
)
