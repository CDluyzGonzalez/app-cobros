# 🔐 Seguridad y Privacidad del Sistema

## 1. Autenticación y Gestión de Sesiones

- **Hashing de Contraseñas:** Todas las contraseñas en `usuarios` se almacenan con **`bcryptjs`** (factor de costo 12). Las cuentas con hashes legados SHA-256 se actualizan transparentemente a Bcrypt en el primer inicio de sesión válido. Nunca se acepta un hash como contraseña en texto plano.
- **Tokens JWT Obligatorios:** Todas las rutas de negocio (`/api/bootstrap`, `/api/dashboard`, `/api/collections`, `/api/clients`, `/api/accounts`, `/api/services`, `/api/billing`, `/api/history`, `/api/auth/preferences`, `/api/notifications/subscribe`, `/api/notifications/test`, `/api/notifications/send-daily`) exigen un Bearer JWT válido verificado en `requireAuth`.
- **Fail-fast de Secretos:** El servidor exige `JWT_SECRET` configurado en variables de entorno al iniciar y falla inmediatamente si no está presente.
- **Identidad Derivada del Servidor:** La auditoría (`historial`) y las actualizaciones de preferencias toman el `userId` y `nombre` directamente del token verificado (`req.user`), nunca del cuerpo enviado por el cliente.
- **Endpoints Programados:** `/api/notifications/cron-check` exige `x-cron-secret` válido (comparado en tiempo constante) o sesión `ADMIN`.

---

## 2. Cifrado en Reposo de Datos Sensibles

- Los PINs de perfiles (`pin_encrypted`) y contraseñas de cuentas matrices (`password_encrypted`) se cifran con **AES-256-GCM** (`enc:v1:...`) cuando `DATA_ENCRYPTION_KEY` está configurada en el entorno del servidor.
- `GET /api/accounts` y `/api/bootstrap` **omiten** `password_encrypted` y `password` en las respuestas enviadas al cliente.

---

## 3. Validación de Entradas y Hardening HTTP

- **Validación estricta con Zod:** Todos los cuerpos de entrada (`POST`/`PUT`) se validan mediante listas blancas explícitas en `server/src/utils/validation.ts`, impidiendo Mass Assignment en Firestore.
- **Prevención SSRF en Web Push:** `POST /api/notifications/subscribe` restringe los endpoints de suscripción a HTTPS sobre dominios oficiales de Push (`fcm.googleapis.com`, `push.apple.com`, `push.services.mozilla.com`, `notify.windows.com`, `push.opera.com`).
- **Perímetro HTTP:** El backend aplica `helmet`, límite de cuerpo JSON (`100kb`), CORS restringido por lista blanca (`ALLOWED_ORIGINS`) y rate limiting en `/api`, `/api/auth/login`, `/api/auth/reset-password` y `/api/notifications/test`.
- **Firebase Hosting:** `firebase.json` inyecta `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` y `Permissions-Policy`.

---

## 4. Secretos y Contenedor

- Los archivos `.env`, `server/.env` y `server/serviceAccountKey.json` están excluidos de Git (`.gitignore`) y de la imagen Docker (`server/.dockerignore`).
- `server/Dockerfile` ejecuta la aplicación bajo el usuario sin privilegios `node`.
