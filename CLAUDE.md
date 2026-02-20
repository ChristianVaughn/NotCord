# CLAUDE.md — Nexus Backend

## Project Overview

**Codename:** Nexus (backend)
**What:** Backend API and real-time gateway for a Discord-like community platform.
**Stack:** Bun runtime, Elysia.js framework, PostgreSQL (relational data), MongoDB (messages), Redis (cache/pubsub/presence).
**ORM:** Drizzle ORM for PostgreSQL with `drizzle-typebox` for automatic Elysia validation model generation. Official MongoDB driver (`mongodb` package) for message storage.
**Validation:** Use `t` from `elysia` (Elysia's TypeBox fork) for all schemas. Drizzle table schemas convert to Elysia validation models via `drizzle-typebox` — this means the database schema IS the API validation AND the OpenAPI spec. Single source of truth.
**Frontend:** A separate SvelteKit project connects to this backend. CORS must allow the frontend dev server (default `http://localhost:5173`).
**Developer context:** The developer is backend-focused with experience in PHP, SQL Server, and containerized services. This is a TypeScript/Bun project.

---

## Architecture Overview

```
Client (SvelteKit)
  │
  ├── HTTP REST ──────► Elysia API Server
  │                         ├── PostgreSQL (users, servers, channels, roles, members)
  │                         ├── MongoDB (messages, reactions)
  │                         └── Redis (session cache, rate limiting)
  │
  └── WebSocket ──────► Elysia Gateway
                            ├── Redis Pub/Sub (event distribution)
                            └── Redis (presence, typing indicators)
```

### Data Store Responsibilities

**PostgreSQL (relational, transactional):**
- users (accounts, profiles, settings)
- servers (communities)
- channels (text/voice within servers)
- members (user-server membership)
- roles (server roles with permissions)
- member_roles (role assignments)
- read_states (last read message per user per channel)
- friendships (friend relationships, pending/accepted/blocked)
- invites (server invite links)
- dm_channels (direct message channel mappings)

**MongoDB (append-heavy, denormalized):**
- messages (partitioned logically by channel_id, queried in reverse chronological order)
- message_reactions (stored as subdocuments on messages or separate collection)

Design MongoDB documents with `channel_id` as the logical partition key. Always query messages by `channel_id` + sort by `_id` descending. This access pattern mirrors what ScyllaDB/Cassandra expects, making future migration mechanical if needed.

**Redis (ephemeral, real-time):**
- Pub/Sub channels for WebSocket event distribution
- Presence (online/idle/dnd status, per-user)
- Typing indicators (TTL-based keys)
- Rate limiting counters
- Refresh token storage (with TTL expiry)
- Session/auth cache

---

## ID Strategy

Use **Snowflake IDs** for all primary keys across both databases. Snowflake IDs are 64-bit integers that encode a timestamp, worker ID, and sequence number. This means:
- IDs are sortable by creation time (no need for a separate `created_at` index for ordering)
- IDs are unique across distributed systems
- IDs can be used to extract the creation timestamp without a database query

Implement a snowflake generator in `src/lib/snowflake.ts`. Use a custom epoch (e.g., Jan 1 2025) to maximize the timestamp range.

---

## API Design

### Authentication
- `POST /auth/register` — email, username, password → JWT access + refresh tokens
- `POST /auth/login` — email, password → JWT access + refresh tokens
- `POST /auth/refresh` — refresh token → new access token
- `GET /auth/me` — returns current user profile

Access tokens: short-lived (15 min), stored in memory on client.
Refresh tokens: long-lived (7 days), stored in Redis with TTL, rotated on use.

### REST Endpoints (all require auth unless noted)

**Users:**
- `GET /users/:id` — get user profile
- `PATCH /users/@me` — update own profile (displayName, bio, avatar, etc.)
- `GET /users/@me/settings` — get user settings
- `PATCH /users/@me/settings` — update user settings

**Servers:**
- `POST /servers` — create server
- `GET /servers/:id` — get server info
- `PATCH /servers/:id` — update server (owner/admin only)
- `DELETE /servers/:id` — delete server (owner only)
- `GET /servers/:id/channels` — list channels
- `GET /servers/:id/members` — list members
- `GET /servers/:id/roles` — list roles
- `POST /servers/:id/join` — join via invite
- `POST /servers/:id/leave` — leave server

**Channels:**
- `POST /servers/:serverId/channels` — create channel
- `PATCH /channels/:id` — update channel
- `DELETE /channels/:id` — delete channel

**Messages (MongoDB-backed):**
- `GET /channels/:id/messages?limit=50&before=SNOWFLAKE_ID` — fetch history (cursor-based pagination)
- `POST /channels/:id/messages` — send message
- `PATCH /messages/:id` — edit message (author only)
- `DELETE /messages/:id` — delete message (author or has permission)
- `PUT /messages/:id/reactions/:emoji` — add reaction
- `DELETE /messages/:id/reactions/:emoji` — remove reaction

**Members & Roles:**
- `PUT /servers/:id/members/:userId/roles/:roleId` — assign role
- `DELETE /servers/:id/members/:userId/roles/:roleId` — remove role
- `POST /servers/:id/roles` — create role
- `PATCH /servers/:id/roles/:roleId` — update role
- `DELETE /servers/:id/roles/:roleId` — delete role
- `DELETE /servers/:id/members/:userId` — kick member

**Friends:**
- `GET /users/@me/friends` — list friends
- `POST /users/@me/friends` — send friend request
- `PUT /users/@me/friends/:userId` — accept friend request
- `DELETE /users/@me/friends/:userId` — remove friend or decline request

**Invites:**
- `POST /servers/:id/invites` — create invite
- `GET /invites/:code` — get invite info (public, no auth required)
- `POST /invites/:code/accept` — accept invite (requires auth)

**DMs:**
- `GET /users/@me/channels` — list DM channels
- `POST /users/@me/channels` — create/open DM with a user

### WebSocket Gateway

Single WebSocket connection per client at `/gateway`.

**Elysia WebSocket pattern:**
```typescript
app.ws('/gateway', {
  // Validate auth token before upgrading connection
  query: t.Object({
    token: t.String()
  }),
  beforeHandle({ query }) {
    // Validate JWT before WebSocket upgrade
    // Reject unauthorized connections here
  },
  open(ws) {
    // Connection established, send READY payload
  },
  message(ws, message) {
    // Handle client events (HEARTBEAT, PRESENCE_UPDATE, etc.)
  },
  close(ws) {
    // Clean up presence, unsubscribe from Redis channels
  }
})
```

**Client -> Server events:**
- `IDENTIFY` — sent after connecting, includes auth token. Server responds with READY payload.
- `HEARTBEAT` — keep-alive ping (every 30 seconds)
- `PRESENCE_UPDATE` — client status change (online/idle/dnd/invisible)
- `TYPING_START` — user started typing in a channel
- `VOICE_STATE_UPDATE` — future use

**Server → Client events:**
- `READY` — sent after IDENTIFY, includes user info, server list, channel list, read states, initial presence
- `HEARTBEAT_ACK` — response to heartbeat
- `MESSAGE_CREATE` — new message in a subscribed channel
- `MESSAGE_UPDATE` — message edited
- `MESSAGE_DELETE` — message deleted
- `REACTION_ADD` — reaction added to a message
- `REACTION_REMOVE` — reaction removed
- `TYPING_START` — someone is typing
- `PRESENCE_UPDATE` — someone's status changed
- `CHANNEL_CREATE/UPDATE/DELETE` — channel changes
- `MEMBER_JOIN/LEAVE` — membership changes
- `SERVER_UPDATE` — server info changed

**Event distribution pattern:**
1. API endpoint handles the action (e.g., POST message)
2. Writes to database
3. Publishes event to Redis pub/sub channel (e.g., `channel:123:messages`)
4. Gateway process subscribes to relevant Redis channels
5. Gateway pushes event to connected WebSocket clients who are members of that server

---

## Project Structure

```
nexus-backend/
  src/
    index.ts                    -- Elysia app entry, plugin registration, server start
    config/
      env.ts                    -- environment variable validation
      database.ts               -- PostgreSQL connection (Drizzle)
      mongodb.ts                -- MongoDB connection
      redis.ts                  -- Redis connection
    db/
      schema/                   -- Drizzle table definitions
        users.ts
        servers.ts
        channels.ts
        members.ts
        roles.ts
        friendships.ts
        invites.ts
        readStates.ts
      utils.ts                  -- spread utility for drizzle-typebox (copy from Elysia docs)
      model.ts                  -- singleton for insert/select schemas derived from tables
      migrations/               -- Drizzle-generated SQL migrations
    modules/
      auth/
        auth.routes.ts          -- Elysia route group
        auth.service.ts         -- business logic
        auth.schema.ts          -- TypeBox request/response schemas
      users/
        users.routes.ts
        users.service.ts
        users.schema.ts
      servers/
        servers.routes.ts
        servers.service.ts
        servers.schema.ts
      channels/
        channels.routes.ts
        channels.service.ts
        channels.schema.ts
      messages/
        messages.routes.ts
        messages.service.ts     -- reads/writes MongoDB
        messages.schema.ts
      members/
        members.routes.ts
        members.service.ts
        members.schema.ts
      friends/
        friends.routes.ts
        friends.service.ts
        friends.schema.ts
      gateway/
        gateway.handler.ts      -- WebSocket connection management
        gateway.events.ts       -- event type definitions
        gateway.publisher.ts    -- Redis pub/sub publishing
        gateway.subscriber.ts   -- Redis pub/sub subscription
    middleware/
      auth.guard.ts             -- JWT validation via @elysiajs/bearer + @elysiajs/jwt
      rateLimit.ts              -- rate limiting middleware
      permissions.ts            -- permission checking helpers
    lib/
      snowflake.ts              -- snowflake ID generator
      permissions.ts            -- bitfield permission utilities
      errors.ts                 -- standardized error responses
      validators.ts             -- shared validation helpers
    types/
      index.ts                  -- shared TypeScript types
      gateway.ts                -- WebSocket event types
      permissions.ts            -- permission flag constants
  docker-compose.yml            -- PostgreSQL, MongoDB, Redis
  drizzle.config.ts             -- Drizzle migration config
  .env                          -- local environment variables
  .env.example                  -- documented env template
  CLAUDE.md                     -- this file
```

---

## Module Conventions

### Route files (`*.routes.ts`)
- Export an Elysia instance/plugin that defines routes
- Routes only handle request parsing, call service functions, return responses
- Use `t` from `elysia` for request body, params, query, and response validation
- Use per-status response schemas for typed error handling:
  ```typescript
  .post('/example', ({ body, status }) => {
    const result = someService(body)
    if (!result) return status(404, { error: 'Not found' })
    return result
  }, {
    body: t.Object({ name: t.String() }),
    response: {
      200: t.Object({ id: t.String(), name: t.String() }),
      404: t.Object({ error: t.String() })
    }
  })
  ```
- Use `@elysiajs/bearer` plugin to extract Bearer tokens
- Apply auth guard via Elysia's `.guard()` or `.macro()` for protected routes

### Service files (`*.service.ts`)
- Contain all business logic
- Interact with databases (Drizzle for PostgreSQL, MongoDB driver for messages)
- Throw standardized errors that routes can catch
- Never access request/response objects directly

### Schema files (`*.schema.ts`)
- Use `import { t } from 'elysia'` for all validation schemas (NOT raw TypeBox)
- Use `drizzle-typebox` to convert Drizzle table definitions into Elysia validation models:
  ```typescript
  import { t } from 'elysia'
  import { createInsertSchema, createSelectSchema } from 'drizzle-typebox'
  import { users } from '../db/schema/users'

  // Convert Drizzle schema to Elysia validation
  const _insertUser = createInsertSchema(users, {
    email: t.String({ format: 'email' })
  })

  // Always assign to a variable first to avoid infinite type instantiation
  export const createUserBody = t.Omit(_insertUser, ['id', 'createdAt', 'passwordHash'])
  export const userResponse = createSelectSchema(users)
  ```
- IMPORTANT: Always assign `createInsertSchema`/`createSelectSchema` result to a variable BEFORE using `t.Pick`/`t.Omit` to avoid TypeScript infinite type instantiation errors
- These serve as the API contract and automatically generate OpenAPI documentation

---

## Permission System

Permissions use a **bitfield** stored as a BIGINT on roles. Each permission is a bit flag:

```typescript
export const Permissions = {
  VIEW_CHANNELS:     1n << 0n,
  SEND_MESSAGES:     1n << 1n,
  ATTACH_FILES:      1n << 2n,
  ADD_REACTIONS:     1n << 3n,
  MANAGE_MESSAGES:   1n << 4n,
  MANAGE_CHANNELS:   1n << 5n,
  MANAGE_ROLES:      1n << 6n,
  KICK_MEMBERS:      1n << 7n,
  BAN_MEMBERS:       1n << 8n,
  MANAGE_SERVER:     1n << 9n,
  ADMINISTRATOR:     1n << 10n,  // bypasses all permission checks
} as const;
```

A user's effective permissions in a channel = base role permissions | assigned role permissions | channel-specific overrides.

---

## MongoDB Message Document Shape

```typescript
interface MessageDocument {
  _id: Long;              // snowflake ID (use MongoDB Long type)
  channel_id: Long;
  author_id: Long;
  content: string;
  attachments: Attachment[];  // flexible array of embed types
  reactions: {
    emoji: string;          // emoji identifier
    user_ids: Long[];       // who reacted
    count: number;
  }[];
  edited_at: Date | null;
  created_at: Date;
}
```

**Indexes:**
```javascript
// Primary query pattern: fetch messages in a channel, newest first
db.messages.createIndex({ channel_id: 1, _id: -1 });

// For editing/deleting by ID
db.messages.createIndex({ _id: 1 });
```

**Query patterns:**
```typescript
// Fetch latest 50 messages in a channel
db.messages.find({ channel_id }).sort({ _id: -1 }).limit(50)

// Fetch messages before a cursor (infinite scroll)
db.messages.find({ channel_id, _id: { $lt: beforeId } }).sort({ _id: -1 }).limit(50)
```

---

## Environment Variables

```env
# Server
PORT=3000
NODE_ENV=development

# PostgreSQL
DATABASE_URL=postgresql://nexus:nexus@localhost:5432/nexus

# MongoDB
MONGODB_URL=mongodb://nexus:nexus@localhost:27017/nexus?authSource=admin

# Redis
REDIS_URL=redis://localhost:6379

# Auth
JWT_SECRET=your-secret-key-change-in-production
JWT_ACCESS_EXPIRY=15m
JWT_REFRESH_EXPIRY=7d

# Snowflake
WORKER_ID=1
```

---

## Docker Compose

```yaml
version: '3.8'
services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: nexus
      POSTGRES_PASSWORD: nexus
      POSTGRES_DB: nexus
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data

  mongodb:
    image: mongo:7
    environment:
      MONGO_INITDB_ROOT_USERNAME: nexus
      MONGO_INITDB_ROOT_PASSWORD: nexus
    ports:
      - "27017:27017"
    volumes:
      - mongodata:/data/db

  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
    volumes:
      - redisdata:/data

volumes:
  pgdata:
  mongodata:
  redisdata:
```

---

## Coding Conventions

1. **Use `async/await` everywhere** — no callbacks, no `.then()` chains.
2. **Errors use standardized format** — `{ error: string, code: string, status: number }`.
3. **All IDs are snowflake BigInts** — serialize as strings in JSON responses to avoid JS number precision loss.
4. **Validate all input** with `t` from `elysia` on routes — never trust client data.
5. **Service functions are unit-testable** — they take explicit dependencies, not global imports.
6. **Database queries go in service files only** — routes never directly query databases.
7. **Log meaningful events** — connection status, errors, auth failures. Use `console.log` for now (structured logging later).
8. **No emoji or unicode symbols in code.**
9. **Always use `import { t } from 'elysia'`** for validation — never import TypeBox directly.
10. **Derive validation schemas from Drizzle tables** via `drizzle-typebox` whenever possible to maintain single source of truth.

---

## Dependencies

**Required packages:**
```bash
bun add elysia @elysiajs/jwt @elysiajs/cors @elysiajs/bearer drizzle-orm drizzle-typebox postgres mongodb ioredis
bun add -d drizzle-kit
```

**Critical: Pin `@sinclair/typebox` version.** There may be a symbol mismatch between `drizzle-typebox` and Elysia's built-in TypeBox. Check the version Elysia uses and pin it:
```bash
grep "@sinclair/typebox" node_modules/elysia/package.json
```
Then add to `package.json`:
```json
{
  "overrides": {
    "@sinclair/typebox": "THE_VERSION_FROM_ABOVE"
  }
}
```

---

## Do NOT

- Use Prisma (use Drizzle ORM for PostgreSQL)
- Store messages in PostgreSQL (messages go in MongoDB)
- Use WebSocket for sending messages (use HTTP POST, WebSocket is for server->client push only)
- Store passwords in plain text (use `Bun.password.hash`)
- Trust client-provided IDs without validation
- Return internal errors to clients (catch and return generic messages)
- Use `any` type in TypeScript
- Install dependencies without confirming they're needed
- Import TypeBox directly (`@sinclair/typebox`) — always use `t` from `elysia`
- Nest `createInsertSchema`/`createSelectSchema` inside `t.Pick`/`t.Omit` — assign to variable first to avoid infinite type instantiation

## DO

- Reference this file before writing any module
- Use snowflake IDs for all entities across both databases
- Validate permissions before every state-changing operation
- Publish events to Redis after successful database writes
- Keep service functions pure and testable
- Use database transactions for operations that touch multiple PostgreSQL tables
- Design MongoDB queries with the index in mind (always filter by channel_id first)
- Handle WebSocket disconnections gracefully (clean up presence, subscriptions)
- Use `drizzle-typebox` `spread` utility (from Elysia docs) for clean schema derivation
- Use Elysia's per-status response schemas (`response: { 200: ..., 404: ... }`) for typed error handling
- Use `@elysiajs/bearer` to extract Bearer tokens from Authorization header
