import { pgTable, bigint, timestamp, primaryKey, index } from 'drizzle-orm/pg-core'
import { users } from './users'

export const dmChannels = pgTable('dm_channels', {
  id: bigint('id', { mode: 'bigint' }).primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const dmChannelMembers = pgTable(
  'dm_channel_members',
  {
    dmChannelId: bigint('dm_channel_id', { mode: 'bigint' })
      .notNull()
      .references(() => dmChannels.id, { onDelete: 'cascade' }),
    userId: bigint('user_id', { mode: 'bigint' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.dmChannelId, table.userId] }),
    index('idx_dm_members_user').on(table.userId),
  ]
)
