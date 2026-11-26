import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { db } from '../config/firebase.js';
import { DatabaseService } from '../services/database.js';
import { User } from '../types/index.js';
import { AuthenticatedRequest, getJwtSecret, requireAuth } from '../middleware/auth.js';
import { safeTimingEqual } from '../utils/crypto.js';
import { loginSchema, parseBody, preferencesSchema, resetPasswordSchema } from '../utils/validation.js';

export const authRouter = Router();

const LEGACY_SALT = 'COBROS_APP_SALT_2026';
const BCRYPT_ROUNDS = 12;

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Demasiados intentos de inicio de sesión. Intenta más tarde.' },
});

const resetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Demasiados intentos de recuperación. Intenta más tarde.' },
});

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

/**
 * Verifica contraseñas en Bcrypt o hashes legados SHA-256 (sin aceptar texto plano como hash).
 */
export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<{ valid: boolean; needsRehash: boolean }> {
  if (!storedHash || typeof storedHash !== 'string') {
    return { valid: false, needsRehash: false };
  }

  if (storedHash.startsWith('$2a$') || storedHash.startsWith('$2b$') || storedHash.startsWith('$2y$')) {
    const valid = await bcrypt.compare(password, storedHash);
    return { valid, needsRehash: false };
  }

  if (/^[a-f0-9]{64}$/i.test(storedHash)) {
    const legacyHash = crypto
      .createHash('sha256')
      .update(password + LEGACY_SALT)
      .digest('hex');
    const valid = safeTimingEqual(legacyHash.toLowerCase(), storedHash.toLowerCase());
    return { valid, needsRehash: valid };
  }

  return { valid: false, needsRehash: false };
}

/**
 * POST /api/auth/login
 */
authRouter.post('/login', loginLimiter, async (req: Request, res: Response) => {
  try {
    const body = parseBody(loginSchema, req.body, res);
    if (!body) return;

    const cleanEmail = body.email.toLowerCase().trim();
    const usersSnap = await db.collection('usuarios').where('email', '==', cleanEmail).limit(1).get();

    if (usersSnap.empty) {
      return res.status(401).json({ success: false, message: 'Credenciales inválidas o usuario inactivo.' });
    }

    const userDoc = usersSnap.docs[0];
    const user = { id: userDoc.id, ...userDoc.data() } as User;

    if (!user.activo) {
      return res.status(401).json({ success: false, message: 'Credenciales inválidas o usuario inactivo.' });
    }

    const { valid, needsRehash } = await verifyPassword(body.password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ success: false, message: 'Credenciales inválidas o usuario inactivo.' });
    }

    if (needsRehash) {
      const upgradedHash = await hashPassword(body.password);
      await db.collection('usuarios').doc(user.id).update({
        password_hash: upgradedHash,
        updated_at: new Date().toISOString(),
      });
    }

    const expiresIn = (process.env.JWT_EXPIRES_IN || '7d') as jwt.SignOptions['expiresIn'];
    const token = jwt.sign(
      { id: user.id, email: user.email, nombre: user.nombre, rol: user.rol },
      getJwtSecret(),
      { expiresIn }
    );

    await DatabaseService.logHistory('AUTH', user.id, 'LOGIN', `Inicio de sesión exitoso: ${user.nombre}`, user.nombre);

    res.json({
      success: true,
      user: {
        id: user.id,
        nombre: user.nombre,
        email: user.email,
        rol: user.rol,
        hora_notificacion: user.hora_notificacion || '07:00',
      },
      token,
    });
  } catch (error) {
    console.error('Error en /login:', error);
    res.status(500).json({ success: false, message: 'Error interno al iniciar sesión.' });
  }
});

/**
 * PUT /api/auth/preferences
 * Actualiza únicamente las preferencias del usuario autenticado.
 */
authRouter.put('/preferences', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = parseBody(preferencesSchema, req.body, res);
    if (!body) return;

    const userId = req.user!.id;
    const updateData: Record<string, string> = { updated_at: new Date().toISOString() };
    if (body.hora_notificacion !== undefined) updateData.hora_notificacion = body.hora_notificacion;
    if (body.fcm_token !== undefined) updateData.fcm_token = body.fcm_token;

    await db.collection('usuarios').doc(userId).update(updateData);

    res.json({ success: true, message: 'Preferencias guardadas correctamente.' });
  } catch (error) {
    console.error('Error en /preferences:', error);
    res.status(500).json({ success: false, message: 'Error interno al guardar preferencias.' });
  }
});

/**
 * POST /api/auth/reset-password
 * Restablece contraseña validando Clave Maestra en tiempo constante.
 */
authRouter.post('/reset-password', resetLimiter, async (req: Request, res: Response) => {
  try {
    const masterKeyEnv = process.env.MASTER_RECOVERY_KEY?.trim();
    if (!masterKeyEnv) {
      return res.status(503).json({ success: false, message: 'Recuperación no habilitada en el servidor.' });
    }

    const body = parseBody(resetPasswordSchema, req.body, res);
    if (!body) return;

    if (!safeTimingEqual(body.masterKey.trim(), masterKeyEnv)) {
      return res.status(401).json({ success: false, message: 'No se pudo verificar la solicitud de restablecimiento.' });
    }

    const cleanEmail = body.email.toLowerCase().trim();
    const usersSnap = await db.collection('usuarios').where('email', '==', cleanEmail).limit(1).get();

    if (usersSnap.empty) {
      return res.status(401).json({ success: false, message: 'No se pudo verificar la solicitud de restablecimiento.' });
    }

    const userDoc = usersSnap.docs[0];
    const newHash = await hashPassword(body.newPassword);

    await db.collection('usuarios').doc(userDoc.id).update({
      password_hash: newHash,
      updated_at: new Date().toISOString(),
    });

    await DatabaseService.logHistory(
      'AUTH',
      userDoc.id,
      'PASSWORD_RESET',
      'Contraseña restablecida exitosamente con clave maestra',
      cleanEmail
    );

    res.json({ success: true, message: '¡Contraseña restablecida con éxito! Ya puedes iniciar sesión.' });
  } catch (error) {
    console.error('Error en /reset-password:', error);
    res.status(500).json({ success: false, message: 'Error interno al restablecer la contraseña.' });
  }
});
