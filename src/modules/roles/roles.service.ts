import { eq, and } from 'drizzle-orm'
import { db } from '../../config/database'
import { roles, memberRoles } from '../../db/schema/roles'
import { generateId, snowflakeToString } from '../../lib/snowflake'
import { NotFoundError, ForbiddenError } from '../../lib/errors'

export async function createRole(
  serverId: bigint,
  data: {
    name: string
    color?: string | null
    permissions?: string
    position?: number
  },
) {
  const [role] = await db
    .insert(roles)
    .values({
      id: generateId(),
      serverId,
      name: data.name,
      color: data.color ?? null,
      permissions: data.permissions ? BigInt(data.permissions) : 0n,
      position: data.position ?? 0,
    })
    .returning()

  return formatRole(role)
}

export async function getServerRoles(serverId: bigint) {
  const results = await db
    .select()
    .from(roles)
    .where(eq(roles.serverId, serverId))
    .orderBy(roles.position)

  return results.map(formatRole)
}

export async function updateRole(
  serverId: bigint,
  roleId: bigint,
  data: {
    name?: string
    color?: string | null
    permissions?: string
    position?: number
  },
) {
  // Cannot update the @everyone role's name
  if (roleId === serverId && data.name !== undefined) {
    throw new ForbiddenError('Cannot rename the @everyone role')
  }

  const updateData: Record<string, unknown> = {}
  if (data.name !== undefined) updateData.name = data.name
  if (data.color !== undefined) updateData.color = data.color
  if (data.permissions !== undefined) updateData.permissions = BigInt(data.permissions)
  if (data.position !== undefined) updateData.position = data.position

  if (Object.keys(updateData).length === 0) {
    const [existing] = await db
      .select()
      .from(roles)
      .where(and(eq(roles.id, roleId), eq(roles.serverId, serverId)))
      .limit(1)
    if (!existing) throw new NotFoundError('Role not found')
    return formatRole(existing)
  }

  const [updated] = await db
    .update(roles)
    .set(updateData)
    .where(and(eq(roles.id, roleId), eq(roles.serverId, serverId)))
    .returning()

  if (!updated) {
    throw new NotFoundError('Role not found')
  }

  return formatRole(updated)
}

export async function deleteRole(serverId: bigint, roleId: bigint) {
  // Cannot delete the @everyone role (ID = server ID)
  if (roleId === serverId) {
    throw new ForbiddenError('Cannot delete the @everyone role')
  }

  const [deleted] = await db
    .delete(roles)
    .where(and(eq(roles.id, roleId), eq(roles.serverId, serverId)))
    .returning()

  if (!deleted) {
    throw new NotFoundError('Role not found')
  }
}

function formatRole(role: typeof roles.$inferSelect) {
  return {
    id: snowflakeToString(role.id),
    serverId: snowflakeToString(role.serverId),
    name: role.name,
    color: role.color,
    position: role.position,
    permissions: role.permissions.toString(),
    createdAt: role.createdAt.toISOString(),
  }
}
