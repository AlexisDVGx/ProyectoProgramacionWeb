import { Router } from 'express';
import { body } from 'express-validator';
import {
  getVapidPublicKey,
  getRecordatoriosActivos,
  activarRecordatorioPush,
  ejecutarCronNotificaciones,
} from '../controllers/notificacionesController.js';
import { verifyToken } from '../middlewares/authMiddleware.js';
import { validateRequest } from '../middlewares/errorHandler.js';

const router = Router();

// Endpoint para disparo diario automático (Vercel Cron / scheduler)
router.post('/cron', ejecutarCronNotificaciones);
router.get('/cron', ejecutarCronNotificaciones);

// Endpoints autenticados de la administradora
router.get('/vapid-public-key', verifyToken, getVapidPublicKey);
router.get('/activas', verifyToken, getRecordatoriosActivos);

router.post(
  '/activar',
  verifyToken,
  [
    body('clave_unica').trim().notEmpty(),
    body('titulo').trim().notEmpty(),
    body('cuerpo').trim().notEmpty(),
    body('fecha_evento').isISO8601(),
    body('tanda_id').optional({ nullable: true }).isInt(),
    body('url_destino').optional().trim(),
    validateRequest,
  ],
  activarRecordatorioPush
);

export default router;