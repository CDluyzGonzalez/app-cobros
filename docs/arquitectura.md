# 🏛️ Arquitectura del Sistema — Platnex V2

## 1. Visión General

**Platnex (`app-cobros`)** es una aplicación web progresiva (PWA / SPA) desacoplada y serverless alojada en **Google Cloud Platform (GCP)** y **Firebase**:

- **Frontend:** React 19 + TypeScript (`strict`) + Vite 8 + Tailwind CSS v4 + Workbox PWA (`public/custom-sw.js`) desplegado en **Firebase Hosting**.
- **Backend API:** Node.js 20 + Express 4 + TypeScript desplegado en **Google Cloud Run**.
- **Base de datos:** **Cloud Firestore** en modo Nativo con modelo normalizado (3FN).
- **Alertas y Automatización:** **Web Push (VAPID)** hacia Apple APNs / Google FCM + **Google Cloud Scheduler**.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                         DISPOSITIVOS DE USUARIO                         │
│           iPhone (Safari PWA) · Android (Chrome PWA) · Desktop          │
└───────────────────────────────┬─────────────────────────────┬───────────┘
                                │ HTTPS                       │ Web Push
                                ▼                             ▼
┌─────────────────────────────────────────┐     ┌─────────────────────────┐
│            Firebase Hosting             │     │   Apple APNs / FCM      │
│   React 19 + VitePWA + Security Headers │     └─────────────▲───────────┘
└───────────────────────────────┬─────────┘                   │
                                │ REST JSON + Bearer JWT      │ VAPID
                                ▼                             │
┌─────────────────────────────────────────────────────────────┴───────────┐
│                  Google Cloud Run (server/src/index.ts)                 │
│   • Helmet + CORS allowlist + Rate Limiting + Validación Zod            │
│   • Auth JWT + Bcryptjs | Cobros Atómicos | CRUD | Cron & Web Push      │
└───────────────▲─────────────────────────────────────────────┬───────────┘
                │ x-cron-secret / OIDC                        │ Admin SDK
┌───────────────┴───────────────┐                             ▼
│     Google Cloud Scheduler    │               ┌─────────────────────────┐
│  (Ejecución horaria cron)     │               │     Cloud Firestore     │
└───────────────────────────────┘               └─────────────────────────┘
```

---

## 2. Componentes del Backend (`server/src/`)

| Ruta / Módulo | Responsabilidad |
| :--- | :--- |
| `index.ts` | Configuración de Express, `helmet`, CORS por allowlist, `rateLimit`, límite JSON (`100kb`) y fail-fast de `JWT_SECRET`. |
| `config/firebase.ts` | Inicialización de `firebase-admin` (ADC en Cloud Run o `serviceAccountKey.json` local). |
| `middleware/auth.ts` | Verificación obligatoria de Bearer JWT (`requireAuth`), control de rol (`requireAdmin`) y autenticación de cron (`requireCronOrAdmin`). |
| `routes/auth.ts` | Login con `bcryptjs` (rehash automático de SHA-256 legado), preferencias del usuario autenticado y recuperación controlada. |
| `routes/cobros.ts` | Endpoint unificado `/api/bootstrap`, `/api/dashboard`, `/api/collections` y transacciones atómicas de pago/espera/cancelación. |
| `routes/crud.ts` | CRUD validado con Zod para clientes (incl. `PUT /clients/batch-phones`), cuentas matrices, servicios, facturación e historial. |
| `routes/notifications.ts` | Suscripción Web Push (mitigación SSRF), prueba por usuario, envío diario y `/cron-check` con transiciones automáticas 24h/36h. |
| `services/database.ts` | Lecturas optimizadas sin duplicación en Firestore, cálculo de métricas y descifrado de PINs en DTOs. |
| `utils/crypto.ts` | Cifrado autenticado AES-256-GCM (`enc:v1:`) y comparación en tiempo constante (`safeTimingEqual`). |
| `utils/dates.ts` | Zona horaria unificada `America/Bogota` y cálculo del Día Ancla Fijo mensual. |
| `utils/validation.ts` | Esquemas Zod y validación de endpoints Push permitidos. |

---

## 3. Componentes del Frontend (`src/`)

```text
src/
├── components/
│   ├── common/       # PaymentModal, WhatsAppButton, StatusBadge, InstallModal, InstallPwaBanner
│   ├── desktop/      # Sidebar de escritorio
│   └── mobile/       # BottomNav móvil
├── context/          # AuthContext + useAuth (con manejo automático de HTTP 401)
├── hooks/            # useTabNavigation (sincronización con History API)
├── mocks/            # demoData.ts (datos aislados para modo demostración)
├── pages/            # Dashboard, Collections, Clients, PhoneSetup, Accounts, Billing, History, Settings, Login
├── services/         # api.ts (cliente REST con JWT) y pushSync.ts
├── types/            # Definiciones TypeScript
└── utils/            # formatters.ts (COP, fechas, plataformas, Base64URL) y whatsapp.ts
```
