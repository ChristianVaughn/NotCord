import { eq, and } from 'drizzle-orm'
import { db } from '../../config/database'
import { servers } from '../../db/schema/servers'
import { channels } from '../../db/schema/channels'
import { members } from '../../db/schema/members'
import { roles } from '../../db/schema/roles'
import { memberRoles } from '../../db/schema/roles'
import { channelCategories } from '../../db/schema/channels'
import { generateId, snowflakeToString } from '../../lib/snowflake'
import { NotFoundError, ForbiddenError } from '../../lib/errors'
import { DEFAULT_EVERYONE_PERMISSIONS } from '../../lib/permissions'

export async function createServer(
  ownerId: bigint,
  data: { name: string; description?: string | null; iconUrl?: string | null },
) {
  const serverId = generateId()

  const result = await db.transaction(async (tx) => {
    // Create the server
    const [server] = await tx
      .insert(servers)
      .values({
        id: serverId,
        name: data.name,
        description: data.description ?? null,
        iconUrl: data.iconUrl ?? null,
        ownerId,
      })
      .returning()

    // Create @everyone role with ID = server ID
    await tx.insert(roles).values({
      id: serverId,
      serverId,
      name: '@everyone',
      position: 0,
      permissions: DEFAULT_EVERYONE_PERMISSIONS,
    })

    // Create default "General" text channel
    await tx.insert(channels).values({
      id: generateId(),
      serverId,
      name: 'general',
      type: 'text',
      position: 0,
    })

    // Add creator as a member
    await tx.insert(members).values({
      userId: ownerId,
      serverId,
    })

    return server
  })

  return formatServer(result)
}

export async function getServer(serverId: bigint) {
  const [server] = await db
    .select()
    .from(servers)
    .where(eq(servers.id, serverId))
    .limit(1)

  if (!server) {
    throw new NotFoundError('Server not found')
  }

  return formatServer(server)
}

export async function updateServer(
  serverId: bigint,
  data: { name?: string; description?: string | null; iconUrl?: string | null },
) {
  const updateData: Record<string, unknown> = {}
  if (data.name !== undefined) updateData.name = data.name
  if (data.description !== undefined) updateData.description = data.description
  if (data.iconUrl !== undefined) updateData.iconUrl = data.iconUrl

  if (Object.keys(updateData).length === 0) {
    return getServer(serverId)
  }

  const [updated] = await db
    .update(servers)
    .set(updateData)
    .where(eq(servers.id, serverId))
    .returning()

  if (!updated) {
    throw new NotFoundError('Server not found')
  }

  return formatServer(updated)
}

export async function deleteServer(serverId: bigint, userId: bigint) {
  const [server] = await db
    .select({ ownerId: servers.ownerId })
    .from(servers)
    .where(eq(servers.id, serverId))
    .limit(1)

  if (!server) {
    throw new NotFoundError('Server not found')
  }

  if (server.ownerId !== userId) {
    throw new ForbiddenError('Only the server owner can delete the server')
  }

  // Cascading deletes handle channels, members, roles, member_roles, categories
  await db.delete(servers).where(eq(servers.id, serverId))
}

export async function getUserServers(userId: bigint) {
  const results = await db
    .select({
      id: servers.id,
      name: servers.name,
      iconUrl: servers.iconUrl,
      description: servers.description,
      ownerId: servers.ownerId,
      createdAt: servers.createdAt,
    })
    .from(members)
    .innerJoin(servers, eq(members.serverId, servers.id))
    .where(eq(members.userId, userId))

  return results.map(formatServer)
}

function formatServer(server: typeof servers.$inferSelect) {
  return {
    id: snowflakeToString(server.id),
    name: server.name,
    iconUrl: server.iconUrl,
    description: server.description,
    ownerId: snowflakeToString(server.ownerId),
    createdAt: server.createdAt.toISOString(),
  }
}
