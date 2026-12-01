import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Bell,
  BellRing,
  Clock,
  RefreshCw,
  ChevronRight,
  HandCoins,
  Repeat,
  Award,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { db } from '../db/dexieDb.js';
import { normalizarTexto } from '../services/tandasYGastosService.js';
import {
  activarNotificacionRecordatorio,
  obtenerClavesActivadasLocal,
  sincronizarClavesActivadasServidor,
} from '../services/pushNotificationService.js';

const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const parseFechaLocal = (fechaStr) => {
  if (!fechaStr) return null;
  const limpia = String(fechaStr).slice(0, 10);
  const [y, m, d] = limpia.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, 12, 0, 0);
};

const aISODate = (fecha) => {
  const y = fecha.getFullYear();
  const m = String(fecha.getMonth() + 1).padStart(2, '0');
  const d = String(fecha.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const calcularDiasRestantes = (fechaObjetivo) => {
  if (!fechaObjetivo) return 999;
  const hoy = new Date();
  const hoyCero = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), 12, 0, 0);
  const diffMs = fechaObjetivo.getTime() - hoyCero.getTime();
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
};

const formatearDiaFrase = (fechaObjetivo, diasRestantes) => {
  if (!fechaObjetivo) return 'pronto';
  if (diasRestantes === 0) return 'hoy';
  if (diasRestantes === 1) return 'mañana';
  const diaSemana = DIAS_SEMANA[fechaObjetivo.getDay()];
  const diaNum = fechaObjetivo.getDate();
  const mes = MESES_CORTOS[fechaObjetivo.getMonth()];
  if (diasRestantes < 0) {
    return `el ${diaSemana} ${diaNum} ${mes}`;
  }
  return `este ${diaSemana} ${diaNum} ${mes}`;
};

export default function DashboardPage({ user, isOnline, syncing, onSync, onNavigate }) {
  const usuarioActual = user || JSON.parse(localStorage.getItem('user_data') || 'null');
  const nombreAdminNorm = normalizarTexto(usuarioActual?.nombre || '');

  const [clavesActivadas, setClavesActivadas] = useState(() => obtenerClavesActivadasLocal());
  const [activandoClave, setActivandoClave] = useState(null);
  const [mensajePush, setMensajePush] = useState(null);

  useEffect(() => {
    sincronizarClavesActivadasServidor().then(setClavesActivadas);
  }, []);

  const clientes = useLiveQuery(() => db.clientes.toArray(), [], []);
  const ventas = useLiveQuery(() => db.ventas_credito.toArray(), [], []);
  const abonos = useLiveQuery(() => db.abonos.toArray(), [], []);
  const tandas = useLiveQuery(() => db.tandas.toArray(), [], []);
  const tandaParticipantes = useLiveQuery(() => db.tanda_participantes.toArray(), [], []);
  const tandaPagos = useLiveQuery(() => db.tanda_pagos.toArray(), [], []);
  const gastos = useLiveQuery(() => db.gastos.toArray(), [], []);

  const pendientesSync =
    clientes.filter((c) => c.sync_status === 'pending').length +
    ventas.filter((v) => v.sync_status === 'pending').length +
    abonos.filter((a) => a.sync_status === 'pending').length +
    tandaPagos.filter((p) => p.sync_status === 'pending').length +
    gastos.filter((g) => g.sync_status === 'pending').length +
    tandas.filter((t) => t.sync_status === 'pending' && t.estado === 'FINALIZADA').length;

  const irAApartado = (tab, payload = {}) => {
    if (typeof onNavigate === 'function') {
      onNavigate(tab, payload);
    }
    window.dispatchEvent(new CustomEvent('app:navigate', { detail: { tab, payload } }));
  };

  // ============================================================================
  // CONSTRUCCIÓN DE AVISOS IMPORTANTES
  // ============================================================================
  const avisos = [];

  // 1. Avisos de clientes con saldo pendiente ("Cliente X te debe $XXX")
  const clientesConDeuda = clientes
    .map((cliente) => {
      const ventasPendientes = ventas.filter(
        (v) =>
          v.estado === 'PENDIENTE' &&
          ((cliente.id && v.cliente_id === cliente.id) || v.cliente_token === cliente.token_acceso)
      );
      if (ventasPendientes.length === 0) return null;

      const deudaTotal = ventasPendientes.reduce((acc, v) => acc + Number(v.saldo_pendiente), 0);
      const fechasOrdenadas = ventasPendientes
        .map((v) => parseFechaLocal(v.fecha_venta))
        .filter(Boolean)
        .sort((a, b) => a.getTime() - b.getTime());

      const fechaMasAntigua = fechasOrdenadas[0] || new Date();
      const conceptos = ventasPendientes.map((v) => v.concepto).join(', ');

      return {
        id: `deuda-cliente-${cliente.local_id}`,
        tipo: 'COBRO_CLIENTE',
        tabDestino: 'cobros',
        payloadDestino: { clienteId: cliente.id, clienteToken: cliente.token_acceso },
        titulo: `Cliente ${cliente.nombre} te debe $${deudaTotal.toFixed(2)}`,
        subtitulo: conceptos,
        fechaOrden: fechaMasAntigua.getTime(),
        fechaTexto: `Cuenta del ${fechaMasAntigua.getDate()} ${MESES_CORTOS[fechaMasAntigua.getMonth()]}`,
        monto: deudaTotal,
        esUrgente: true,
        permiteNotificacion: false,
      };
    })
    .filter(Boolean);

  avisos.push(...clientesConDeuda);

  // 2. Avisos de tandas activas (próximos pagos de integrantes y entregas)
  const tandasActivas = tandas.filter((t) => t.estado !== 'FINALIZADA');

  for (const tanda of tandasActivas) {
    const listaParticipantes = tandaParticipantes
      .filter((p) => p.tanda_id === tanda.id)
      .sort((a, b) => Number(a.numero_turno) - Number(b.numero_turno));

    if (listaParticipantes.length === 0) continue;

    const diasPorRonda = tanda.frecuencia === 'SEMANAL' ? 7 : 15;
    const fechaInicio = parseFechaLocal(tanda.fecha_inicio) || new Date();

    // Determinar la ronda actual pendiente
    let rondaVigente = 1;
    for (let r = 1; r <= Number(tanda.total_rondas); r++) {
      const beneficiarioR = listaParticipantes.find((p) => Number(p.numero_turno) === r);
      const pagadoresR = listaParticipantes.filter((p) => Number(p.numero_turno) !== r);
      const todosPagaron = pagadoresR.every((p) =>
        tandaPagos.some((pg) => pg.participante_id === p.id && Number(pg.numero_ronda) === r)
      );

      if (!todosPagaron || !beneficiarioR?.entregado) {
        rondaVigente = r;
        break;
      }
      rondaVigente = r;
    }

    const fechaCorteRonda = new Date(fechaInicio.getTime());
    fechaCorteRonda.setDate(fechaCorteRonda.getDate() + diasPorRonda * (rondaVigente - 1));
    const diasRestantes = calcularDiasRestantes(fechaCorteRonda);
    const fraseDia = formatearDiaFrase(fechaCorteRonda, diasRestantes);
    const fechaEventoISO = aISODate(fechaCorteRonda);
    const montoAportacion = Number(tanda.monto_aportacion);

    // 2A. Aviso de entrega / turno de la tanda
    const beneficiario = listaParticipantes.find((p) => Number(p.numero_turno) === rondaVigente);
    if (beneficiario && !beneficiario.entregado) {
      const nombreBeneficiario = beneficiario.nombre || beneficiario.cliente_nombre || 'Participante';
      const esAdmin = nombreAdminNorm && normalizarTexto(nombreBeneficiario) === nombreAdminNorm;
      const pozo = montoAportacion * Math.max(1, Number(tanda.total_rondas) - 1);
      const claveEntrega = `tanda-${tanda.id}-ronda-${rondaVigente}-entrega`;

      const tituloEntrega = esAdmin
        ? `Se acerca tu próximo pago/entrega de la tanda "${tanda.nombre}" ($${pozo.toFixed(2)})`
        : `Toca entregar tanda "${tanda.nombre}" a ${nombreBeneficiario} ($${pozo.toFixed(2)})`;

      avisos.push({
        id: claveEntrega,
        claveUnica: claveEntrega,
        tandaId: tanda.id,
        tipo: 'ENTREGA_TANDA',
        tabDestino: 'tandas',
        payloadDestino: { tandaId: tanda.id, ronda: rondaVigente },
        titulo: tituloEntrega,
        subtitulo: `Ronda ${rondaVigente} de ${tanda.total_rondas} · Fecha: ${fraseDia}`,
        fechaOrden: fechaCorteRonda.getTime(),
        fechaEventoISO,
        diasRestantes,
        monto: pozo,
        esUrgente: diasRestantes <= 2,
        permiteNotificacion: diasRestantes >= 0 && diasRestantes <= 2,
        pushTitulo: `Tanda ${tanda.nombre} (Ronda ${rondaVigente})`,
        pushCuerpo: tituloEntrega,
      });
    }

    // 2B. Avisos de integrantes que deben pagar en la ronda vigente
    const pagadoresPendientes = listaParticipantes.filter((p) => {
      if (Number(p.numero_turno) === rondaVigente) return false;
      const yaPago = tandaPagos.some(
        (pg) => pg.participante_id === p.id && Number(pg.numero_ronda) === rondaVigente
      );
      return !yaPago;
    });

    for (const part of pagadoresPendientes) {
      const nombrePart = part.nombre || part.cliente_nombre || 'Integrante';
      const clavePago = `tanda-${tanda.id}-ronda-${rondaVigente}-part-${part.id}`;

      const tituloPago =
        diasRestantes < 0
          ? `${nombrePart} tiene pago atrasado (${fraseDia}) en "${tanda.nombre}" ($${montoAportacion.toFixed(2)})`
          : `${nombrePart} le toca pagar ${fraseDia} en "${tanda.nombre}" ($${montoAportacion.toFixed(2)})`;

      avisos.push({
        id: clavePago,
        claveUnica: clavePago,
        tandaId: tanda.id,
        tipo: 'COBRO_TANDA',
        tabDestino: 'tandas',
        payloadDestino: { tandaId: tanda.id, ronda: rondaVigente },
        titulo: tituloPago,
        subtitulo: `Ronda ${rondaVigente} · Aportación $${montoAportacion.toFixed(2)}`,
        fechaOrden: fechaCorteRonda.getTime(),
        fechaEventoISO,
        diasRestantes,
        monto: montoAportacion,
        esUrgente: diasRestantes <= 2,
        permiteNotificacion: diasRestantes >= 0 && diasRestantes <= 2,
        pushTitulo: `Cobro de tanda: ${tanda.nombre}`,
        pushCuerpo: tituloPago,
      });
    }
  }

  // Ordenar por fecha más próxima/antigua primero y, en empate, por monto mayor
  const avisosOrdenados = [...avisos].sort((a, b) => {
    if (a.fechaOrden !== b.fechaOrden) {
      return a.fechaOrden - b.fechaOrden;
    }
    return b.monto - a.monto;
  });

  const handleActivarNotificacion = async (e, aviso) => {
    e.stopPropagation();
    setMensajePush(null);
    setActivandoClave(aviso.claveUnica);

    try {
      await activarNotificacionRecordatorio({
        tanda_id: aviso.tandaId,
        clave_unica: aviso.claveUnica,
        titulo: aviso.pushTitulo,
        cuerpo: aviso.pushCuerpo,
        url_destino: '/tandas',
        fecha_evento: aviso.fechaEventoISO,
      });

      setClavesActivadas((prev) =>
        prev.includes(aviso.claveUnica) ? prev : [...prev, aviso.claveUnica]
      );
      setMensajePush({
        tipo: 'ok',
        texto: 'Notificación activada: recibirás 1 aviso diario (2 días antes, 1 día antes y el día del pago).',
      });
    } catch (err) {
      setMensajePush({
        tipo: 'error',
        texto: err.message,
      });
    } finally {
      setActivandoClave(null);
    }
  };

  const lastSync = localStorage.getItem('last_sync');

  return (
    <div className="space-y-4">
      {/* Alerta de sincronización offline */}
      {pendientesSync > 0 && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-amber-900">
            <Clock size={18} className="shrink-0 text-amber-600" />
            <p className="text-xs font-medium">
              Tienes <strong>{pendientesSync}</strong>{' '}
              {pendientesSync === 1 ? 'cambio local' : 'cambios locales'} sin subir a la nube.
            </p>
          </div>
          {isOnline && (
            <button
              onClick={onSync}
              disabled={syncing}
              className="px-3 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-bold shrink-0 inline-flex items-center gap-1"
            >
              <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} /> Subir
            </button>
          )}
        </div>
      )}

      {/* Encabezado de Avisos Importantes */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-800">Avisos Importantes</h2>
          <p className="text-xs text-slate-500">
            Ordenados por fecha más próxima y monto · {avisosOrdenados.length}{' '}
            {avisosOrdenados.length === 1 ? 'pendiente' : 'pendientes'}
          </p>
        </div>
        {lastSync && <span className="text-[11px] text-slate-400">Sync: {lastSync}</span>}
      </div>

      {/* Feedback de activación de notificaciones */}
      {mensajePush && (
        <div
          className={`p-3 rounded-2xl text-xs border flex items-start justify-between gap-2 ${
            mensajePush.tipo === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          <div className="flex items-start gap-2">
            {mensajePush.tipo === 'ok' ? (
              <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600" />
            )}
            <span>{mensajePush.texto}</span>
          </div>
          <button
            type="button"
            onClick={() => setMensajePush(null)}
            className="font-bold text-slate-400 hover:text-slate-600"
          >
            ✕
          </button>
        </div>
      )}

      {/* Listado de Avisos */}
      {avisosOrdenados.length === 0 ? (
        <div className="bg-white rounded-2xl p-8 text-center border border-slate-200 space-y-2">
          <CheckCircle2 size={34} className="mx-auto text-emerald-500" />
          <p className="text-sm font-bold text-slate-700">¡Todo al día!</p>
          <p className="text-xs text-slate-500">
            No tienes cobros de clientes ni pagos de tandas pendientes por ahora.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {avisosOrdenados.map((aviso) => {
            const esCobroCliente = aviso.tipo === 'COBRO_CLIENTE';
            const esEntregaTanda = aviso.tipo === 'ENTREGA_TANDA';
            const yaActivada = aviso.claveUnica && clavesActivadas.includes(aviso.claveUnica);
            const cargandoEste = activandoClave === aviso.claveUnica;

            const Icono = esCobroCliente ? HandCoins : esEntregaTanda ? Award : Repeat;
            const badgeEstilo = esCobroCliente
              ? 'bg-amber-100 text-amber-800'
              : esEntregaTanda
                ? 'bg-teal-100 text-teal-800'
                : 'bg-indigo-100 text-indigo-800';

            const etiquetaTipo = esCobroCliente
              ? 'Cobro a cliente'
              : esEntregaTanda
                ? 'Turno / Entrega de tanda'
                : 'Pago de tanda';

            return (
              <div
                key={aviso.id}
                onClick={() => irAApartado(aviso.tabDestino, aviso.payloadDestino)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) =>
                  e.key === 'Enter' && irAApartado(aviso.tabDestino, aviso.payloadDestino)
                }
                className="bg-white rounded-2xl p-4 border border-slate-200 hover:border-teal-600 shadow-sm space-y-3 cursor-pointer transition"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className={`p-2.5 rounded-xl shrink-0 ${badgeEstilo}`}>
                      <Icono size={19} />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <span
                        className={`inline-block text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${badgeEstilo}`}
                      >
                        {etiquetaTipo}
                      </span>
                      <h3 className="text-sm font-bold text-slate-800 leading-snug">
                        {aviso.titulo}
                      </h3>
                      <p className="text-xs text-slate-500">{aviso.subtitulo}</p>
                    </div>
                  </div>

                  <ChevronRight size={18} className="text-slate-400 shrink-0 mt-1" />
                </div>

                {/* Pie de tarjeta: Acción directa + Botón Activar Notificación (2 días antes) */}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold text-teal-700">
                    Toca para ir a {esCobroCliente ? 'Cobros' : 'Tandas'} →
                  </span>

                  {aviso.permiteNotificacion && (
                    <button
                      type="button"
                      disabled={yaActivada || cargandoEste}
                      onClick={(e) => handleActivarNotificacion(e, aviso)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                        yaActivada
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default'
                          : 'bg-teal-700 hover:bg-teal-800 text-white shadow-2xs'
                      }`}
                    >
                      {yaActivada ? (
                        <>
                          <BellRing size={14} /> Notificación activada (3 días)
                        </>
                      ) : (
                        <>
                          <Bell size={14} />
                          {cargandoEste ? 'Activando...' : 'Activar notificación'}
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}