import { Elysia, t } from 'elysia'
import { jwt } from '@elysiajs/jwt'
import Redis from 'ioredis'
import { eq, and, inArray } from 'drizzle-orm'
import { env } from '../../config/env'
import { redis } from '../../config/redis'
import { db } from '../../config/database'
import { users } from '../../db/schema/users'
import { members } from '../../db/schema/members'
import { servers } from '../../db/schema/servers'
import { channels } from '../../db/schema/channels'
import { roles } from '../../db/schema/roles'
import { readStates } from '../../db/schema/readStates'
import { snowflakeToString } from '../../lib/snowflake'
import { getLatestMessageIds } from '../messages/messages.service'
import { getUserDmChannelIds } from '../dms/dms.service'
import { ClientOp, ServerEvent } from './gateway.events'
import type { ClientMessage, ReadyData } from './gateway.events'

const HEARTBEAT_INTERVAL = 30_000
const HEARTBEAT_TIMEOUT = 60_000
const TYPING_TTL = 5

interface ConnectedClient {
  ws: any
  userId: string
  username: string
  serverIds: Set<string>
  channelIds: Set<string>
  lastHeartbeat: number
  heartbeatTimer: ReturnType<typeof setTimeout> | null
}

// In-memory connection state
const connectedClients = new Map<string, ConnectedClient>()

// Dedicated Redis subscriber connection (pub/sub needs a separate connection)
let subscriber: Redis | null = null
const subscribedChannels = new Set<string>()
const pendingChannels = new Set<string>()

function getSubscriber(): Redis {
  if (!subscriber) {
    subscriber = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: 3,
      connectTimeout: 10000,
      family: 4, // Force IPv4 — Docker binds to 0.0.0.0, not IPv6
      retryStrategy(times) {
        return Math.min(times * 500, 5000)
      },
      lazyConnect: true,
    })
    subscriber.on('error', (err) => {
      console.error('[Gateway Redis Sub] Error:', err.message)
    })

    subscriber.on('message', (channel, message) => {
      handleRedisMessage(channel, message)
    })

    // When subscriber connects/reconnects, subscribe to all pending channels
    subscriber.on('ready', async () => {
      console.log('[Gateway] Redis subscriber ready')
      if (pendingChannels.size > 0) {
        const channels = [...pendingChannels]
        pendingChannels.clear()
        for (const ch of channels) {
          try {
            await subscriber!.subscribe(ch)
            subscribedChannels.add(ch)
          } catch {
            pendingChannels.add(ch)
          }
        }
        console.log(`[Gateway] Subscribed to ${subscribedChannels.size} channels`)
      }
    })
  }
  return subscriber
}

function handleRedisMessage(channel: string, message: string) {
  // channel format: events:channel:{channel_id}
  const match = channel.match(/^events:channel:(.+)$/)
  if (!match) return

  const channelId = match[1]

  // Forward to all connected clients subscribed to this channel
  for (const [, client] of connectedClients) {
    if (client.channelIds.has(channelId)) {
      try {
        client.ws.send(message)
      } catch {
        // Client may have disconnected
      }
    }
  }
}

async function subscribeToChannel(redisChannel: string) {
  if (subscribedChannels.has(redisChannel)) return

  const sub = getSubscriber()
  if (sub.status !== 'ready') {
    // Queue the channel for subscription when Redis connects
    pendingChannels.add(redisChannel)
    // Try to connect in background if not already connecting
    if (sub.status === 'wait') {
      sub.connect().catch(() => {})
    }
    return
  }

  try {
    await sub.subscribe(redisChannel)
    subscribedChannels.add(redisChannel)
  } catch {
    pendingChannels.add(redisChannel)
  }
}

async function maybeUnsubscribeChannel(redisChannel: string) {
  // Check if any connected client still needs this channel
  const channelId = redisChannel.replace('events:channel:', '')
  for (const [, client] of connectedClients) {
    if (client.channelIds.has(channelId)) return
  }

  // No clients need this channel anymore
  if (subscriber && subscribedChannels.has(redisChannel)) {
    await subscriber.unsubscribe(redisChannel)
    subscribedChannels.delete(redisChannel)
  }
}

function sendToClient(ws: any, event: string, data: unknown) {
  try {
    ws.send(JSON.stringify({ t: event, d: data }))
  } catch {
    // Client disconnected
  }
}

function startHeartbeatCheck(client: ConnectedClient) {
  if (client.heartbeatTimer) clearTimeout(client.heartbeatTimer)

  client.heartbeatTimer = setTimeout(() => {
    const elapsed = Date.now() - client.lastHeartbeat
    if (elapsed > HEARTBEAT_TIMEOUT) {
      console.log(`[Gateway] Heartbeat timeout for user ${client.userId}`)
      try {
        client.ws.close(4009, 'Heartbeat timeout')
      } catch {
        // Already closed
      }
    } else {
      startHeartbeatCheck(client)
    }
  }, HEARTBEAT_TIMEOUT)
}

async function buildReadyPayload(userId: string): Promise<ReadyData> {
  const userIdBig = BigInt(userId)

  // Fetch user info
  const [user] = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
      status: users.status,
    })
    .from(users)
    .where(eq(users.id, userIdBig))
    .limit(1)

  if (!user) throw new Error('User not found')

  // Fetch user's server memberships
  const memberServers = await db
    .select({
      serverId: members.serverId,
      serverName: servers.name,
      iconUrl: servers.iconUrl,
      ownerId: servers.ownerId,
    })
    .from(members)
    .innerJoin(servers, eq(members.serverId, servers.id))
    .where(eq(members.userId, userIdBig))

  const serverIds = memberServers.map((s) => s.serverId)

  // Fetch channels and roles for all servers
  let serverChannels: typeof channels.$inferSelect[] = []
  let serverRoles: typeof roles.$inferSelect[] = []

  if (serverIds.length > 0) {
    serverChannels = await db
      .select()
      .from(channels)
      .where(inArray(channels.serverId, serverIds))
      .orderBy(channels.position)

    serverRoles = await db
      .select()
      .from(roles)
      .where(inArray(roles.serverId, serverIds))
      .orderBy(roles.position)
  }

  // Group channels and roles by server
  const channelsByServer = new Map<string, typeof serverChannels>()
  for (const ch of serverChannels) {
    const key = ch.serverId.toString()
    if (!channelsByServer.has(key)) channelsByServer.set(key, [])
    channelsByServer.get(key)!.push(ch)
  }

  const rolesByServer = new Map<string, typeof serverRoles>()
  for (const r of serverRoles) {
    const key = r.serverId.toString()
    if (!rolesByServer.has(key)) rolesByServer.set(key, [])
    rolesByServer.get(key)!.push(r)
  }

  // Fetch read states
  const channelIds = serverChannels.map((c) => c.id)
  let readStateRows: { channelId: bigint; lastReadMessageId: bigint }[] = []
  if (channelIds.length > 0) {
    readStateRows = await db
      .select({
        channelId: readStates.channelId,
        lastReadMessageId: readStates.lastReadMessageId,
      })
      .from(readStates)
      .where(
        and(
          eq(readStates.userId, userIdBig),
          inArray(readStates.channelId, channelIds),
        )
      )
  }

  // Fetch presences for members in the same servers
  const presences: { user_id: string; status: string }[] = []
  if (serverIds.length > 0) {
    // Get unique member user IDs across all servers
    const serverMembers = await db
      .select({ userId: members.userId })
      .from(members)
      .where(inArray(members.serverId, serverIds))

    const uniqueMemberIds = [...new Set(serverMembers.map((m) => m.userId.toString()))]

    // Check Redis presence for each member
    for (const memberId of uniqueMemberIds) {
      if (memberId === userId) continue
      try {
        const status = await redis.get(`presence:${memberId}`)
        if (status && status !== 'offline') {
          presences.push({ user_id: memberId, status })
        }
      } catch {
        // Redis may be unavailable
      }
    }
  }

  return {
    user: {
      id: snowflakeToString(user.id),
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      status: user.status,
    },
    servers: memberServers.map((s) => ({
      id: snowflakeToString(s.serverId),
      name: s.serverName,
      iconUrl: s.iconUrl,
      ownerId: snowflakeToString(s.ownerId),
      channels: (channelsByServer.get(s.serverId.toString()) ?? []).map((ch) => ({
        id: snowflakeToString(ch.id),
        name: ch.name,
        type: ch.type,
        position: ch.position,
        categoryId: ch.categoryId ? snowflakeToString(ch.categoryId) : null,
      })),
      roles: (rolesByServer.get(s.serverId.toString()) ?? []).map((r) => ({
        id: snowflakeToString(r.id),
        name: r.name,
        color: r.color,
        position: r.position,
        permissions: r.permissions.toString(),
      })),
    })),
    read_states: readStateRows.map((rs) => ({
      channel_id: snowflakeToString(rs.channelId),
      last_read_message_id: snowflakeToString(rs.lastReadMessageId),
    })),
    presences,
  }
}

async function handleIdentify(client: ConnectedClient) {
  const ready = await buildReadyPayload(client.userId)

  // Populate the client's server and channel sets
  for (const server of ready.servers) {
    client.serverIds.add(server.id)
    for (const ch of server.channels) {
      client.channelIds.add(ch.id)
      // Subscribe to Redis events for this channel
      await subscribeToChannel(`events:channel:${ch.id}`)
    }
  }

  // Subscribe to DM channel events
  try {
    const dmChannelIds = await getUserDmChannelIds(BigInt(client.userId))
    for (const dmId of dmChannelIds) {
      const dmIdStr = dmId.toString()
      client.channelIds.add(dmIdStr)
      await subscribeToChannel(`events:channel:${dmIdStr}`)
    }
  } catch {
    // DM channels may fail to load, non-fatal
  }

  // Set presence in Redis
  try {
    await redis.set(`presence:${client.userId}`, 'online')
  } catch {
    // Redis may be unavailable
  }

  // Broadcast presence to other members
  broadcastPresence(client.userId, client.username, 'online', client.serverIds)

  sendToClient(client.ws, ServerEvent.READY, ready)
  client.lastHeartbeat = Date.now()
  startHeartbeatCheck(client)
}

async function handleHeartbeat(client: ConnectedClient) {
  client.lastHeartbeat = Date.now()
  sendToClient(client.ws, ServerEvent.HEARTBEAT_ACK, null)
}

async function handleTypingStart(client: ConnectedClient, channelId: string) {
  // Set typing indicator in Redis with TTL
  try {
    await redis.set(
      `typing:${channelId}:${client.userId}`,
      '1',
      'EX',
      TYPING_TTL,
    )
  } catch {
    // Redis may be unavailable
  }

  // Broadcast to other clients in the same channel
  for (const [, other] of connectedClients) {
    if (other.userId === client.userId) continue
    if (other.channelIds.has(channelId)) {
      sendToClient(other.ws, ServerEvent.TYPING_START, {
        channel_id: channelId,
        user_id: client.userId,
        username: client.username,
      })
    }
  }
}

async function handlePresenceUpdate(
  client: ConnectedClient,
  status: 'online' | 'idle' | 'dnd' | 'invisible',
) {
  const redisStatus = status === 'invisible' ? 'offline' : status
  try {
    await redis.set(`presence:${client.userId}`, redisStatus)
  } catch {
    // Redis may be unavailable
  }

  broadcastPresence(client.userId, client.username, redisStatus, client.serverIds)
}

function broadcastPresence(
  userId: string,
  username: string,
  status: string,
  serverIds: Set<string>,
) {
  for (const [, other] of connectedClients) {
    if (other.userId === userId) continue
    // Check if the other client shares any servers
    for (const serverId of serverIds) {
      if (other.serverIds.has(serverId)) {
        sendToClient(other.ws, ServerEvent.PRESENCE_UPDATE, {
          user_id: userId,
          status,
        })
        break // Only send once per client
      }
    }
  }
}

async function cleanupClient(client: ConnectedClient) {
  // Stop heartbeat timer
  if (client.heartbeatTimer) {
    clearTimeout(client.heartbeatTimer)
    client.heartbeatTimer = null
  }

  // Remove from connected clients
  connectedClients.delete(client.userId)

  // Update presence in Redis
  try {
    await redis.set(`presence:${client.userId}`, 'offline')
  } catch {
    // Redis may be unavailable
  }

  // Broadcast offline presence
  broadcastPresence(client.userId, client.username, 'offline', client.serverIds)

  // Clean up Redis subscriptions for channels no longer needed
  for (const channelId of client.channelIds) {
    await maybeUnsubscribeChannel(`events:channel:${channelId}`)
  }
}

export const gatewayHandler = new Elysia()
  .use(
    jwt({
      name: 'gatewayJwt',
      secret: env.JWT_SECRET,
    })
  )
  .ws('/gateway', {
    query: t.Object({
      token: t.String(),
    }),
    async beforeHandle({ query, gatewayJwt, set }) {
      const payload = await gatewayJwt.verify(query.token)
      if (!payload || !payload.sub) {
        set.status = 401
        throw new Error('Invalid token')
      }
    },
    async open(ws) {
      // Extract user ID from the validated token
      const query = ws.data.query as { token: string }
      const gatewayJwt = (ws.data as any).gatewayJwt
      const payload = await gatewayJwt.verify(query.token)

      if (!payload?.sub) {
        ws.close(4001, 'Invalid token')
        return
      }

      const userId = payload.sub as string

      // Fetch username
      const [user] = await db
        .select({ username: users.username })
        .from(users)
        .where(eq(users.id, BigInt(userId)))
        .limit(1)

      if (!user) {
        ws.close(4001, 'User not found')
        return
      }

      // Close existing connection for this user (only one connection per user)
      const existing = connectedClients.get(userId)
      if (existing) {
        try {
          existing.ws.close(4000, 'Session replaced')
        } catch {}
        await cleanupClient(existing)
      }

      const client: ConnectedClient = {
        ws,
        userId,
        username: user.username,
        serverIds: new Set(),
        channelIds: new Set(),
        lastHeartbeat: Date.now(),
        heartbeatTimer: null,
      }

      connectedClients.set(userId, client)

      // Auto-identify: build READY payload immediately
      try {
        await handleIdentify(client)
      } catch (err) {
        console.error('[Gateway] Failed to build READY payload:', err)
      }
    },
    async message(ws, message) {
      const raw = typeof message === 'string' ? message : JSON.stringify(message)
      let parsed: ClientMessage

      try {
        parsed = JSON.parse(raw)
      } catch {
        return // Invalid JSON, ignore
      }

      const query = ws.data.query as { token: string }
      const gatewayJwt = (ws.data as any).gatewayJwt
      const payload = await gatewayJwt.verify(query.token)
      if (!payload?.sub) return

      const client = connectedClients.get(payload.sub as string)
      if (!client) return

      switch (parsed.op) {
        case ClientOp.HEARTBEAT:
          await handleHeartbeat(client)
          break

        case ClientOp.TYPING_START:
          if (parsed.d?.channel_id) {
            await handleTypingStart(client, parsed.d.channel_id)
          }
          break

        case ClientOp.PRESENCE_UPDATE:
          if (parsed.d?.status) {
            await handlePresenceUpdate(client, parsed.d.status)
          }
          break

        case ClientOp.IDENTIFY:
          // Already auto-identified on connect, but handle if client sends again
          await handleIdentify(client)
          break
      }
    },
    async close(ws) {
      const query = ws.data.query as { token: string }
      const gatewayJwt = (ws.data as any).gatewayJwt

      try {
        const payload = await gatewayJwt.verify(query.token)
        if (payload?.sub) {
          const client = connectedClients.get(payload.sub as string)
          if (client) {
            await cleanupClient(client)
          }
        }
      } catch {
        // Token might be expired on disconnect, find by ws reference
        for (const [userId, client] of connectedClients) {
          if (client.ws === ws) {
            await cleanupClient(client)
            break
          }
        }
      }
    },
  })

// Broadcast an event directly to all connected clients subscribed to a channel
// This provides local delivery without going through Redis pub/sub
export function broadcastToChannel(channelId: string, event: string, data: unknown) {
  const message = JSON.stringify({ t: event, d: data })
  for (const [, client] of connectedClients) {
    if (client.channelIds.has(channelId)) {
      try {
        client.ws.send(message)
      } catch {
        // Client may have disconnected
      }
    }
  }
}

// Initialize the subscriber connection eagerly at startup
export async function initGatewaySubscriber(): Promise<void> {
  const sub = getSubscriber()
  try {
    await sub.connect()
    console.log('[Gateway] Redis subscriber connected')
  } catch {
    console.log('[Gateway] Redis subscriber connection failed (will retry on demand)')
  }
}

// Export for use in other modules (e.g., to check if a user is connected)
export function getConnectedClient(userId: string): ConnectedClient | undefined {
  return connectedClients.get(userId)
}

export function getConnectedClientCount(): number {
  return connectedClients.size
}

// Send an event directly to a specific user (if online)
export function sendToUser(userId: string, event: string, data: unknown) {
  const client = connectedClients.get(userId)
  if (client) {
    sendToClient(client.ws, event, data)
  }
}

// Subscribe an online user to a new channel (e.g., when a new DM is created)
export function subscribeUserToChannel(userId: string, channelId: string) {
  const client = connectedClients.get(userId)
  if (client) {
    client.channelIds.add(channelId)
    subscribeToChannel(`events:channel:${channelId}`).catch(() => {})
  }
}

// Broadcast an event to all connected clients in a given server
export function broadcastToServer(serverId: string, event: string, data: unknown) {
  const message = JSON.stringify({ t: event, d: data })
  for (const [, client] of connectedClients) {
    if (client.serverIds.has(serverId)) {
      try {
        client.ws.send(message)
      } catch {
        // Client may have disconnected
      }
    }
  }
}
