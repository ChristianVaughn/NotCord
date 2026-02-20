import { pgTable, bigint, varchar, timestamp, primaryKey } from 'drizzle-orm/pg-core'
import { users } from './users'
import { servers } from './servers'

export const members = pgTable(
  'members',
  {
    userId: bigint('user_id', { mode: 'bigint' })
      .notNull()
      .references(() => users.id),
    serverId: bigint('server_id', { mode: 'bigint' })
      .notNull()
      .references(() => servers.id, { onDelete: 'cascade' }),
    nickname: varchar('nickname', { length: 64 }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.serverId] }),
  ]
)
