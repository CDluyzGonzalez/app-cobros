import { Response } from 'express';
import { z } from 'zod';

export const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

const optionalIsoDate = z
  .string()
  .max(40)
  .transform((val) => val.split('T')[0].trim())
  .refine((val) => val === '' || isoDateRegex.test(val), 'Formato de fecha inválido (esperado YYYY-MM-DD)');

const allowedPushHosts = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.apple.com',
  'push.services.mozilla.com',
  'notify.windows.com',
  'push.opera.com',
];

/**
 * Valida que el endpoint de suscripción Web Push pertenezca a un proveedor oficial sobre HTTPS.
 */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return allowedPushHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

export const loginSchema = z.object({
  email: z.string().trim().email('Correo electrónico inválido').max(160),
  password: z.string().min(1, 'Contraseña requerida').max(200),
});

export const resetPasswordSchema = z.object({
  email: z.string().trim().email('Correo electrónico inválido').max(160),
  masterKey: z.string().min(1, 'Clave Maestra requerida').max(200),
  newPassword: z.string().min(8, 'La nueva contraseña debe tener al menos 8 caracteres').max(200),
});

export const preferencesSchema = z.object({
  hora_notificacion: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida (formato HH:mm)')
    .optional(),
  fcm_token: z.string().max(500).optional(),
});

export const createClientSchema = z.object({
  nombre: z.string().trim().min(1, 'Nombre requerido').max(120),
  telefono: z.string().trim().max(60).optional().default(''),
  correo: z.string().trim().max(160).optional().default(''),
  notas: z.string().trim().max(1000).optional().default(''),
  estado: z.enum(['ACTIVO', 'INACTIVO']).optional(),
});

export const updateClientSchema = z.object({
  nombre: z.string().trim().min(1).max(120).optional(),
  telefono: z.string().trim().max(60).optional(),
  correo: z.string().trim().max(160).optional(),
  notas: z.string().trim().max(1000).optional(),
  estado: z.enum(['ACTIVO', 'INACTIVO']).optional(),
});

export const batchPhonesSchema = z.object({
  phones: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(128),
        telefono: z.string().trim().max(60),
      })
    )
    .min(1, 'Se requiere al menos un cliente')
    .max(500),
});

export const createAccountSchema = z.object({
  plataforma: z.string().trim().min(1, 'Plataforma requerida').max(80).optional().default('Netflix'),
  correo_cuenta: z.string().trim().max(160).optional().default(''),
  password: z.string().max(200).optional(),
  password_encrypted: z.string().max(500).optional(),
  perfiles_totales: z.coerce.number().int().min(1).max(50).optional().default(5),
  cupos_ocupados: z.coerce.number().int().min(0).max(50).optional().default(0),
  costo_mensual: z.coerce.number().min(0).max(100000000).optional().default(0),
  dia_pago_plataforma: z.union([z.string(), z.number()]).transform((v) => String(v).trim().slice(0, 10)).optional().default('1'),
  estado: z.enum(['ACTIVA', 'EN_REVISION', 'CANCELADA']).optional().default('ACTIVA'),
  notas: z.string().trim().max(1000).optional().default(''),
});

export const updateAccountSchema = z.object({
  plataforma: z.string().trim().min(1).max(80).optional(),
  correo_cuenta: z.string().trim().max(160).optional(),
  password: z.string().max(200).optional(),
  password_encrypted: z.string().max(500).optional(),
  perfiles_totales: z.coerce.number().int().min(1).max(50).optional(),
  costo_mensual: z.coerce.number().min(0).max(100000000).optional(),
  dia_pago_plataforma: z.union([z.string(), z.number()]).transform((v) => String(v).trim().slice(0, 10)).optional(),
  estado: z.enum(['ACTIVA', 'EN_REVISION', 'CANCELADA']).optional(),
  notas: z.string().trim().max(1000).optional(),
});

const serviceStatusEnum = z.enum([
  'ACTIVO',
  'POR_VENCER',
  'VENCIDO',
  'EN_ESPERA',
  'RENOVACION_PENDIENTE',
  'PAGO_PENDIENTE',
  'RECORDATORIO_ENVIADO',
  'CANCELACION_PENDIENTE',
  'CANCELADO',
]);

export const createServiceSchema = z.object({
  cliente_id: z.string().trim().min(1, 'cliente_id requerido').max(128),
  cuenta_id: z.string().trim().max(128).optional().default(''),
  correo_cuenta: z.string().trim().max(160).optional().default(''),
  plataforma: z.string().trim().max(80).optional().default('Netflix'),
  perfil: z.string().trim().max(80).optional().default(''),
  pin: z.string().trim().max(40).optional(),
  pin_encrypted: z.string().trim().max(500).optional(),
  valor: z.coerce.number().min(0).max(100000000).optional().default(0),
  fecha_proximo_pago: optionalIsoDate.optional(),
  notas: z.string().trim().max(1000).optional().default(''),
});

export const updateServiceSchema = z.object({
  cliente_id: z.string().trim().min(1).max(128).optional(),
  cuenta_id: z.string().trim().max(128).optional(),
  correo_cuenta: z.string().trim().max(160).optional(),
  plataforma: z.string().trim().max(80).optional(),
  perfil: z.string().trim().max(80).optional(),
  pin: z.string().trim().max(40).optional(),
  pin_encrypted: z.string().trim().max(500).optional(),
  valor: z.coerce.number().min(0).max(100000000).optional(),
  fecha_proximo_pago: optionalIsoDate.optional(),
  dia_ancla: z.coerce.number().int().min(1).max(31).optional(),
  estado: serviceStatusEnum.optional(),
  notas: z.string().trim().max(1000).optional(),
});

export const registerPaymentSchema = z.object({
  valor: z.coerce.number().min(0).max(100000000).optional(),
  cycles: z.coerce.number().int().min(1).max(12).optional().default(1),
  metodo_pago: z.string().trim().max(100).optional(),
  comprobante_ref: z.string().trim().max(200).optional(),
  idempotency_key: z.string().trim().min(8).max(128).optional(),
});

export const batchPaymentItemSchema = z.object({
  servicio_id: z.string().trim().min(1, 'servicio_id requerido').max(128),
  valor: z.coerce.number().min(0).max(100000000).optional(),
  cycles: z.coerce.number().int().min(1).max(12).optional().default(1),
});

export const batchPaymentSchema = z.object({
  items: z
    .array(batchPaymentItemSchema)
    .min(1, 'Debes enviar al menos un servicio a pagar')
    .max(25, 'Máximo 25 servicios por pago agrupado'),
  metodo_pago: z.string().trim().max(100).optional(),
  comprobante_ref: z.string().trim().max(200).optional(),
  idempotency_key: z.string().trim().min(8).max(128).optional(),
});

export const noRenewSchema = z.object({
  motivo: z.string().trim().max(500).optional(),
});

export const saveBillingSchema = z.object({
  id: z.string().trim().max(128).optional(),
  cuenta_id: z.string().trim().max(128).optional().default(''),
  plataforma: z.string().trim().max(80).optional().default(''),
  concepto: z.string().trim().min(1, 'Concepto requerido').max(200),
  valor: z.coerce.number().min(0).max(100000000),
  fecha_limite: optionalIsoDate.optional().default(''),
  notas: z.string().trim().max(1000).optional().default(''),
});

export const pushSubscribeSchema = z.object({
  subscription: z.object({
    endpoint: z
      .string()
      .trim()
      .url('Endpoint push inválido')
      .max(2048)
      .refine(isAllowedPushEndpoint, 'Endpoint de suscripción push no permitido'),
    keys: z.object({
      p256dh: z.string().min(1).max(500),
      auth: z.string().min(1).max(500),
    }),
  }),
});

export const pushTestSchema = z.object({
  delaySeconds: z.coerce.number().int().min(0).max(15).optional(),
});

/**
 * Parsea y valida req.body con un esquema Zod, respondiendo HTTP 400 si es inválido.
 */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown, res: Response): T | null {
  const result = schema.safeParse(body);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const message = firstIssue?.message || 'Datos de entrada inválidos.';
    res.status(400).json({ success: false, message });
    return null;
  }
  return result.data;
}
