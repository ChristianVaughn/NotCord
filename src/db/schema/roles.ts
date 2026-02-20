import { pgTable, bigint, varchar, integer, timestamp, primaryKey } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { servers } from './servers'

export const roles = pgTable('roles', {
  id: bigint('id', { mode: 'bigint' }).primaryKey(),
  serverId: bigint('server_id', { mode: 'bigint' })
    .notNull()
    .references(() => servers.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 100 }).notNull(),
  color: varchar('color', { length: 7 }),
  position: integer('position').notNull().default(0),
  permissions: bigint('permissions', { mode: 'bigint' }).notNull().default(sql`0`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const memberRoles = pgTable(
  'member_roles',
  {
    userId: bigint('user_id', { mode: 'bigint' }).notNull(),
    serverId: bigint('server_id', { mode: 'bigint' }).notNull(),
    roleId: bigint('role_id', { mode: 'bigint' })
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.serverId, table.roleId] }),
  ]
)
