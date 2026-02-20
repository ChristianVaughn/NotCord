import { eq, and } from 'drizzle-orm'
import { db } from '../../config/database'
import { members } from '../../db/schema/members'
import { users } from '../../db/schema/users'
import { roles, memberRoles } from '../../db/schema/roles'
import { servers } from '../../db/schema/servers'
import { snowflakeToString } from '../../lib/snowflake'
import { NotFoundError, ForbiddenError } from '../../lib/errors'

export async function getServerMembers(serverId: bigint) {
  // Get all members with user info
  const memberRows = await db
    .select({
      userId: members.userId,
      serverId: members.serverId,
      nickname: members.nickname,
      joinedAt: members.joinedAt,
      username: users.username,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
      status: users.status,
    })
    .from(members)
    .innerJoin(users, eq(members.userId, users.id))
    .where(eq(members.serverId, serverId))

  // Get all role assignments for this server
  const roleAssignments = await db
    .select({
      userId: memberRoles.userId,
      roleId: roles.id,
      roleName: roles.name,
      roleColor: roles.color,
      rolePosition: roles.position,
    })
    .from(memberRoles)
    .innerJoin(roles, eq(memberRoles.roleId, roles.id))
    .where(eq(memberRoles.serverId, serverId))

  // Group roles by userId
  const rolesByUser = new Map<string, { id: string; name: string; color: string | null; position: number }[]>()
  for (const ra of roleAssignments) {
    const key = ra.userId.toString()
    if (!rolesByUser.has(key)) rolesByUser.set(key, [])
    rolesByUser.get(key)!.push({
      id: snowflakeToString(ra.roleId),
      name: ra.roleName,
      color: ra.roleColor,
      position: ra.rolePosition,
    })
  }

  return memberRows.map((m) => ({
    userId: snowflakeToString(m.userId),
    serverId: snowflakeToString(m.serverId),
    nickname: m.nickname,
    joinedAt: m.joinedAt.toISOString(),
    user: {
      id: snowflakeToString(m.userId),
      username: m.username,
      displayName: m.displayName,
      avatarUrl: m.avatarUrl,
      status: m.status,
    },
    roles: rolesByUser.get(m.userId.toString()) ?? [],
  }))
}

export async function kickMember(serverId: bigint, targetUserId: bigint) {
  // Check target is not the owner
  const [server] = await db
    .select({ ownerId: servers.ownerId })
    .from(servers)
    .where(eq(servers.id, serverId))
    .limit(1)

  if (!server) {
    throw new NotFoundError('Server not found')
  }

  if (server.ownerId === targetUserId) {
    throw new ForbiddenError('Cannot kick the server owner')
  }

  // Check that target is a member
  const [member] = await db
    .select({ userId: members.userId })
    .from(members)
    .where(
      and(eq(members.userId, targetUserId), eq(members.serverId, serverId))
    )
    .limit(1)

  if (!member) {
    throw new NotFoundError('Member not found')
  }

  // Remove role assignments first, then membership
  await db.transaction(async (tx) => {
    await tx
      .delete(memberRoles)
      .where(
        and(eq(memberRoles.userId, targetUserId), eq(memberRoles.serverId, serverId))
      )
    await tx
      .delete(members)
      .where(
        and(eq(members.userId, targetUserId), eq(members.serverId, serverId))
      )
  })
}

export async function leaveServer(serverId: bigint, userId: bigint) {
  // Check that user is not the owner
  const [server] = await db
    .select({ ownerId: servers.ownerId })
    .from(servers)
    .where(eq(servers.id, serverId))
    .limit(1)

  if (!server) {
    throw new NotFoundError('Server not found')
  }

  if (server.ownerId === userId) {
    throw new ForbiddenError('Server owner cannot leave. Transfer ownership or delete the server.')
  }

  // Check membership
  const [member] = await db
    .select({ userId: members.userId })
    .from(members)
    .where(
      and(eq(members.userId, userId), eq(members.serverId, serverId))
    )
    .limit(1)

  if (!member) {
    throw new NotFoundError('You are not a member of this server')
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(memberRoles)
      .where(
        and(eq(memberRoles.userId, userId), eq(memberRoles.serverId, serverId))
      )
    await tx
      .delete(members)
      .where(
        and(eq(members.userId, userId), eq(members.serverId, serverId))
      )
  })
}

export async function assignRole(
  serverId: bigint,
  targetUserId: bigint,
  roleId: bigint,
) {
  // Verify role belongs to server
  const [role] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(and(eq(roles.id, roleId), eq(roles.serverId, serverId)))
    .limit(1)

  if (!role) {
    throw new NotFoundError('Role not found in this server')
  }

  // Verify target is a member
  const [member] = await db
    .select({ userId: members.userId })
    .from(members)
    .where(
      and(eq(members.userId, targetUserId), eq(members.serverId, serverId))
    )
    .limit(1)

  if (!member) {
    throw new NotFoundError('Member not found')
  }

  // Insert (ignore conflict if already assigned)
  await db
    .insert(memberRoles)
    .values({ userId: targetUserId, serverId, roleId })
    .onConflictDoNothing()
}

export async function removeRole(
  serverId: bigint,
  targetUserId: bigint,
  roleId: bigint,
) {
  const [deleted] = await db
    .delete(memberRoles)
    .where(
      and(
        eq(memberRoles.userId, targetUserId),
        eq(memberRoles.serverId, serverId),
        eq(memberRoles.roleId, roleId),
      )
    )
    .returning()

  if (!deleted) {
    throw new NotFoundError('Role assignment not found')
  }
}
