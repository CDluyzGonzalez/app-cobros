import crypto from 'crypto';

const ENC_PREFIX = 'enc:v1:';
let warnedMissingEncryptionKey = false;

/**
 * Comparación en tiempo constante usando hashes SHA-256 de longitud fija (32 bytes).
 */
export function safeTimingEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getDerivedAesKey(): Buffer | null {
  const rawKey = process.env.DATA_ENCRYPTION_KEY?.trim();
  if (!rawKey) {
    if (!warnedMissingEncryptionKey && process.env.NODE_ENV !== 'test') {
      warnedMissingEncryptionKey = true;
      console.warn('⚠️ DATA_ENCRYPTION_KEY no configurada; PINs y contraseñas de cuentas no se cifrarán en reposo.');
    }
    return null;
  }
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest();
}

/**
 * Cifra un secreto usando AES-256-GCM cuando DATA_ENCRYPTION_KEY está definida.
 */
export function encryptSecret(plainText: string): string {
  const value = (plainText || '').trim();
  if (!value || value.startsWith(ENC_PREFIX)) {
    return value;
  }

  const key = getDerivedAesKey();
  if (!key) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('DATA_ENCRYPTION_KEY es obligatoria en producción para cifrar secretos.');
    }
    return value;
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${ENC_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Descifra un secreto previamente cifrado con encryptSecret.
 * Mantiene retrocompatibilidad con valores en texto plano heredados.
 */
export function decryptSecret(value: string): string {
  if (!value) return '';
  if (!value.startsWith(ENC_PREFIX)) {
    return value;
  }

  const key = getDerivedAesKey();
  if (!key) {
    return '';
  }

  try {
    const payload = value.slice(ENC_PREFIX.length);
    const parts = payload.split(':');
    if (parts.length !== 3) return '';

    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const encrypted = Buffer.from(parts[2], 'base64');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf8');
  } catch (err) {
    console.error('Error descifrando secreto almacenado:', err);
    return '';
  }
}
