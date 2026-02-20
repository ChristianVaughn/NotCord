import { pgTable, bigint, varchar, text, timestamp } from 'drizzle-orm/pg-core'
import { users } from './users'

export const servers = pgTable('servers', {
  id: bigint('id', { mode: 'bigint' }).primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  iconUrl: text('icon_url'),
  description: text('description'),
  ownerId: bigint('owner_id', { mode: 'bigint' })
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
