# 📊 Modelo de Datos Normalizado — Cloud Firestore (3FN)

La base de datos opera en **Cloud Firestore (modo Nativo)** organizada bajo Tercera Forma Normal (3FN) con ensamblado optimizado en memoria en `DatabaseService`.

---

## 1. `usuarios`
| Campo | Tipo | Descripción |
| :--- | :--- | :--- |
| `id` | String (Doc ID) | Identificador de usuario |
| `nombre` | String | Nombre visible del operador |
| `email` | String | Correo único de acceso (minúsculas) |
| `password_hash` | String | Hash Bcrypt (`$2b$12$...`) |
| `rol` | String | `ADMIN` o `OPERADOR` |
| `activo` | Boolean | Habilitación de acceso |
| `hora_notificacion` | String | Hora preferida `HH:mm` (ej. `07:00`) |
| `created_at` / `updated_at` | ISO Date | Timestamps de auditoría |

## 2. `clientes`
| Campo | Tipo | Descripción |
| :--- | :--- | :--- |
| `id` | String (Doc ID) | Identificador único del cliente |
| `nombre` | String | Nombre completo |
| `telefono` | String | Teléfono WhatsApp o `@usuario` |
| `correo` | String | Correo opcional |
| `notas` | String | Observaciones |
| `estado` | String | `ACTIVO` o `INACTIVO` |
| `updated_by` / `version` | String / Number | Trazabilidad de última edición |

## 3. `cuentas`
| Campo | Tipo | Descripción |
| :--- | :--- | :--- |
| `id` | String (Doc ID) | Identificador de cuenta matriz |
| `plataforma` | String | Nombre de plataforma (`Netflix`, `Disney+`, etc.) |
| `correo_cuenta` | String | Correo asociado a la cuenta mayorista |
| `password_encrypted` | String | Secreto cifrado con AES-256-GCM (no expuesto en API) |
| `perfiles_totales` | Number | Capacidad total de perfiles |
| `cupos_ocupados` | Number | Calculado dinámicamente según servicios activos |
| `costo_mensual` | Number | Costo mensual de la cuenta ($ COP) |
| `dia_pago_plataforma` | String | Día de corte del proveedor |
| `estado` | String | `ACTIVA`, `EN_REVISION` o `CANCELADA` |

## 4. `servicios`
| Campo | Tipo | Descripción |
| :--- | :--- | :--- |
| `id` | String (Doc ID) | Identificador único del servicio |
| `cliente_id` | String (FK) | Referencia a `clientes` |
| `cuenta_id` | String (FK) | Referencia a `cuentas` |
| `plataforma` | String | Nombre de plataforma |
| `perfil` | String | Perfil asignado |
| `pin_encrypted` | String | PIN cifrado con AES-256-GCM |
| `valor` | Number | Tarifa mensual ($ COP) |
| `dia_ancla` | Number | Día fijo mensual (1 a 31) |
| `fecha_inicio` / `fecha_ultimo_pago` / `fecha_proximo_pago` | `YYYY-MM-DD` | Fechas del ciclo en hora Colombia |
| `fecha_cambio_estado` | ISO Date | Marca temporal para automatizaciones 24h / 36h |
| `estado` | String | `ACTIVO`, `POR_VENCER`, `VENCIDO`, `EN_ESPERA`, `RECORDATORIO_ENVIADO`, `CANCELACION_PENDIENTE`, `CANCELADO` |

## 5. `pagos_clientes`, `pagos_plataformas`, `historial`, `push_subscriptions` y `notification_log`
- **`pagos_clientes`:** Registro atómico inmutable creado dentro de `db.runTransaction` al confirmar un cobro.
- **`pagos_plataformas`:** Egresos mensuales por cuentas mayoristas (`PENDIENTE` / `PAGADO`) con generación automática del siguiente mes.
- **`historial`:** Bitácora de auditoría con actor extraído del JWT verificado o `'Scheduler'`.
- **`push_subscriptions`:** Suscripciones Web Push (`endpoint`, `keys: { p256dh, auth }`, `userId`).
- **`notification_log`:** Control diario por usuario (`YYYY-MM-DD__userId`) para evitar notificaciones duplicadas.
