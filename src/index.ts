import { Elysia } from 'elysia'
import { cors } from '@elysiajs/cors'
import { env } from './config/env'
import { checkPostgres } from './config/database'
import { connectMongo, checkMongo } from './config/mongodb'
import { connectRedis, checkRedis } from './config/redis'
import { authRoutes } from './modules/auth/auth.routes'
import { serverRoutes } from './modules/servers/servers.routes'
import { channelRoutes } from './modules/channels/channels.routes'
import { memberRoutes } from './modules/members/members.routes'
import { roleRoutes } from './modules/roles/roles.routes'
import { messageRoutes } from './modules/messages/messages.routes'
import { readStateRoutes } from './modules/messages/readstates.routes'
import { friendRoutes } from './modules/friends/friends.routes'
import { dmRoutes } from './modules/dms/dms.routes'
import { inviteRoutes, invitePublicRoutes } from './modules/invites/invites.routes'
import { gatewayHandler, initGatewaySubscriber } from './modules/gateway/gateway.handler'
import { AppError } from './lib/errors'
import { setupMongoCollections } from './config/mongodb'

const app = new Elysia()
  .use(
    cors({
      origin: ['http://localhost:5173'],
      credentials: true,
    })
  )
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  .get('/health', async () => {
    const [pg, mongo, redisOk] = await Promise.all([
      checkPostgres(),
      checkMongo(),
      checkRedis(),
    ])

    const healthy = pg && mongo && redisOk
    return {
      status: healthy ? 'ok' : 'degraded',
      services: {
        postgres: pg ? 'connected' : 'disconnected',
        mongodb: mongo ? 'connected' : 'disconnected',
        redis: redisOk ? 'connected' : 'disconnected',
      },
    }
  })
  .use(authRoutes)
  .use(serverRoutes)
  .use(channelRoutes)
  .use(memberRoutes)
  .use(roleRoutes)
  .use(messageRoutes)
  .use(readStateRoutes)
  .use(friendRoutes)
  .use(dmRoutes)
  .use(invitePublicRoutes)
  .use(inviteRoutes)
  .use(gatewayHandler)

// Initialize connections and start server
async function start() {
  console.log('Connecting to services...')

  await Promise.allSettled([
    checkPostgres(),
    connectMongo().then(async (connected) => {
      if (connected) await setupMongoCollections()
      return connected
    }),
    connectRedis().then(async (connected) => {
      if (connected) await initGatewaySubscriber()
      return connected
    }),
  ])

  app.listen(Number(env.PORT))

  console.log(`Nexus backend running at ${app.server?.hostname}:${app.server?.port}`)
}

start().catch((err) => {
  console.error('Failed to start server:', err)
  process.exit(1)
})

export type App = typeof app
