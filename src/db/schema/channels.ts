import { pgTable, bigint, varchar, text, integer, timestamp, pgEnum } from 'drizzle-orm/pg-core'
import { servers } from './servers'

export const channelTypeEnum = pgEnum('channel_type', ['text', 'voice'])

export const channelCategories = pgTable('channel_categories', {
  id: bigint('id', { mode: 'bigint' }).primaryKey(),
  serverId: bigint('server_id', { mode: 'bigint' })
    .notNull()
    .references(() => servers.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 100 }).notNull(),
  position: integer('position').notNull().default(0),
})

export const channels = pgTable('channels', {
  id: bigint('id', { mode: 'bigint' }).primaryKey(),
  serverId: bigint('server_id', { mode: 'bigint' })
    .notNull()
    .references(() => servers.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 100 }).notNull(),
  type: channelTypeEnum('type').notNull().default('text'),
  topic: text('topic'),
  position: integer('position').notNull().default(0),
  categoryId: bigint('category_id', { mode: 'bigint' })
    .references(() => channelCategories.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
