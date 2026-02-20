import { eq, and } from 'drizzle-orm'
import { db } from '../config/database'
import { roles } from '../db/schema/roles'
import { memberRoles } from '../db/schema/roles'
import { members } from '../db/schema/members'
import { servers } from '../db/schema/servers'
import { ForbiddenError, NotFoundError } from './errors'

export const Permissions = {
  VIEW_CHANNELS:   1n << 0n,
  SEND_MESSAGES:   1n << 1n,
  ATTACH_FILES:    1n << 2n,
  ADD_REACTIONS:   1n << 3n,
  MANAGE_MESSAGES: 1n << 4n,
  MANAGE_CHANNELS: 1n << 5n,
  MANAGE_ROLES:    1n << 6n,
  KICK_MEMBERS:    1n << 7n,
  BAN_MEMBERS:     1n << 8n,
  MANAGE_SERVER:   1n << 9n,
  ADMINISTRATOR:   1n << 10n,
} as const

// Default permissions for @everyone role: view channels + send messages + add reactions
export const DEFAULT_EVERYONE_PERMISSIONS =
  Permissions.VIEW_CHANNELS |
  Permissions.SEND_MESSAGES |
  Permissions.ADD_REACTIONS |
  Permissions.ATTACH_FILES

export function hasPermission(userPermissions: bigint, permission: bigint): boolean {
  // Administrator bypasses all checks
  if ((userPermissions & Permissions.ADMINISTRATOR) === Permissions.ADMINISTRATOR) {
    return true
  }
  return (userPermissions & permission) === permission
}

export async function getEffectivePermissions(
  userId: bigint,
  serverId: bigint,
): Promise<bigint> {
  // Check if user is server owner - owners have all permissions
  const [server] = await db
    .select({ ownerId: servers.ownerId })
    .from(servers)
    .where(eq(servers.id, serverId))
    .limit(1)

  if (!server) {
    throw new NotFoundError('Server not found')
  }

  if (server.ownerId === userId) {
    // Owner gets all permissions
    let all = 0n
    for (const perm of Object.values(Permissions)) {
      all |= perm
    }
    return all
  }

  // Get @everyone role permissions (role ID = server ID)
  const [everyoneRole] = await db
    .select({ permissions: roles.permissions })
    .from(roles)
    .where(eq(roles.id, serverId))
    .limit(1)

  let effective = everyoneRole?.permissions ?? 0n

  // Get all assigned roles for this user in this server
  const assignedRoles = await db
    .select({ permissions: roles.permissions })
    .from(memberRoles)
    .innerJoin(roles, eq(memberRoles.roleId, roles.id))
    .where(
      and(
        eq(memberRoles.userId, userId),
        eq(memberRoles.serverId, serverId),
      )
    )

  for (const role of assignedRoles) {
    effective |= role.permissions
  }

  return effective
}

export async function requireMember(
  userId: bigint,
  serverId: bigint,
): Promise<void> {
  const [member] = await db
    .select({ userId: members.userId })
    .from(members)
    .where(
      and(
        eq(members.userId, userId),
        eq(members.serverId, serverId),
      )
    )
    .limit(1)

  if (!member) {
    throw new ForbiddenError('You are not a member of this server')
  }
}

export async function requirePermission(
  userId: bigint,
  serverId: bigint,
  permission: bigint,
): Promise<void> {
  await requireMember(userId, serverId)

  const effective = await getEffectivePermissions(userId, serverId)
  if (!hasPermission(effective, permission)) {
    throw new ForbiddenError('Missing required permission')
  }
}

export async function isServerOwner(
  userId: bigint,
  serverId: bigint,
): Promise<boolean> {
  const [server] = await db
    .select({ ownerId: servers.ownerId })
    .from(servers)
    .where(eq(servers.id, serverId))
    .limit(1)

  return server?.ownerId === userId
}
