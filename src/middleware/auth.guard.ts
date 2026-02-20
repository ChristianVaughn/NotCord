import { Elysia } from 'elysia'
import { jwt } from '@elysiajs/jwt'
import { bearer } from '@elysiajs/bearer'
import { env } from '../config/env'
import { getUserById } from '../modules/auth/auth.service'

export const authGuard = new Elysia({ name: 'auth-guard' })
  .use(
    jwt({
      name: 'jwt',
      secret: env.JWT_SECRET,
      exp: env.JWT_ACCESS_EXPIRY,
    })
  )
  .use(bearer())
  .derive({ as: 'scoped' }, async ({ bearer, jwt, set }) => {
    if (!bearer) {
      set.status = 401
      throw new Error('Unauthorized')
    }

    const payload = await jwt.verify(bearer)
    if (!payload || !payload.sub) {
      set.status = 401
      throw new Error('Invalid token')
    }

    const user = await getUserById(payload.sub as string)
    return { user }
  })
