import { eq, and, inArray } from 'drizzle-orm'
import { db } from '../../config/database'
import { invites } from '../../db/schema/invites'
import { servers } from '../../db/schema/servers'
import { members } from '../../db/schema/members'
import { roles } from '../../db/schema/roles'
import { users } from '../../db/schema/users'
import { snowflakeToString } from '../../lib/snowflake'
import { NotFoundError, ForbiddenError, ConflictError, ValidationError } from '../../lib/errors'
import { ServerEvent } from '../gateway/gateway.events'
import { broadcastToServer } from '../gateway/gateway.handler'

const CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

function generateInviteCode(): string {
  let code = ''
  for (let i = 0; i < 8; i++) {
    code += CODE_CHARS.charAt(Math.floor(Math.random() * CODE_CHARS.length))
  }
  return code
}

function parseExpiresIn(expiresIn: string): Date | null {
  if (expiresIn === 'never') return null

  const match = expiresIn.match(/^(\d+)([hdwm])$/)
  if (!match) throw new ValidationError('Invalid expires_in format. Use "24h", "7d", "1w", "1m", or "never".')

  const amount = parseInt(match[1], 10)
  const unit = match[2]
  const now = new Date()

  switch (unit) {
    case 'h':
      now.setHours(now.getHours() + amount)
      break
    case 'd':
      now.setDate(now.getDate() + amount)
      break
    case 'w':
      now.setDate(now.getDate() + amount * 7)
      break
    case 'm':
      now.setMonth(now.getMonth() + amount)
      break
  }

  return now
}

export async function createInvite(
  serverId: bigint,
  creatorId: bigint,
  options: { max_uses?: number; expires_in?: string },
) {
  const code = generateInviteCode()
  const expiresAt = options.expires_in ? parseExpiresIn(options.expires_in) : null

  const [invite] = await db
    .insert(invites)
    .values({
      code,
      serverId,
      creatorId,
      maxUses: options.max_uses ?? null,
      expiresAt,
    })
    .returning()

  return formatInvite(invite)
}

export async function getInviteInfo(code: string) {
  const [invite] = await db
    .select()
    .from(invites)
    .where(eq(invites.code, code))
    .limit(1)

  if (!invite) {
    throw new NotFoundError('Invite not found')
  }

  // Get server info
  const [server] = await db
    .select({
      id: servers.id,
      name: servers.name,
      iconUrl: servers.iconUrl,
      description: servers.description,
    })
    .from(servers)
    .where(eq(servers.id, invite.serverId))
    .limit(1)

  if (!server) {
    throw new NotFoundError('Server not found')
  }

  // Get member count
  const memberRows = await db
    .select({ userId: members.userId })
    .from(members)
    .where(eq(members.serverId, invite.serverId))

  const isExpired = invite.expiresAt && invite.expiresAt < new Date()
  const isMaxUsed = invite.maxUses !== null && invite.uses >= invite.maxUses

  return {
    code: invite.code,
    server: {
      id: snowflakeToString(server.id),
      name: server.name,
      iconUrl: server.iconUrl,
      description: server.description,
      member_count: memberRows.length,
    },
    valid: !isExpired && !isMaxUsed,
    expires_at: invite.expiresAt?.toISOString() ?? null,
    max_uses: invite.maxUses,
    uses: invite.uses,
  }
}

export async function acceptInvite(code: string, userId: bigint) {
  const [invite] = await db
    .select()
    .from(invites)
    .where(eq(invites.code, code))
    .limit(1)

  if (!invite) {
    throw new NotFoundError('Invite not found')
  }

  // Check validity
  if (invite.expiresAt && invite.expiresAt < new Date()) {
    throw new ForbiddenError('This invite has expired')
  }
  if (invite.maxUses !== null && invite.uses >= invite.maxUses) {
    throw new ForbiddenError('This invite has reached its maximum uses')
  }

  // Check if already a member
  const [existingMember] = await db
    .select({ userId: members.userId })
    .from(members)
    .where(
      and(eq(members.userId, userId), eq(members.serverId, invite.serverId))
    )
    .limit(1)

  if (existingMember) {
    throw new ConflictError('You are already a member of this server')
  }

  // Add as member and increment uses
  await db.transaction(async (tx) => {
    await tx.insert(members).values({
      userId,
      serverId: invite.serverId,
    })
    await tx
      .update(invites)
      .set({ uses: invite.uses + 1 })
      .where(eq(invites.code, code))
  })

  // Fetch server info to return
  const [server] = await db
    .select()
    .from(servers)
    .where(eq(servers.id, invite.serverId))
    .limit(1)

  // Fetch user info for the event
  const [user] = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)

  // Broadcast MEMBER_JOIN to the server
  if (user) {
    broadcastToServer(snowflakeToString(invite.serverId), ServerEvent.MEMBER_JOIN, {
      server_id: snowflakeToString(invite.serverId),
      user: {
        id: snowflakeToString(user.id),
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
      },
    })
  }

  return {
    id: snowflakeToString(server.id),
    name: server.name,
    iconUrl: server.iconUrl,
    description: server.description,
    ownerId: snowflakeToString(server.ownerId),
    createdAt: server.createdAt.toISOString(),
  }
}

export async function getServerInvites(serverId: bigint) {
  const inviteRows = await db
    .select()
    .from(invites)
    .where(eq(invites.serverId, serverId))

  // Batch fetch creator info
  const creatorIds = [...new Set(inviteRows.map((i) => i.creatorId))]
  const creatorMap = new Map<string, { id: string; username: string }>()

  if (creatorIds.length > 0) {
    const creatorRows = await db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(inArray(users.id, creatorIds))

    for (const c of creatorRows) {
      creatorMap.set(snowflakeToString(c.id), {
        id: snowflakeToString(c.id),
        username: c.username,
      })
    }
  }

  return inviteRows.map((invite) => ({
    ...formatInvite(invite),
    creator: creatorMap.get(snowflakeToString(invite.creatorId)) ?? null,
  }))
}

export async function revokeInvite(serverId: bigint, code: string, userId: bigint, hasManageServer: boolean) {
  const [invite] = await db
    .select()
    .from(invites)
    .where(and(eq(invites.code, code), eq(invites.serverId, serverId)))
    .limit(1)

  if (!invite) {
    throw new NotFoundError('Invite not found')
  }

  // Must be creator or have MANAGE_SERVER
  if (invite.creatorId !== userId && !hasManageServer) {
    throw new ForbiddenError('Missing permission to revoke this invite')
  }

  await db.delete(invites).where(eq(invites.code, code))
}

function formatInvite(invite: typeof invites.$inferSelect) {
  return {
    code: invite.code,
    server_id: snowflakeToString(invite.serverId),
    creator_id: snowflakeToString(invite.creatorId),
    max_uses: invite.maxUses,
    uses: invite.uses,
    expires_at: invite.expiresAt?.toISOString() ?? null,
    created_at: invite.createdAt.toISOString(),
  }
}
