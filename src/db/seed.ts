import { db } from '../config/database'
import { users } from './schema/users'
import { servers } from './schema/servers'
import { channels, channelCategories } from './schema/channels'
import { members } from './schema/members'
import { roles, memberRoles } from './schema/roles'
import { generateId } from '../lib/snowflake'
import { Permissions, DEFAULT_EVERYONE_PERMISSIONS } from '../lib/permissions'

async function seed() {
  console.log('Seeding database...')

  // Create test users
  const user1Id = generateId()
  const user2Id = generateId()
  const user3Id = generateId()

  const passwordHash = await Bun.password.hash('password123')

  await db.insert(users).values([
    {
      id: user1Id,
      email: 'alice@example.com',
      username: 'alice',
      displayName: 'Alice',
      passwordHash,
    },
    {
      id: user2Id,
      email: 'bob@example.com',
      username: 'bob',
      displayName: 'Bob',
      passwordHash,
    },
    {
      id: user3Id,
      email: 'charlie@example.com',
      username: 'charlie',
      displayName: 'Charlie',
      passwordHash,
    },
  ])

  console.log('Created 3 test users (alice, bob, charlie) with password: password123')

  // Create test server (owned by alice)
  const serverId = generateId()
  await db.insert(servers).values({
    id: serverId,
    name: 'Test Server',
    description: 'A test server for development',
    ownerId: user1Id,
  })

  // Create @everyone role (ID = server ID)
  await db.insert(roles).values({
    id: serverId,
    serverId,
    name: '@everyone',
    position: 0,
    permissions: DEFAULT_EVERYONE_PERMISSIONS,
  })

  // Create moderator role
  const modRoleId = generateId()
  const modPerms =
    Permissions.VIEW_CHANNELS |
    Permissions.SEND_MESSAGES |
    Permissions.MANAGE_MESSAGES |
    Permissions.KICK_MEMBERS |
    Permissions.MANAGE_CHANNELS

  await db.insert(roles).values({
    id: modRoleId,
    serverId,
    name: 'Moderator',
    color: '#3498db',
    position: 1,
    permissions: modPerms,
  })

  // Create admin role
  const adminRoleId = generateId()
  await db.insert(roles).values({
    id: adminRoleId,
    serverId,
    name: 'Admin',
    color: '#e74c3c',
    position: 2,
    permissions: Permissions.ADMINISTRATOR,
  })

  console.log('Created server "Test Server" with @everyone, Moderator, and Admin roles')

  // Create channel categories
  const textCatId = generateId()
  const voiceCatId = generateId()

  await db.insert(channelCategories).values([
    { id: textCatId, serverId, name: 'Text Channels', position: 0 },
    { id: voiceCatId, serverId, name: 'Voice Channels', position: 1 },
  ])

  // Create channels
  await db.insert(channels).values([
    {
      id: generateId(),
      serverId,
      name: 'general',
      type: 'text',
      topic: 'General discussion',
      position: 0,
      categoryId: textCatId,
    },
    {
      id: generateId(),
      serverId,
      name: 'random',
      type: 'text',
      topic: 'Off-topic conversations',
      position: 1,
      categoryId: textCatId,
    },
    {
      id: generateId(),
      serverId,
      name: 'announcements',
      type: 'text',
      topic: 'Important announcements',
      position: 2,
      categoryId: textCatId,
    },
    {
      id: generateId(),
      serverId,
      name: 'General Voice',
      type: 'voice',
      position: 0,
      categoryId: voiceCatId,
    },
  ])

  console.log('Created 2 categories and 4 channels')

  // Add all users as members
  await db.insert(members).values([
    { userId: user1Id, serverId },
    { userId: user2Id, serverId },
    { userId: user3Id, serverId },
  ])

  // Assign bob as moderator
  await db.insert(memberRoles).values({
    userId: user2Id,
    serverId,
    roleId: modRoleId,
  })

  console.log('Added 3 members. Bob has Moderator role.')

  console.log('')
  console.log('Seed complete!')
  console.log('Test accounts:')
  console.log('  alice@example.com / password123 (server owner)')
  console.log('  bob@example.com / password123 (moderator)')
  console.log('  charlie@example.com / password123 (member)')

  process.exit(0)
}

seed().catch((err) => {
  console.error('Seed failed:', err)
  process.exit(1)
})
