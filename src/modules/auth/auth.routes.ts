import { Elysia } from 'elysia'
import { jwt } from '@elysiajs/jwt'
import { bearer } from '@elysiajs/bearer'
import { env } from '../../config/env'
import {
  registerBody,
  loginBody,
  refreshBody,
  tokenResponse,
  userResponse,
  authErrorResponse,
} from './auth.schema'
import {
  registerUser,
  loginUser,
  storeRefreshToken,
  validateRefreshToken,
  rotateRefreshToken,
  getUserById,
} from './auth.service'
import { AppError } from '../../lib/errors'

export const authRoutes = new Elysia({ prefix: '/auth' })
  .use(
    jwt({
      name: 'jwt',
      secret: env.JWT_SECRET,
      exp: env.JWT_ACCESS_EXPIRY,
    })
  )
  .use(bearer())
  .onError(({ error, set }) => {
    if (error instanceof AppError) {
      set.status = error.status
      return error.toJSON()
    }
  })
  .post(
    '/register',
    async ({ body, jwt }) => {
      const user = await registerUser(body)

      const accessToken = await jwt.sign({ sub: user.id })
      const refreshToken = crypto.randomUUID()
      await storeRefreshToken(user.id, refreshToken)

      return { accessToken, refreshToken }
    },
    {
      body: registerBody,
      response: {
        200: tokenResponse,
        409: authErrorResponse,
      },
    }
  )
  .post(
    '/login',
    async ({ body, jwt }) => {
      const user = await loginUser(body.email, body.password)

      const accessToken = await jwt.sign({ sub: user.id })
      const refreshToken = crypto.randomUUID()
      await storeRefreshToken(user.id, refreshToken)

      return { accessToken, refreshToken }
    },
    {
      body: loginBody,
      response: {
        200: tokenResponse,
        401: authErrorResponse,
      },
    }
  )
  .post(
    '/refresh',
    async ({ body, jwt }) => {
      const userId = await validateRefreshToken(body.refreshToken)

      const accessToken = await jwt.sign({ sub: userId })
      const newRefreshToken = crypto.randomUUID()
      await rotateRefreshToken(body.refreshToken, userId, newRefreshToken)

      return { accessToken, refreshToken: newRefreshToken }
    },
    {
      body: refreshBody,
      response: {
        200: tokenResponse,
        401: authErrorResponse,
      },
    }
  )
  .get(
    '/me',
    async ({ bearer, jwt, set }) => {
      if (!bearer) {
        set.status = 401
        return { error: 'Unauthorized', code: 'UNAUTHORIZED', status: 401 }
      }

      const payload = await jwt.verify(bearer)
      if (!payload || !payload.sub) {
        set.status = 401
        return { error: 'Invalid token', code: 'UNAUTHORIZED', status: 401 }
      }

      const user = await getUserById(payload.sub as string)
      return user
    },
    {
      response: {
        200: userResponse,
        401: authErrorResponse,
      },
    }
  )
