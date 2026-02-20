// Client -> Server opcodes
export const ClientOp = {
  IDENTIFY: 'IDENTIFY',
  HEARTBEAT: 'HEARTBEAT',
  PRESENCE_UPDATE: 'PRESENCE_UPDATE',
  TYPING_START: 'TYPING_START',
  VOICE_STATE_UPDATE: 'VOICE_STATE_UPDATE',
} as const

export type ClientOpType = (typeof ClientOp)[keyof typeof ClientOp]

// Server -> Client event names
export const ServerEvent = {
  READY: 'READY',
  HEARTBEAT_ACK: 'HEARTBEAT_ACK',
  MESSAGE_CREATE: 'MESSAGE_CREATE',
  MESSAGE_UPDATE: 'MESSAGE_UPDATE',
  MESSAGE_DELETE: 'MESSAGE_DELETE',
  REACTION_ADD: 'REACTION_ADD',
  REACTION_REMOVE: 'REACTION_REMOVE',
  TYPING_START: 'TYPING_START',
  PRESENCE_UPDATE: 'PRESENCE_UPDATE',
  CHANNEL_CREATE: 'CHANNEL_CREATE',
  CHANNEL_UPDATE: 'CHANNEL_UPDATE',
  CHANNEL_DELETE: 'CHANNEL_DELETE',
  MEMBER_JOIN: 'MEMBER_JOIN',
  MEMBER_LEAVE: 'MEMBER_LEAVE',
  SERVER_UPDATE: 'SERVER_UPDATE',
  FRIEND_REQUEST_CREATE: 'FRIEND_REQUEST_CREATE',
  FRIEND_REQUEST_ACCEPT: 'FRIEND_REQUEST_ACCEPT',
  FRIEND_REMOVE: 'FRIEND_REMOVE',
} as const

export type ServerEventType = (typeof ServerEvent)[keyof typeof ServerEvent]

// Client -> Server message types
export type IdentifyPayload = {
  op: typeof ClientOp.IDENTIFY
  d: { token: string }
}

export type HeartbeatPayload = {
  op: typeof ClientOp.HEARTBEAT
}

export type PresenceUpdatePayload = {
  op: typeof ClientOp.PRESENCE_UPDATE
  d: { status: 'online' | 'idle' | 'dnd' | 'invisible' }
}

export type TypingStartPayload = {
  op: typeof ClientOp.TYPING_START
  d: { channel_id: string }
}

export type ClientMessage =
  | IdentifyPayload
  | HeartbeatPayload
  | PresenceUpdatePayload
  | TypingStartPayload

// Server -> Client message types
export type ServerMessage = {
  t: ServerEventType
  d: unknown
}

export type ReadyData = {
  user: {
    id: string
    username: string
    displayName: string
    avatarUrl: string | null
    status: string
  }
  servers: {
    id: string
    name: string
    iconUrl: string | null
    ownerId: string
    channels: {
      id: string
      name: string
      type: string
      position: number
      categoryId: string | null
    }[]
    roles: {
      id: string
      name: string
      color: string | null
      position: number
      permissions: string
    }[]
  }[]
  read_states: {
    channel_id: string
    last_read_message_id: string
  }[]
  presences: {
    user_id: string
    status: string
  }[]
}

export type MessageCreateData = {
  id: string
  channel_id: string
  author: {
    id: string
    username: string
    displayName: string
    avatarUrl: string | null
  }
  content: string
  attachments: unknown[]
  reactions: unknown[]
  edited_at: string | null
  created_at: string
}

export type MessageUpdateData = {
  id: string
  channel_id: string
  content: string
  edited_at: string
}

export type MessageDeleteData = {
  id: string
  channel_id: string
}

export type ReactionData = {
  message_id: string
  channel_id: string
  user_id: string
  emoji: string
}

export type TypingStartData = {
  channel_id: string
  user_id: string
  username: string
}

export type PresenceData = {
  user_id: string
  status: string
}
