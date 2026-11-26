# 🚀 Guía de Despliegue — Platnex V2 (GCP + Firebase)

## 1. Requisitos Previos

- **Node.js 20+** y **npm 10+**
- Proyecto en **Google Cloud Platform** con **Cloud Firestore (Nativo)**, **Cloud Run** y **Cloud Scheduler**
- Proyecto en **Firebase Hosting** (`firebase.json`, `.firebaserc`)

---

## 2. Variables de Entorno del Backend (`server/`)

Configura las siguientes variables de entorno en **Google Cloud Run** (o en `server/.env` solo para desarrollo local):

| Variable | Obligatoria | Descripción |
| :--- | :---: | :--- |
| `PORT` | Sí | Puerto HTTP (`8080` por defecto en Cloud Run) |
| `GCP_PROJECT_ID` | Sí | ID del proyecto GCP (ej. `app-cobros-v2`) |
| `JWT_SECRET` | **Sí** | Secreto criptográfico largo para firmar JWT (el servidor falla al arrancar si falta) |
| `JWT_EXPIRES_IN` | No | Expiración del JWT (ej. `7d`) |
| `ALLOWED_ORIGINS` | Sí (prod) | Orígenes CORS permitidos separados por comas (ej. `https://app-cobros-v2.web.app`) |
| `APP_URL` | No | URL pública del frontend incluida en notificaciones Push |
| `CRON_SECRET` | **Sí** | Secreto enviado por Cloud Scheduler en el header `x-cron-secret` |
| `DATA_ENCRYPTION_KEY` | **Sí** | Frase/llave secreta para cifrado AES-256-GCM de PINs y contraseñas de cuentas |
| `MASTER_RECOVERY_KEY` | Opcional | Clave de emergencia para `POST /api/auth/reset-password` |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Sí (Push) | Par de llaves VAPID generadas con `npx web-push generate-vapid-keys` |

---

## 3. Despliegue del Backend a Cloud Run

```bash
cd server
npm ci
npm test
npm run build
gcloud run deploy app-cobros-api \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --project app-cobros-v2
```

> **Nota:** `--allow-unauthenticated` solo habilita el tráfico HTTP hacia Express; la API valida internamente el JWT en todos los endpoints protegidos y `x-cron-secret` en `/api/notifications/cron-check`.

---

## 4. Configurar Google Cloud Scheduler (Cada Hora)

Crea un job HTTP en Cloud Scheduler apuntando a:
- **URL:** `https://<tu-servicio-cloud-run>/api/notifications/cron-check`
- **Método:** `POST`
- **Frecuencia:** `0 * * * *` (Zona horaria `America/Bogota`)
- **Headers:** `x-cron-secret: <CRON_SECRET>`

---

## 5. Despliegue del Frontend a Firebase Hosting

1. Configura `.env.production` (no commitear secretos) con:
   ```env
   VITE_API_URL=https://<tu-servicio-cloud-run>/api
   VITE_PAYMENT_KEY=@tu_llave
   ```
2. Compila y despliega:
   ```bash
   npm ci
   npm run lint
   npx tsc -b --noEmit
   npm run build
   npx firebase-tools deploy --only hosting
   ```
