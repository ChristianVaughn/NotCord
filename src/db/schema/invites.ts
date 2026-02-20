import { pgTable, bigint, varchar, integer, timestamp } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { servers } from './servers'
import { users } from './users'

export const invites = pgTable('invites', {
  code: varchar('code', { length: 8 }).primaryKey(),
  serverId: bigint('server_id', { mode: 'bigint' })
    .notNull()
    .references(() => servers.id, { onDelete: 'cascade' }),
  creatorId: bigint('creator_id', { mode: 'bigint' })
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  maxUses: integer('max_uses'),
  uses: integer('uses').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
