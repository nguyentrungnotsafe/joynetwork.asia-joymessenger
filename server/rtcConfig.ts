import crypto from 'crypto';

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface RtcIceServersResponse {
  iceServers: IceServerEntry[];
  hasTurn: boolean;
  ttlSeconds: number;
  relayOnlyRecommended?: boolean;
}

const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
];

function splitUrls(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^(stun|stuns|turn|turns):/i.test(s));
}

export function generateEphemeralTurnCredentials(params: {
  uid: string;
  staticSecret: string;
  ttlSeconds: number;
  nowEpochSeconds?: number;
}): { username: string; credential: string; expiresAt: number } {
  const nowSec = Math.floor(params.nowEpochSeconds ?? Date.now() / 1000);
  const ttl = Math.max(60, Math.min(86400, Math.floor(params.ttlSeconds || 3600)));
  const expiresAt = nowSec + ttl;
  const safeUid = params.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'joy';
  const username = `${expiresAt}:${safeUid}`;
  const credential = crypto
    .createHmac('sha1', params.staticSecret)
    .update(username)
    .digest('base64');
  return { username, credential, expiresAt };
}

export function buildIceServerConfig(
  env: Record<string, string | undefined>,
  uid: string,
  options?: { relayOnly?: boolean; nowEpochSeconds?: number }
): RtcIceServersResponse {
  const ttlSeconds = Math.max(60, Math.min(86400, Number(env.TURN_TTL_SECONDS || 3600) || 3600));
  const stunUrls = splitUrls(env.STUN_URLS);
  const effectiveStun = stunUrls.length > 0 ? stunUrls : DEFAULT_STUN_URLS;

  const iceServers: IceServerEntry[] = [];
  if (!options?.relayOnly) {
    iceServers.push({ urls: effectiveStun });
  }

  let hasTurn = false;

  // Option 1: Full JSON array of custom ICE servers (server-only env var)
  if (env.TURN_ICE_SERVERS_JSON) {
    try {
      const parsed = JSON.parse(env.TURN_ICE_SERVERS_JSON);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && (typeof item.urls === 'string' || Array.isArray(item.urls))) {
            iceServers.push({
              urls: item.urls,
              ...(item.username ? { username: String(item.username) } : {}),
              ...(item.credential ? { credential: String(item.credential) } : {}),
            });
            hasTurn = true;
          }
        }
      }
    } catch {
      // Ignore malformed JSON and continue with explicit TURN_* vars
    }
  }

  // Option 2: Coturn REST API ephemeral HMAC credentials (recommended for production)
  const turnUrls = splitUrls(env.TURN_URLS);
  const staticSecret = (env.TURN_STATIC_SECRET || '').trim();
  const staticUser = (env.TURN_USERNAME || '').trim();
  const staticCred = (env.TURN_CREDENTIAL || '').trim();

  if (turnUrls.length > 0 && staticSecret) {
    const creds = generateEphemeralTurnCredentials({
      uid,
      staticSecret,
      ttlSeconds,
      nowEpochSeconds: options?.nowEpochSeconds,
    });
    iceServers.push({
      urls: turnUrls,
      username: creds.username,
      credential: creds.credential,
    });
    hasTurn = true;
  } else if (turnUrls.length > 0 && staticUser && staticCred) {
    // Option 3: Static TURN username/credential kept strictly server-side
    iceServers.push({
      urls: turnUrls,
      username: staticUser,
      credential: staticCred,
    });
    hasTurn = true;
  }

  if (options?.relayOnly && !hasTurn) {
    // Keep STUN only if no TURN is configured so the caller can surface a clean diagnostic
    iceServers.push({ urls: effectiveStun });
  }

  return {
    iceServers,
    hasTurn,
    ttlSeconds,
    relayOnlyRecommended: Boolean(options?.relayOnly && hasTurn),
  };
}
