import { RESERVED_AUTH_EMAIL_DOMAIN } from '../shared/validation';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto API is unavailable in this environment.');
  }
  return subtle;
}

export function buildUsernameAuthEmail(normalizedUsername: string): string {
  return `u.${normalizedUsername}@${RESERVED_AUTH_EMAIL_DOMAIN}`;
}

export function isSyntheticAuthEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.trim().toLowerCase().endsWith(`@${RESERVED_AUTH_EMAIL_DOMAIN}`);
}

async function deriveAesKey(normalizedUsername: string, password: string): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: encoder.encode(`joy-username-hint-v1:${normalizedUsername}`),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptAuthEmailForUsername(
  normalizedUsername: string,
  password: string,
  email: string
): Promise<{ encryptedEmail: string; iv: string }> {
  const subtle = getSubtleCrypto();
  const key = await deriveAesKey(normalizedUsername, password);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(email.trim().toLowerCase())
  );
  return {
    encryptedEmail: bytesToBase64(new Uint8Array(encrypted)),
    iv: bytesToBase64(iv),
  };
}

export async function decryptAuthEmailForUsername(
  normalizedUsername: string,
  password: string,
  encryptedEmail: string,
  iv: string
): Promise<string | null> {
  try {
    const subtle = getSubtleCrypto();
    const key = await deriveAesKey(normalizedUsername, password);
    const ivBytes = base64ToBytes(iv);
    const cipherBytes = base64ToBytes(encryptedEmail);
    const plainBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes as unknown as BufferSource },
      key,
      cipherBytes as unknown as BufferSource
    );
    const decoded = decoder.decode(plainBuf).trim().toLowerCase();
    return decoded || null;
  } catch {
    return null;
  }
}
