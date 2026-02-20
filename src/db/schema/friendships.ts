import { pgTable, bigint, timestamp, pgEnum, unique, index } from 'drizzle-orm/pg-core'
import { users } from './users'

export const friendshipStatusEnum = pgEnum('friendship_status', ['pending', 'accepted', 'blocked'])

export const friendships = pgTable(
  'friendships',
  {
    id: bigint('id', { mode: 'bigint' }).primaryKey(),
    requesterId: bigint('requester_id', { mode: 'bigint' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    addresseeId: bigint('addressee_id', { mode: 'bigint' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: friendshipStatusEnum('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_friendship_pair').on(table.requesterId, table.addresseeId),
    index('idx_friendships_requester').on(table.requesterId),
    index('idx_friendships_addressee').on(table.addresseeId),
  ]
)
