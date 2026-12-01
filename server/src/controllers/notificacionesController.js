import * as webpushModule from 'web-push';
import { query } from '../config/db.js';

const webpush = webpushModule.default || webpushModule;

if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:dvg310706@gmail.com',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
}

const enviarPushAUsuario = async (usuarioId, payload) => {
  const subsRes = await query(
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE usuario_id = $1',
    [usuarioId]
  );

  let enviados = 0;
  for (const sub of subsRes.rows) {
    const pushConfig = {
      endpoint: sub.endpoint,
      keys: { p256dh: sub.p256dh, auth: sub.auth },
    };

    try {
      await webpush.sendNotification(pushConfig, JSON.stringify(payload));
      enviados++;
    } catch (err) {
      // Eliminar suscripciones revocadas o expiradas por el navegador
      if (err.statusCode === 404 || err.statusCode === 410) {
        await query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
      } else {
        console.error('Error enviando Web Push:', err.message);
      }
    }
  }
  return enviados;
};

const construirMensajePorDias = (diasRestantes, tituloBase, cuerpoBase) => {
  if (diasRestantes >= 2) {
    return {
      title: `Faltan 2 días • ${tituloBase}`,
      body: cuerpoBase,
    };
  }
  if (diasRestantes === 1) {
    return {
      title: `Mañana es el día • ${tituloBase}`,
      body: cuerpoBase,
    };
  }
  return {
    title: `¡Hoy toca! • ${tituloBase}`,
    body: cuerpoBase,
  };
};

export const getVapidPublicKey = (req, res) => {
  res.json({
    ok: true,
    publicKey: process.env.VAPID_PUBLIC_KEY || '',
  });
};

export const getRecordatoriosActivos = async (req, res, next) => {
  try {
    const result = await query(
      `SELECT clave_unica, envios_realizados, fecha_evento
       FROM notificaciones_programadas
       WHERE usuario_id = $1 AND activa = TRUE`,
      [req.user.id]
    );

    res.json({
      ok: true,
      recordatorios: result.rows,
    });
  } catch (error) {
    next(error);
  }
};

export const activarRecordatorioPush = async (req, res, next) => {
  try {
    const {
      subscription,
      tanda_id,
      clave_unica,
      titulo,
      cuerpo,
      url_destino,
      fecha_evento,
    } = req.body;

    // 1. Guardar o actualizar la suscripción push del dispositivo actual
    if (subscription?.endpoint && subscription?.keys?.p256dh && subscription?.keys?.auth) {
      await query(
        `INSERT INTO push_subscriptions (usuario_id, endpoint, p256dh, auth)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (endpoint) DO UPDATE
           SET usuario_id = EXCLUDED.usuario_id,
               p256dh = EXCLUDED.p256dh,
               auth = EXCLUDED.auth`,
        [req.user.id, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth]
      );
    }

    // 2. Registrar o reactivar el recordatorio en la base de datos
    const upsertRes = await query(
      `INSERT INTO notificaciones_programadas
         (usuario_id, tanda_id, clave_unica, titulo, cuerpo, url_destino, fecha_evento, activa)
       VALUES ($1, $2, $3, $4, $5, $6, $7::date, TRUE)
       ON CONFLICT (clave_unica) DO UPDATE
         SET titulo = EXCLUDED.titulo,
             cuerpo = EXCLUDED.cuerpo,
             url_destino = EXCLUDED.url_destino,
             fecha_evento = EXCLUDED.fecha_evento,
             activa = TRUE
       RETURNING *,
                 (fecha_evento - CURRENT_DATE) AS dias_restantes,
                 (ultima_fecha_envio = CURRENT_DATE) AS ya_enviado_hoy`,
      [
        req.user.id,
        tanda_id || null,
        clave_unica,
        titulo,
        cuerpo,
        url_destino || '/tandas',
        fecha_evento,
      ]
    );

    const rec = upsertRes.rows[0];
    const diasRestantes = Number(rec.dias_restantes);

    // 3. Si faltan 2, 1 o 0 días y aún no se envió notificación hoy, enviar la de hoy de inmediato
    if (diasRestantes >= 0 && diasRestantes <= 2 && !rec.ya_enviado_hoy && rec.envios_realizados < 3) {
      const msg = construirMensajePorDias(diasRestantes, rec.titulo, rec.cuerpo);
      await enviarPushAUsuario(req.user.id, {
        ...msg,
        url: rec.url_destino,
        tag: rec.clave_unica,
      });

      const nuevosEnvios = rec.envios_realizados + 1;
      const sigueActiva = diasRestantes > 0 && nuevosEnvios < 3;

      await query(
        `UPDATE notificaciones_programadas
         SET envios_realizados = $1,
             ultima_fecha_envio = CURRENT_DATE,
             activa = $2
         WHERE id = $3`,
        [nuevosEnvios, sigueActiva, rec.id]
      );
    }

    res.status(201).json({
      ok: true,
      mensaje: 'Recordatorio de 3 días activado.',
      clave_unica,
    });
  } catch (error) {
    next(error);
  }
};

export const procesarNotificacionesDiarias = async () => {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return 0;

  const pendientesRes = await query(
    `SELECT np.*,
            (np.fecha_evento - CURRENT_DATE) AS dias_restantes
     FROM notificaciones_programadas np
     WHERE np.activa = TRUE
       AND np.envios_realizados < 3
       AND (np.ultima_fecha_envio IS NULL OR np.ultima_fecha_envio < CURRENT_DATE)`
  );

  let totalDespachadas = 0;

  for (const rec of pendientesRes.rows) {
    const dias = Number(rec.dias_restantes);

    // Si la fecha ya pasó, desactivar el recordatorio
    if (dias < 0) {
      await query('UPDATE notificaciones_programadas SET activa = FALSE WHERE id = $1', [rec.id]);
      continue;
    }

    // Solo enviar cuando faltan 2 días, 1 día o es el mismo día (0)
    if (dias >= 0 && dias <= 2) {
      const msg = construirMensajePorDias(dias, rec.titulo, rec.cuerpo);
      await enviarPushAUsuario(rec.usuario_id, {
        ...msg,
        url: rec.url_destino,
        tag: rec.clave_unica,
      });

      const nuevosEnvios = rec.envios_realizados + 1;
      const sigueActiva = dias > 0 && nuevosEnvios < 3;

      await query(
        `UPDATE notificaciones_programadas
         SET envios_realizados = $1,
             ultima_fecha_envio = CURRENT_DATE,
             activa = $2
         WHERE id = $3`,
        [nuevosEnvios, sigueActiva, rec.id]
      );

      totalDespachadas++;
    }
  }

  return totalDespachadas;
};

export const ejecutarCronNotificaciones = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const secret = process.env.CRON_SECRET;

    if (secret && authHeader !== `Bearer ${secret}`) {
      return res.status(401).json({ ok: false, mensaje: 'No autorizado.' });
    }

    const enviadas = await procesarNotificacionesDiarias();
    res.json({ ok: true, enviadas });
  } catch (error) {
    next(error);
  }
};