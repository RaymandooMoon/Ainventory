/**
 * server/fieldCrypto.js
 * ---------------------------------------------------------------------------
 * Reusable AES-256-GCM field encryption following docs/PII_FIELD_ENCRYPTION.md.
 *
 * Stored envelope format:
 *   enc:v1:<keyId>:<iv>:<tag>:<ciphertext>   (base64url binary segments)
 *
 * Security invariants:
 *   - Fresh 12-byte random IV per encryption; 16-byte GCM authentication tag.
 *   - Mandatory AAD binding (e.g. `table.column.rowId.u<userId>`) blocks
 *     transplanting ciphertext across rows, columns, or users.
 *   - Production fails closed unless PII_FIELD_ENCRYPTION_KEY or
 *     AI_CREDENTIAL_ENCRYPTION_KEY (>= 32 chars) is configured.
 *   - Never includes plaintext, ciphertext, or key material in Error messages.
 */
import crypto from 'node:crypto';

export const FIELD_ENC_PREFIX = 'enc:v1:';
const AES_256_KEY_BYTES = 32;
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const KEY_ID_RE = /^[a-zA-Z0-9_-]{1,24}$/;

function isProductionRuntime(env = process.env) {
  return (
    env.NODE_ENV === 'production' ||
    Boolean(env.K_SERVICE) ||
    env.RENDER === 'true'
  );
}

function deriveDedicatedKey(raw, isProd, envName) {
  if (isProd && raw.length < 32) {
    throw new Error(`${envName} must be at least 32 characters in production`);
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(`ainventory:pii-field:v1:${raw}`).digest();
}

function deriveAiFallbackKey(raw, isProd, envName) {
  if (isProd && raw.length < 32) {
    throw new Error(`${envName} must be at least 32 characters in production`);
  }
  // Domain-separated subkey so PII fields never share the raw AI-credential key bytes.
  return crypto.createHash('sha256').update(`ainventory:pii-field:from-ai-cred:v1:${raw}`).digest();
}

function deriveDevFallbackKey(seed) {
  return crypto.createHash('sha256').update(`ainventory:pii-field:dev:${seed}`).digest();
}

function resolvePrimaryKey(env = process.env) {
  const isProd = isProductionRuntime(env);
  const rawKeyId = String(env.PII_FIELD_ENCRYPTION_KEY_ID || 'k1').trim();
  const keyId = KEY_ID_RE.test(rawKeyId) ? rawKeyId : 'k1';

  const dedicated = String(env.PII_FIELD_ENCRYPTION_KEY || '').trim();
  if (dedicated) {
    return {
      keyId,
      key: deriveDedicatedKey(dedicated, isProd, 'PII_FIELD_ENCRYPTION_KEY'),
    };
  }

  const sharedAi = String(env.AI_CREDENTIAL_ENCRYPTION_KEY || '').trim();
  if (sharedAi) {
    return {
      keyId,
      key: deriveAiFallbackKey(sharedAi, isProd, 'AI_CREDENTIAL_ENCRYPTION_KEY'),
    };
  }

  if (isProd) {
    throw new Error('PII_FIELD_ENCRYPTION_KEY is required in production');
  }

  const fallbackSeed = String(env.SESSION_SECRET || 'ainventory-local-dev-pii-field-key');
  return {
    keyId,
    key: deriveDevFallbackKey(fallbackSeed),
  };
}

function resolveCandidateKeys(targetKeyId, env = process.env) {
  const isProd = isProductionRuntime(env);
  /** @type {Buffer[]} */
  const keys = [];
  let configError = false;

  const pushKey = (key) => {
    if (!Buffer.isBuffer(key) || key.length !== AES_256_KEY_BYTES) return;
    if (!keys.some((existing) => existing.equals(key))) {
      keys.push(key);
    }
  };

  try {
    const primary = resolvePrimaryKey(env);
    if (primary.keyId === targetKeyId) {
      pushKey(primary.key);
    }
  } catch {
    configError = true;
  }

  const prevRaw = String(env.PII_FIELD_ENCRYPTION_PREVIOUS_KEYS || '').trim();
  if (prevRaw) {
    for (const entry of prevRaw.split(',')) {
      const clean = entry.trim();
      const sep = clean.indexOf(':');
      if (sep <= 0) continue;
      const prevId = clean.slice(0, sep).trim();
      const prevSecret = clean.slice(sep + 1).trim();
      if (prevId !== targetKeyId || !KEY_ID_RE.test(prevId) || !prevSecret) continue;
      try {
        if (prevSecret.startsWith('ai-cred:')) {
          const aiSecret = prevSecret.slice('ai-cred:'.length).trim();
          if (aiSecret) {
            pushKey(deriveAiFallbackKey(aiSecret, isProd, 'PII_FIELD_ENCRYPTION_PREVIOUS_KEYS'));
          }
        } else if (prevSecret.startsWith('dev:')) {
          if (!isProd) {
            const devSeed = prevSecret.slice('dev:'.length).trim();
            if (devSeed) pushKey(deriveDevFallbackKey(devSeed));
          }
        } else {
          pushKey(deriveDedicatedKey(prevSecret, isProd, 'PII_FIELD_ENCRYPTION_PREVIOUS_KEYS'));
          pushKey(deriveAiFallbackKey(prevSecret, isProd, 'PII_FIELD_ENCRYPTION_PREVIOUS_KEYS'));
          if (!isProd) {
            pushKey(deriveDevFallbackKey(prevSecret));
          }
        }
      } catch {
        configError = true;
      }
    }
  }

  // Rotation away from fallback keys: keep decrypting rows encrypted under the AI-credential
  // subkey or local dev fallback even after a dedicated PII key (and/or new keyId) is set.
  const sharedAi = String(env.AI_CREDENTIAL_ENCRYPTION_KEY || '').trim();
  if (sharedAi) {
    try {
      pushKey(deriveAiFallbackKey(sharedAi, isProd, 'AI_CREDENTIAL_ENCRYPTION_KEY'));
    } catch {
      configError = true;
    }
  }

  if (!isProd) {
    const devSeed = String(env.SESSION_SECRET || 'ainventory-local-dev-pii-field-key');
    pushKey(deriveDevFallbackKey(devSeed));
    if (env.SESSION_SECRET) {
      pushKey(deriveDevFallbackKey('ainventory-local-dev-pii-field-key'));
    }
  }

  return { keys, configError };
}

function logDecryptFailure(reason, keyId) {
  const safeKeyId = typeof keyId === 'string' && KEY_ID_RE.test(keyId) ? keyId : 'unknown';
  console.error(`[fieldCrypto] Decryption failed (reason=${reason}, keyId=${safeKeyId})`);
}

export function isEncryptedFieldValue(value) {
  return typeof value === 'string' && value.startsWith(FIELD_ENC_PREFIX);
}

/**
 * Encrypts a non-empty UTF-8 string into `enc:v1:<keyId>:<iv>:<tag>:<ciphertext>`.
 * @param {string} plaintext
 * @param {{ aad?: string, env?: Record<string, string | undefined> }} [options]
 */
export function encryptFieldValue(plaintext, options = {}) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new Error('Cannot encrypt empty field value');
  }
  const cleanAad = String(options.aad || '').trim();
  if (!cleanAad) {
    throw new Error('AAD is required for field encryption');
  }
  const { keyId, key } = resolvePrimaryKey(options.env || process.env);
  if (!Buffer.isBuffer(key) || key.length !== AES_256_KEY_BYTES) {
    throw new Error('Field encryption key must resolve to 32 bytes');
  }
  const iv = crypto.randomBytes(GCM_IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(cleanAad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${FIELD_ENC_PREFIX}${keyId}:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

/**
 * Decrypts an `enc:v1:...` string after checking its keyId, auth tag, and AAD.
 * Returns null for empty values; logs a redacted error (never values or keys) and returns null on failures.
 * @param {string | null | undefined} encoded
 * @param {{ aad?: string, env?: Record<string, string | undefined> }} [options]
 */
export function decryptFieldValue(encoded, options = {}) {
  if (encoded === null || encoded === undefined || encoded === '') return null;
  if (typeof encoded !== 'string' || !encoded.startsWith(FIELD_ENC_PREFIX)) {
    logDecryptFailure('invalid_envelope', null);
    return null;
  }
  const cleanAad = String(options.aad || '').trim();
  if (!cleanAad) {
    logDecryptFailure('missing_aad', null);
    return null;
  }
  const parts = encoded.slice(FIELD_ENC_PREFIX.length).split(':');
  if (parts.length !== 4) {
    logDecryptFailure('malformed_envelope', null);
    return null;
  }
  const [keyId, ivB64, tagB64, ctB64] = parts;
  if (!KEY_ID_RE.test(keyId)) {
    logDecryptFailure('invalid_key_id', null);
    return null;
  }
  const iv = Buffer.from(ivB64, 'base64url');
  const tag = Buffer.from(tagB64, 'base64url');
  const ct = Buffer.from(ctB64, 'base64url');
  if (iv.length !== GCM_IV_BYTES || tag.length !== GCM_TAG_BYTES || ct.length === 0) {
    logDecryptFailure('invalid_segments', keyId);
    return null;
  }
  const { keys, configError } = resolveCandidateKeys(keyId, options.env || process.env);
  if (keys.length === 0) {
    logDecryptFailure(configError ? 'key_config_error' : 'key_not_found', keyId);
    return null;
  }
  for (const key of keys) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(Buffer.from(cleanAad, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    } catch {
      // Try next candidate key
    }
  }
  logDecryptFailure('auth_failed', keyId);
  return null;
}
