import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import type { NextFunction, Response } from 'express';
import { getDaysDifference, getNextFixedMonthDate, isSamePlatform } from '../utils/dates.js';
import { decryptSecret, encryptSecret, safeTimingEqual } from '../utils/crypto.js';
import { createClientSchema, isAllowedPushEndpoint, registerPaymentSchema } from '../utils/validation.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';

test('getNextFixedMonthDate respeta Día Ancla Fijo y años bisiestos', () => {
  assert.equal(getNextFixedMonthDate('2026-01-31', 31), '2026-02-28');
  assert.equal(getNextFixedMonthDate('2026-02-28', 31), '2026-03-31');
  assert.equal(getNextFixedMonthDate('2024-01-31', 31), '2024-02-29');
  assert.equal(getNextFixedMonthDate('2026-12-15', 15), '2027-01-15');
});

test('getDaysDifference calcula diferencias exactas sin deriva horaria', () => {
  assert.equal(getDaysDifference('2026-11-26', '2026-11-26'), 0);
  assert.equal(getDaysDifference('2026-11-28', '2026-11-26'), 2);
  assert.equal(getDaysDifference('2026-11-24', '2026-11-26'), -2);
});

test('isSamePlatform identifica variaciones válidas y evita falsos positivos', () => {
  assert.equal(isSamePlatform('Disney+', 'disney'), true);
  assert.equal(isSamePlatform('Netflix miembro extra', 'NETFLIX'), true);
  assert.equal(isSamePlatform('HBO Max', 'MAX'), true);
  assert.equal(isSamePlatform('Apple Music', 'Netflix'), false);
});

test('encryptSecret y decryptSecret cifran con AES-256-GCM y mantienen retrocompatibilidad', () => {
  const prevKey = process.env.DATA_ENCRYPTION_KEY;
  process.env.DATA_ENCRYPTION_KEY = 'clave-de-prueba-segura-para-tests-unitarios';

  try {
    const encrypted = encryptSecret('1234');
    assert.ok(encrypted.startsWith('enc:v1:'));
    assert.notEqual(encrypted, '1234');
    assert.equal(decryptSecret(encrypted), '1234');
    assert.equal(decryptSecret('texto-plano-legado'), 'texto-plano-legado');
  } finally {
    if (prevKey === undefined) delete process.env.DATA_ENCRYPTION_KEY;
    else process.env.DATA_ENCRYPTION_KEY = prevKey;
  }
});

test('safeTimingEqual compara cadenas de igual y distinta longitud', () => {
  assert.equal(safeTimingEqual('secreto-123', 'secreto-123'), true);
  assert.equal(safeTimingEqual('secreto-123', 'secreto-124'), false);
  assert.equal(safeTimingEqual('corto', 'mucho-mas-largo'), false);
});

test('isAllowedPushEndpoint previene SSRF permitiendo solo proveedores Web Push HTTPS', () => {
  assert.equal(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true);
  assert.equal(isAllowedPushEndpoint('https://web.push.apple.com/xyz'), true);
  assert.equal(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'), true);

  assert.equal(isAllowedPushEndpoint('http://fcm.googleapis.com/fcm/send/abc'), false);
  assert.equal(isAllowedPushEndpoint('https://localhost:8080/hook'), false);
  assert.equal(isAllowedPushEndpoint('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isAllowedPushEndpoint('https://evil.example.com/push'), false);
});

test('esquemas Zod rechazan entradas malformadas o negativas', () => {
  const validClient = createClientSchema.safeParse({ nombre: 'Ana Pérez', telefono: '3001234567' });
  assert.equal(validClient.success, true);

  const invalidClient = createClientSchema.safeParse({ nombre: '' });
  assert.equal(invalidClient.success, false);

  const invalidPayment = registerPaymentSchema.safeParse({ valor: -5000 });
  assert.equal(invalidPayment.success, false);
});

test('requireAuth bloquea peticiones sin token o con firma inválida y acepta JWT válido', () => {
  const prevSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'test-jwt-secret-para-suite';

  const makeMockRes = () => {
    const state = { statusCode: 200, body: null as unknown };
    const res = {
      status(code: number) {
        state.statusCode = code;
        return res;
      },
      json(payload: unknown) {
        state.body = payload;
        return res;
      },
    } as unknown as Response;
    return { res, state };
  };

  try {
    // Sin token -> 401
    {
      const req = { headers: {} } as AuthenticatedRequest;
      const { res, state } = makeMockRes();
      let calledNext = false;
      requireAuth(req, res, (() => {
        calledNext = true;
      }) as NextFunction);
      assert.equal(calledNext, false);
      assert.equal(state.statusCode, 401);
    }

    // Firma inválida -> 401
    {
      const badToken = jwt.sign({ id: '1', email: 'a@b.com', nombre: 'A', rol: 'ADMIN' }, 'otro-secreto');
      const req = { headers: { authorization: `Bearer ${badToken}` } } as AuthenticatedRequest;
      const { res, state } = makeMockRes();
      let calledNext = false;
      requireAuth(req, res, (() => {
        calledNext = true;
      }) as NextFunction);
      assert.equal(calledNext, false);
      assert.equal(state.statusCode, 401);
    }

    // Token válido -> next() y req.user poblado
    {
      const goodToken = jwt.sign(
        { id: 'USR-1', email: 'admin@platnex.com', nombre: 'Admin', rol: 'ADMIN' },
        process.env.JWT_SECRET
      );
      const req = { headers: { authorization: `Bearer ${goodToken}` } } as AuthenticatedRequest;
      const { res } = makeMockRes();
      let calledNext = false;
      requireAuth(req, res, (() => {
        calledNext = true;
      }) as NextFunction);
      assert.equal(calledNext, true);
      assert.equal(req.user?.id, 'USR-1');
      assert.equal(req.user?.rol, 'ADMIN');
    }
  } finally {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  }
});
