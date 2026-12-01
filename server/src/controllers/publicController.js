import { query } from '../config/db.js';

export const getEstadoCuentaPublico = async (req, res, next) => {
  try {
    const { token } = req.params;

    const clienteRes = await query(
      `SELECT c.id, c.nombre, c.telefono, u.negocio_nombre
       FROM clientes c
       JOIN usuarios u ON c.usuario_id = u.id
       WHERE c.token_acceso = $1::uuid AND c.activo = TRUE`,
      [token]
    );

    if (clienteRes.rows.length === 0) {
      return res.status(404).json({ ok: false, mensaje: 'Enlace de estado de cuenta no válido.' });
    }

    const cliente = clienteRes.rows[0];

    const ventasRes = await query(
      `SELECT id, concepto, monto_total, saldo_pendiente, estado, fecha_venta
       FROM ventas_credito
       WHERE cliente_id = $1
       ORDER BY estado DESC, fecha_venta DESC`,
      [cliente.id]
    );

    const abonosRes = await query(
      `SELECT a.id, a.venta_id, a.monto, a.fecha_abono, a.folio, a.notas
       FROM abonos a
       JOIN ventas_credito v ON a.venta_id = v.id
       WHERE v.cliente_id = $1
       ORDER BY a.fecha_abono DESC`,
      [cliente.id]
    );

    res.json({
      ok: true,
      negocio: cliente.negocio_nombre,
      cliente: { nombre: cliente.nombre, telefono: cliente.telefono },
      ventas: ventasRes.rows,
      abonos: abonosRes.rows,
      tandas: [],
      tanda_pagos: [],
    });
  } catch (error) {
    next(error);
  }
};