import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { safeTimingEqual } from '../utils/crypto.js';

export interface AuthUser {
  id: string;
  email: string;
  nombre: string;
  rol: 'ADMIN' | 'OPERADOR';
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

/**
 * Obtiene el secreto JWT obligatorio desde variables de entorno (sin fallback inseguro).
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('JWT_SECRET no está configurado en las variables de entorno.');
  }
  return secret;
}

function isValidAuthPayload(decoded: unknown): decoded is AuthUser {
  if (!decoded || typeof decoded !== 'object') return false;
  const obj = decoded as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    obj.id.length > 0 &&
    typeof obj.email === 'string' &&
    typeof obj.nombre === 'string' &&
    (obj.rol === 'ADMIN' || obj.rol === 'OPERADOR')
  );
}

/**
 * Middleware obligatorio para proteger endpoints con Bearer JWT.
 */
export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ success: false, message: 'No autorizado. Inicia sesión nuevamente.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ success: false, message: 'No autorizado. Inicia sesión nuevamente.' });
    return;
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (!isValidAuthPayload(decoded)) {
      res.status(401).json({ success: false, message: 'Token de sesión inválido.' });
      return;
    }
    req.user = {
      id: decoded.id,
      email: decoded.email,
      nombre: decoded.nombre,
      rol: decoded.rol,
    };
    next();
  } catch {
    res.status(401).json({ success: false, message: 'Sesión inválida o expirada. Inicia sesión nuevamente.' });
  }
}

/**
 * Middleware para restringir operaciones a administradores.
 */
export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.rol !== 'ADMIN') {
    res.status(403).json({ success: false, message: 'Permisos insuficientes para esta operación.' });
    return;
  }
  next();
}

/**
 * Autoriza invocaciones de Cloud Scheduler mediante x-cron-secret o sesión ADMIN.
 */
export function requireCronOrAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const headerSecret = req.headers['x-cron-secret'];

  if (cronSecret && typeof headerSecret === 'string' && headerSecret.length > 0) {
    if (safeTimingEqual(headerSecret.trim(), cronSecret)) {
      next();
      return;
    }
    res.status(403).json({ success: false, message: 'Credencial de cron inválida.' });
    return;
  }

  requireAuth(req, res, () => {
    requireAdmin(req, res, next);
  });
}
