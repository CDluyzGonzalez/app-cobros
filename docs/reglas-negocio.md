# ⚖️ Reglas de Negocio del Sistema

Este documento describe las reglas implementadas en el backend (`server/src/`) y el frontend (`src/`).

---

## 1. Regla Inamovible del Día Ancla Fijo Mensual

> **Principio:** El próximo vencimiento de un servicio se calcula SIEMPRE avanzando **1 mes calendario** a partir de `fecha_proximo_pago` y conservando el `dia_ancla` original del cliente, **NUNCA** sumando días desde la fecha real en que realizó la transferencia.

### Ejemplo Práctico
- Día ancla original: **31** (`2026-01-31`)
- Pago realizado con retraso el `2026-02-03`:
  - Febrero 2026 tiene 28 días → próximo vencimiento: `2026-02-28` (`min(31, 28)`).
  - En el ciclo siguiente (marzo tiene 31 días) → recupera el día ancla: `2026-03-31`.
- Implementado de forma idéntica en `server/src/utils/dates.ts` (`getNextFixedMonthDate`) y en la previsualización de `src/utils/formatters.ts`.
- Todas las fechas operativas en servidor usan la zona horaria **`America/Bogota` (UTC-5)**.

---

## 2. Flujo de Estados y Automatización 24h / 36h

```text
ACTIVO ──(vencimiento)──▶ VENCIDO
  ▲                          │
  │                    [Recordar 24h]
  │                          ▼
  │                      EN_ESPERA
  │                          │
  │               (+24h automáticas en /cron-check)
  │                          ▼
  │                RECORDATORIO_ENVIADO
  │                          │
  │               (+12h adicionales / 36h total)
  │                          ▼
  │               CANCELACION_PENDIENTE ──(Decisión manual)──▶ CANCELADO
  │                                                               │
  └──────────────────────────(Registrar Pago)─────────────────────┘
```

---

## 3. Regla de Cancelación Manual Obligatoria

- El sistema **nunca** pasa un servicio a `CANCELADO` automáticamente. Al cumplirse las 36 horas, `/api/notifications/cron-check` lo promueve a `CANCELACION_PENDIENTE` para revisión manual del operador.

---

## 4. Multi-Servicio y Contactos Compartidos

- Un cliente puede tener múltiples servicios independientes (cada uno con su propio `dia_ancla`, `valor` y `estado`).
- El campo `telefono` soporta números telefónicos internacionales o alias `@usuario` de WhatsApp, y puede compartirse entre múltiples clientes agrupándose dinámicamente en las vistas de cobro.
