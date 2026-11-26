import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { cobrosRouter } from './routes/cobros.js';
import { crudRouter } from './routes/crud.js';
import { authRouter } from './routes/auth.js';
import { notificationsRouter } from './routes/notifications.js';
import { getJwtSecret } from './middleware/auth.js';

dotenv.config();

// Fail-fast si JWT_SECRET no está configurado
getJwtSecret();

const app = express();
const PORT = process.env.PORT || 8080;

app.set('trust proxy', 1);
app.use(helmet());

const defaultOrigins = [
  'https://app-cobros-v2.web.app',
  'https://app-cobros-v2.firebaseapp.com',
  ...(process.env.NODE_ENV !== 'production' ? ['http://localhost:3000', 'http://localhost:5173'] : []),
];

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
  : defaultOrigins;

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('Origen no permitido por CORS'));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '100kb' }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Demasiadas solicitudes. Intenta nuevamente en unos minutos.' },
});

app.use('/api', apiLimiter);

// Ruta de estado de salud (Healthcheck)
app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    service: 'App Cobros V2 API',
  });
});

// Registrar rutas de la API
app.use('/api/auth', authRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api', cobrosRouter);
app.use('/api', crudRouter);

// Manejo de rutas no encontradas
app.use((_req: Request, res: Response) => {
  res.status(404).json({ success: false, message: 'Ruta no encontrada' });
});

// Manejador global de errores (incluyendo rechazos CORS o JSON inválido)
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Error no controlado:', err.message);
  if (err.message.includes('CORS')) {
    res.status(403).json({ success: false, message: 'Acceso CORS denegado.' });
    return;
  }
  res.status(500).json({ success: false, message: 'Error interno del servidor.' });
});

app.listen(PORT, () => {
  console.log(`=========================================`);
  console.log(`🚀 Servidor App Cobros V2 escuchando en puerto ${PORT}`);
  console.log(`=========================================`);
});
