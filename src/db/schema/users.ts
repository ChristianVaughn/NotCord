import { pgTable, bigint, varchar, text, timestamp, pgEnum } from 'drizzle-orm/pg-core'

export const userStatusEnum = pgEnum('user_status', ['online', 'idle', 'dnd', 'offline'])

export const users = pgTable('users', {
  id: bigint('id', { mode: 'bigint' }).primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  username: varchar('username', { length: 32 }).notNull().unique(),
  displayName: varchar('display_name', { length: 64 }).notNull(),
  avatarUrl: text('avatar_url'),
  bio: varchar('bio', { length: 512 }),
  passwordHash: text('password_hash').notNull(),
  profileColor: varchar('profile_color', { length: 7 }),
  status: userStatusEnum('status').notNull().default('offline'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
