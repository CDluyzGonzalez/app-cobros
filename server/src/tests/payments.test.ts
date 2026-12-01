import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceFixedMonthDate, safeGetDaysDifference } from '../utils/dates.js';
import { calculatePaymentTransition } from '../services/paymentDomain.js';
import { batchPaymentSchema } from '../utils/validation.js';

test('advanceFixedMonthDate avanza múltiples ciclos preservando el Día Ancla Fijo', () => {
  assert.equal(advanceFixedMonthDate('2026-10-21', 21, 1), '2026-11-21');
  assert.equal(advanceFixedMonthDate('2026-10-21', 21, 2), '2026-12-21');
  assert.equal(advanceFixedMonthDate('2026-01-31', 31, 1), '2026-02-28');
  assert.equal(advanceFixedMonthDate('2026-01-31', 31, 2), '2026-03-31');
  assert.equal(advanceFixedMonthDate('2026-01-31', 31, 3), '2026-04-30');
  assert.equal(advanceFixedMonthDate('2026-11-15', 15, 3), '2027-02-15');
});

test('safeGetDaysDifference devuelve null para fechas vacías o inválidas sin lanzar error', () => {
  assert.equal(safeGetDaysDifference('', '2026-12-01'), null);
  assert.equal(safeGetDaysDifference(undefined, '2026-12-01'), null);
  assert.equal(safeGetDaysDifference('fecha-invalida', '2026-12-01'), null);
  assert.equal(safeGetDaysDifference('2026-11-21', '2026-12-01'), -10);
});

test('calculatePaymentTransition: caso Herson (atraso de 2 ciclos pagando 1 vs 2 ciclos)', () => {
  const srv = {
    cliente_id: 'CLI-HERSON',
    plataforma: 'Disney+',
    perfil: 'Herson Bermudez',
    valor: 11000,
    dia_ancla: 21,
    fecha_proximo_pago: '2026-10-21',
    version: 3,
  };

  // Si solo paga 1 ciclo el 2026-11-30 -> avanza a 2026-11-21 y sigue VENCIDO (no falsamente ACTIVO)
  const oneCycle = calculatePaymentTransition({
    servicio_id: 'SRV-1',
    srv,
    cliente_nombre: 'Herson Bermudez',
    cycles: 1,
    todayStr: '2026-11-30',
  });
  assert.equal(oneCycle.fecha_proximo_pago, '2026-11-21');
  assert.equal(oneCycle.still_overdue, true);
  assert.equal(oneCycle.estado_resultante, 'VENCIDO');
  assert.equal(oneCycle.valor, 11000);
  assert.equal(oneCycle.next_version, 4);

  // Si paga 2 ciclos el 2026-11-30 -> avanza a 2026-12-21 y queda ACTIVO al día
  const twoCycles = calculatePaymentTransition({
    servicio_id: 'SRV-1',
    srv,
    cliente_nombre: 'Herson Bermudez',
    cycles: 2,
    todayStr: '2026-11-30',
  });
  assert.equal(twoCycles.fecha_proximo_pago, '2026-12-21');
  assert.equal(twoCycles.still_overdue, false);
  assert.equal(twoCycles.estado_resultante, 'ACTIVO');
  assert.equal(twoCycles.valor, 22000);
  assert.equal(twoCycles.next_version, 4);
});

test('batchPaymentSchema valida lotes válidos y rechaza entradas inválidas', () => {
  const ok = batchPaymentSchema.safeParse({
    items: [
      { servicio_id: 'SRV-1', valor: 11000, cycles: 2 },
      { servicio_id: 'SRV-2', valor: 13000, cycles: 1 },
    ],
    metodo_pago: 'Nequi',
    idempotency_key: '12345678-abcd-ef01',
  });
  assert.equal(ok.success, true);

  const emptyItems = batchPaymentSchema.safeParse({ items: [] });
  assert.equal(emptyItems.success, false);

  const badCycles = batchPaymentSchema.safeParse({
    items: [{ servicio_id: 'SRV-1', cycles: 99 }],
  });
  assert.equal(badCycles.success, false);

  const negativeVal = batchPaymentSchema.safeParse({
    items: [{ servicio_id: 'SRV-1', valor: -100 }],
  });
  assert.equal(negativeVal.success, false);
});
