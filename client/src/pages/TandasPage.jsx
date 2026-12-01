import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  PlusCircle,
  Repeat,
  CheckCircle2,
  Clock,
  Award,
  Users,
  Calendar,
  Trash2,
  Archive,
  UserCheck,
  AlertTriangle,
  FileText,
  Search,
  Phone,
  X,
} from 'lucide-react';
import { db } from '../db/dexieDb.js';
import { generarComprobanteTandaPDF } from '../services/pdfReceiptService.js';
import {
  crearTandaOnline,
  eliminarTandaOfflineFirst,
  finalizarTandaOfflineFirst,
  registrarPagoTandaOfflineFirst,
  toggleEntregaTurno,
} from '../services/tandasYGastosService.js';
import {
  LADAS_PAISES,
  separarLadaYNumero,
  formatearTelefonoVisible,
} from '../utils/phoneUtils.js';
import ConfirmDeleteModal from '../components/ConfirmDeleteModal.jsx';

const calcularFechaEstimada = (fechaInicio, frecuencia, indiceTurno) => {
  if (!fechaInicio) return '';
  const base = new Date(`${fechaInicio}T12:00:00`);
  const diasPorRonda = frecuencia === 'SEMANAL' ? 7 : 15;
  base.setDate(base.getDate() + diasPorRonda * indiceTurno);
  return base.toISOString().split('T')[0];
};

export default function TandasPage({ user }) {
  const usuarioActual = user || JSON.parse(localStorage.getItem('user_data') || 'null');

  const tandas = useLiveQuery(() => db.tandas.toArray(), [], []);
  const participantes = useLiveQuery(() => db.tanda_participantes.toArray(), [], []);
  const pagos = useLiveQuery(() => db.tanda_pagos.toArray(), [], []);
  const clientes = useLiveQuery(() => db.clientes.orderBy('nombre').toArray(), [], []);

  const [vistaEstado, setVistaEstado] = useState('ACTIVA'); // 'ACTIVA' | 'FINALIZADA'
  const [rondaActivaPorTanda, setRondaActivaPorTanda] = useState({});
  const [alertaAviso, setAlertaAviso] = useState(null);
  const [tandaPorTerminar, setTandaPorTerminar] = useState(null);
  const [tandaPorEliminar, setTandaPorEliminar] = useState(null);
  const [eliminandoTanda, setEliminandoTanda] = useState(false);

  // Modal Nueva Tanda
  const [modalNueva, setModalNueva] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [errorModal, setErrorModal] = useState('');

  // Campos para agregar participante independiente
  const [nuevoPart, setNuevoPart] = useState({
    nombre: '',
    lada: '52',
    telefono: '',
    cliente_id: null,
  });
  const [mostrarBuscadorClientes, setMostrarBuscadorClientes] = useState(false);
  const [busquedaCliente, setBusquedaCliente] = useState('');

  const [formTanda, setFormTanda] = useState({
    nombre: '',
    monto_aportacion: '',
    frecuencia: 'QUINCENAL',
    fecha_inicio: new Date().toISOString().split('T')[0],
    turnos: [],
  });

  const tandasActivas = tandas.filter((t) => t.estado !== 'FINALIZADA');
  const tandasTerminadas = tandas.filter((t) => t.estado === 'FINALIZADA');
  const tandasMostradas = vistaEstado === 'FINALIZADA' ? tandasTerminadas : tandasActivas;

  const puedeTerminarTanda = (tanda, listaParticipantes) => {
    if (tanda.estado === 'FINALIZADA' || listaParticipantes.length < 2) return false;

    const todosEntregados = listaParticipantes.every((p) => Boolean(p.entregado));
    if (!todosEntregados) return false;

    for (let ronda = 1; ronda <= Number(tanda.total_rondas); ronda++) {
      const pagadoresRonda = listaParticipantes.filter((p) => Number(p.numero_turno) !== ronda);
      const todosPagaronRonda = pagadoresRonda.every((p) =>
        pagos.some((pg) => pg.participante_id === p.id && Number(pg.numero_ronda) === ronda)
      );
      if (!todosPagaronRonda) return false;
    }

    return true;
  };

  const seleccionarClienteExistente = (cliente) => {
    const { lada, numero } = separarLadaYNumero(cliente.telefono);
    setNuevoPart({
      nombre: cliente.nombre,
      lada,
      telefono: numero,
      cliente_id: cliente.id || null,
    });
    setMostrarBuscadorClientes(false);
    setBusquedaCliente('');
  };

  const agregarParticipanteATurno = () => {
    setErrorModal('');
    if (nuevoPart.nombre.trim().length < 2) {
      return setErrorModal('Ingresa el nombre del participante de la tanda.');
    }

    const numeroLimpio = nuevoPart.telefono.replace(/\D/g, '');
    if (!/^\d{7,12}$/.test(numeroLimpio)) {
      return setErrorModal('Ingresa un teléfono válido (7 a 10 dígitos) para el participante.');
    }

    const telefonoCompleto = `${nuevoPart.lada}${numeroLimpio}`;

    setFormTanda((prev) => ({
      ...prev,
      turnos: [
        ...prev.turnos,
        {
          nombre: nuevoPart.nombre.trim(),
          telefono: telefonoCompleto,
          cliente_id: nuevoPart.cliente_id || null,
        },
      ],
    }));

    setNuevoPart({ nombre: '', lada: '52', telefono: '', cliente_id: null });
  };

  const handleIncluirAdmin = () => {
    if (!usuarioActual?.nombre) return;
    setErrorModal('');
    setFormTanda((prev) => ({
      ...prev,
      turnos: [
        ...prev.turnos,
        {
          nombre: usuarioActual.nombre.trim(),
          telefono: '520000000000',
          cliente_id: null,
        },
      ],
    }));
  };

  const quitarParticipanteDeTurno = (index) => {
    setFormTanda((prev) => ({
      ...prev,
      turnos: prev.turnos.filter((_, idx) => idx !== index),
    }));
  };

  const handleCrearTanda = async (e) => {
    e.preventDefault();
    setErrorModal('');
    setGuardando(true);

    try {
      const participantesConFechas = formTanda.turnos.map((t, index) => ({
        nombre: t.nombre,
        telefono: t.telefono,
        cliente_id: t.cliente_id || null,
        fecha_entrega_estimada: calcularFechaEstimada(
          formTanda.fecha_inicio,
          formTanda.frecuencia,
          index
        ),
      }));

      await crearTandaOnline({
        nombre: formTanda.nombre,
        monto_aportacion: formTanda.monto_aportacion,
        frecuencia: formTanda.frecuencia,
        fecha_inicio: formTanda.fecha_inicio,
        participantes: participantesConFechas,
      });

      setModalNueva(false);
      setVistaEstado('ACTIVA');
      setNuevoPart({ nombre: '', lada: '52', telefono: '', cliente_id: null });
      setFormTanda({
        nombre: '',
        monto_aportacion: '',
        frecuencia: 'QUINCENAL',
        fecha_inicio: new Date().toISOString().split('T')[0],
        turnos: [],
      });
    } catch (err) {
      setErrorModal(err.message);
    } finally {
      setGuardando(false);
    }
  };

  const handleCobrarRonda = async (tanda, participante, numeroRonda) => {
    try {
      await registrarPagoTandaOfflineFirst({
        tanda,
        participante,
        numero_ronda: numeroRonda,
      });
    } catch (err) {
      setAlertaAviso({
        titulo: 'Aviso de cobro',
        mensaje: err.message,
      });
    }
  };

  const handleToggleEntrega = async ({
    tanda,
    participanteEnTurno,
    rondaActual,
    pagosEnRonda,
    totalPagadores,
  }) => {
    const nuevoEstado = !participanteEnTurno.entregado;

    if (nuevoEstado && pagosEnRonda < totalPagadores) {
      const faltantes = totalPagadores - pagosEnRonda;
      setAlertaAviso({
        titulo: 'No todos han pagado',
        mensaje: `En la Ronda ${rondaActual} se han cobrado ${pagosEnRonda} de ${totalPagadores} aportaciones. ${
          faltantes === 1
            ? 'Falta 1 aportación por cobrar'
            : `Faltan ${faltantes} aportaciones por cobrar`
        } antes de marcar la entrega.`,
      });
      return;
    }

    await toggleEntregaTurno({
      tandaId: tanda.id,
      participante: participanteEnTurno,
      entregado: nuevoEstado,
    });
  };

  const confirmarTerminarTanda = async () => {
    if (!tandaPorTerminar) return;
    const tanda = tandaPorTerminar;
    setTandaPorTerminar(null);
    await finalizarTandaOfflineFirst(tanda);
  };

  const confirmarEliminarTanda = async () => {
    if (!tandaPorEliminar) return;
    setEliminandoTanda(true);
    try {
      await eliminarTandaOfflineFirst(tandaPorEliminar);
      setTandaPorEliminar(null);
    } finally {
      setEliminandoTanda(false);
    }
  };

  const clientesFiltradosBusqueda = clientes.filter(
    (c) =>
      c.nombre.toLowerCase().includes(busquedaCliente.toLowerCase()) ||
      c.telefono.includes(busquedaCliente)
  );

  const paisSeleccionado =
    LADAS_PAISES.find((p) => p.code === nuevoPart.lada) || LADAS_PAISES[0];

  return (
    <div className="space-y-4">
      {/* Encabezado */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-800">Tandas y Ahorro</h2>
          <p className="text-xs text-slate-500">Integrantes exclusivos de tanda, rondas y entregas</p>
        </div>

        <button
          onClick={() => {
            setErrorModal('');
            setMostrarBuscadorClientes(false);
            setModalNueva(true);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold shadow-sm shrink-0"
        >
          <PlusCircle size={18} />
          Nueva Tanda
        </button>
      </div>

      {/* Pestañas Activas vs. Terminadas */}
      <div className="flex rounded-xl bg-slate-200/80 p-1">
        <button
          onClick={() => setVistaEstado('ACTIVA')}
          className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
            vistaEstado === 'ACTIVA'
              ? 'bg-white text-teal-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          Activas ({tandasActivas.length})
        </button>
        <button
          onClick={() => setVistaEstado('FINALIZADA')}
          className={`flex-1 py-2 text-xs font-bold rounded-lg transition inline-flex items-center justify-center gap-1.5 ${
            vistaEstado === 'FINALIZADA'
              ? 'bg-white text-teal-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          <Archive size={14} /> Terminadas ({tandasTerminadas.length})
        </button>
      </div>

      {/* Listado de Tandas */}
      {tandasMostradas.length === 0 ? (
        <div className="bg-white rounded-2xl p-8 text-center border border-slate-200 space-y-2">
          <Repeat size={32} className="mx-auto text-slate-300" />
          <p className="text-slate-600 font-medium text-sm">
            {vistaEstado === 'FINALIZADA'
              ? 'No tienes tandas terminadas aún'
              : 'No tienes tandas activas'}
          </p>
          <p className="text-xs text-slate-400">
            {vistaEstado === 'FINALIZADA'
              ? 'Cuando completes todas las rondas y entregas de una tanda podrás archivarla aquí.'
              : 'Crea una tanda semanal o quincenal sin mezclar los participantes con tus clientes.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {tandasMostradas.map((tanda) => {
            const listaParticipantes = participantes
              .filter((p) => p.tanda_id === tanda.id)
              .sort((a, b) => a.numero_turno - b.numero_turno);

            const esTerminada = tanda.estado === 'FINALIZADA';
            const listaParaTerminar = puedeTerminarTanda(tanda, listaParticipantes);

            const rondaActual = rondaActivaPorTanda[tanda.id] || 1;
            const participanteEnTurno = listaParticipantes.find(
              (p) => Number(p.numero_turno) === Number(rondaActual)
            );
            const nombreEnTurno =
              participanteEnTurno?.nombre || participanteEnTurno?.cliente_nombre || 'Participante';

            const aportantesEsperados = Math.max(1, Number(tanda.total_rondas) - 1);
            const pozoEfectivo = Number(tanda.monto_aportacion) * aportantesEsperados;

            const participantesQuePagan = listaParticipantes.filter(
              (p) => Number(p.numero_turno) !== Number(rondaActual)
            );

            const pagosEnRonda = participantesQuePagan.filter((p) =>
              pagos.some(
                (pg) =>
                  pg.participante_id === p.id && Number(pg.numero_ronda) === Number(rondaActual)
              )
            ).length;

            return (
              <div
                key={tanda.local_id}
                className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-4"
              >
                {/* Cabecera de la Tanda con botón Eliminar */}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-slate-800 text-base">{tanda.nombre}</h3>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-teal-50 text-teal-700">
                        {tanda.frecuencia}
                      </span>
                      {esTerminada && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 text-slate-700">
                          Finalizada
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Aportación: <strong>${Number(tanda.monto_aportacion).toFixed(2)}</strong> ·
                      Pozo a entregar:{' '}
                      <strong className="text-teal-700">${pozoEfectivo.toFixed(2)}</strong>
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs font-bold px-2.5 py-1 rounded-xl bg-slate-100 text-slate-700">
                      {tanda.total_rondas} rondas
                    </span>
                    <button
                      type="button"
                      onClick={() => setTandaPorEliminar(tanda)}
                      title="Eliminar tanda"
                      className="p-2 rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition"
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                </div>

                {/* Selector de Rondas */}
                <div>
                  <p className="text-[11px] font-semibold text-slate-400 uppercase mb-1.5">
                    Selecciona Ronda
                  </p>
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {Array.from({ length: tanda.total_rondas }, (_, i) => i + 1).map((num) => (
                      <button
                        key={num}
                        onClick={() =>
                          setRondaActivaPorTanda((prev) => ({ ...prev, [tanda.id]: num }))
                        }
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 transition ${
                          rondaActual === num
                            ? 'bg-teal-700 text-white shadow-sm'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        Ronda {num}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tarjeta del Beneficiario de la Ronda */}
                {participanteEnTurno && (
                  <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200/80 flex items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase text-teal-800">
                        <Award size={13} /> Recibe Tanda (Turno #{participanteEnTurno.numero_turno})
                      </span>
                      <p className="font-bold text-slate-800 text-sm">{nombreEnTurno}</p>
                      {participanteEnTurno.fecha_entrega_estimada && (
                        <p className="text-[11px] text-slate-500 flex items-center gap-1">
                          <Calendar size={11} /> Entrega:{' '}
                          {String(participanteEnTurno.fecha_entrega_estimada).slice(0, 10)}
                        </p>
                      )}
                    </div>

                    {esTerminada ? (
                      <span className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 text-white">
                        ✓ Entregada
                      </span>
                    ) : (
                      <button
                        onClick={() =>
                          handleToggleEntrega({
                            tanda,
                            participanteEnTurno,
                            rondaActual,
                            pagosEnRonda,
                            totalPagadores: participantesQuePagan.length,
                          })
                        }
                        className={`px-3 py-2 rounded-xl text-xs font-bold transition ${
                          participanteEnTurno.entregado
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white border border-teal-600 text-teal-700 hover:bg-teal-700 hover:text-white'
                        }`}
                      >
                        {participanteEnTurno.entregado ? '✓ Entregada' : 'Marcar Entrega'}
                      </button>
                    )}
                  </div>
                )}

                {/* Lista de Aportaciones de la Ronda */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="font-semibold flex items-center gap-1">
                      <Users size={13} /> Pagos Ronda {rondaActual}
                    </span>
                    <span>
                      <strong>{pagosEnRonda}</strong> de {participantesQuePagan.length} pagados
                    </span>
                  </div>

                  <div className="space-y-2">
                    {listaParticipantes.map((part) => {
                      const nombrePart = part.nombre || part.cliente_nombre || 'Participante';
                      const telPart = part.telefono || part.cliente_telefono || '';
                      const esSuTurno = Number(part.numero_turno) === Number(rondaActual);
                      const pagoRegistrado = pagos.find(
                        (pg) =>
                          pg.participante_id === part.id &&
                          Number(pg.numero_ronda) === Number(rondaActual)
                      );

                      return (
                        <div
                          key={part.local_id}
                          className={`flex items-center justify-between p-2.5 rounded-xl border ${
                            esSuTurno
                              ? 'bg-teal-50/40 border-teal-200'
                              : 'bg-slate-50 border-slate-200/80'
                          }`}
                        >
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                                #{part.numero_turno}
                              </span>
                              <span className="text-xs font-bold text-slate-800">{nombrePart}</span>
                            </div>
                            {telPart && telPart !== '520000000000' && (
                              <p className="text-[10px] text-slate-400 mt-0.5">
                                {formatearTelefonoVisible(telPart)}
                              </p>
                            )}
                            {pagoRegistrado && (
                              <p className="text-[10px] font-mono text-slate-400 mt-0.5">
                                Folio: {pagoRegistrado.folio}
                              </p>
                            )}
                          </div>

                          {esSuTurno ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-teal-100 text-teal-800">
                              <Award size={13} /> Su turno (No paga)
                            </span>
                          ) : pagoRegistrado ? (
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">
                                <CheckCircle2 size={13} /> Pagado
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  generarComprobanteTandaPDF({
                                    cliente: { nombre: nombrePart, telefono: telPart },
                                    tanda,
                                    participante: part,
                                    pago: pagoRegistrado,
                                  })
                                }
                                title="Descargar comprobante PDF"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white border border-slate-300 hover:border-teal-600 text-slate-700 hover:text-teal-700 text-xs font-semibold shadow-sm transition"
                              >
                                <FileText size={13} /> PDF
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => handleCobrarRonda(tanda, part, rondaActual)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shadow-sm"
                            >
                              <Clock size={13} /> Cobrar ${Number(tanda.monto_aportacion).toFixed(0)}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Botón Terminar Tanda cuando todas las rondas y entregas están completas */}
                {listaParaTerminar && (
                  <div className="pt-2 border-t border-slate-100">
                    <button
                      onClick={() => setTandaPorTerminar(tanda)}
                      className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm inline-flex items-center justify-center gap-1.5 transition"
                    >
                      <CheckCircle2 size={16} /> Terminar tanda y archivar en Terminadas
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Confirmar Eliminación de Tanda */}
      <ConfirmDeleteModal
        abierto={Boolean(tandaPorEliminar)}
        titulo="¿Eliminar esta tanda?"
        mensaje="Se borrará la tanda completa junto con todos sus integrantes y pagos registrados."
        detalle={tandaPorEliminar ? `Tanda: "${tandaPorEliminar.nombre}"` : ''}
        cargando={eliminandoTanda}
        onCancelar={() => setTandaPorEliminar(null)}
        onConfirmar={confirmarEliminarTanda}
      />

      {/* Recuadro centrado de confirmación para terminar tanda */}
      {tandaPorTerminar && (
        <div
          onClick={() => setTandaPorTerminar(null)}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-2xl p-6 shadow-xl border border-slate-200 text-center space-y-4"
          >
            <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 size={28} />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-800">¿Terminar tanda?</h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                ¿Deseas marcar <strong>"{tandaPorTerminar.nombre}"</strong> como terminada?
                Podrás consultarla cuando quieras en la pestaña <strong>Terminadas</strong>.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setTandaPorTerminar(null)}
                className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmarTerminarTanda}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition"
              >
                Sí, terminar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Recuadro centrado de advertencia cuando faltan pagos */}
      {alertaAviso && (
        <div
          onClick={() => setAlertaAviso(null)}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-2xl p-6 shadow-xl border border-slate-200 text-center space-y-4"
          >
            <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center mx-auto">
              <AlertTriangle size={26} />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-800">{alertaAviso.titulo}</h3>
              <p className="text-xs text-slate-500 leading-relaxed">{alertaAviso.mensaje}</p>
            </div>

            <button
              type="button"
              onClick={() => setAlertaAviso(null)}
              className="w-full py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold shadow-sm transition"
            >
              Entendido
            </button>
          </div>
        </div>
      )}

      {/* Modal Crear Nueva Tanda */}
      {modalNueva && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-md bg-white rounded-2xl p-5 shadow-xl space-y-4 my-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-slate-800">Crear Nueva Tanda</h3>
              <button onClick={() => setModalNueva(false)} className="text-slate-400">
                <X size={20} />
              </button>
            </div>

            {errorModal && (
              <div className="p-3 rounded-xl bg-red-50 text-red-700 text-xs border border-red-200">
                {errorModal}
              </div>
            )}

            <form onSubmit={handleCrearTanda} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Nombre de la tanda *
                </label>
                <input
                  type="text"
                  required
                  value={formTanda.nombre}
                  onChange={(e) => setFormTanda({ ...formTanda, nombre: e.target.value })}
                  placeholder="Ej. Tanda Quincenal Navidad"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Aportación ($) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="10"
                    required
                    value={formTanda.monto_aportacion}
                    onChange={(e) =>
                      setFormTanda({ ...formTanda, monto_aportacion: e.target.value })
                    }
                    placeholder="500.00"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Frecuencia *
                  </label>
                  <select
                    value={formTanda.frecuencia}
                    onChange={(e) => setFormTanda({ ...formTanda, frecuencia: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:border-teal-600"
                  >
                    <option value="QUINCENAL">Quincenal</option>
                    <option value="SEMANAL">Semanal</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Fecha de inicio (Ronda 1) *
                </label>
                <input
                  type="date"
                  required
                  value={formTanda.fecha_inicio}
                  onChange={(e) => setFormTanda({ ...formTanda, fecha_inicio: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-600"
                />
              </div>

              {/* Asignación de Turnos Independientes */}
              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="block text-xs font-semibold text-slate-600">
                    Integrantes de la tanda ({formTanda.turnos.length})
                  </label>
                  <div className="flex items-center gap-1.5">
                    {clientes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setMostrarBuscadorClientes((prev) => !prev)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold border border-slate-300"
                      >
                        <Search size={12} />
                        Buscar en mis clientes
                      </button>
                    )}
                    {usuarioActual && (
                      <button
                        type="button"
                        onClick={handleIncluirAdmin}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-700 text-[11px] font-bold border border-teal-200"
                      >
                        <UserCheck size={12} /> + Incluirme
                      </button>
                    )}
                  </div>
                </div>

                {/* Buscador desplegable opcional de clientes (solo copia nombre y teléfono) */}
                {mostrarBuscadorClientes && (
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-300 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-600">
                        Copiar datos desde Mis Clientes (no mezcla saldos)
                      </span>
                      <button
                        type="button"
                        onClick={() => setMostrarBuscadorClientes(false)}
                        className="text-slate-400 hover:text-slate-600"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={busquedaCliente}
                      onChange={(e) => setBusquedaCliente(e.target.value)}
                      placeholder="Escribe nombre o teléfono..."
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:border-teal-600"
                    />
                    <div className="max-h-28 overflow-y-auto space-y-1">
                      {clientesFiltradosBusqueda.length === 0 ? (
                        <p className="text-[11px] text-slate-400 text-center py-1">
                          Sin coincidencias
                        </p>
                      ) : (
                        clientesFiltradosBusqueda.map((cli) => (
                          <button
                            key={cli.local_id}
                            type="button"
                            onClick={() => seleccionarClienteExistente(cli)}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg bg-white hover:bg-teal-50 border border-slate-200 text-xs flex items-center justify-between"
                          >
                            <span className="font-semibold text-slate-800">{cli.nombre}</span>
                            <span className="text-[11px] text-slate-500">
                              {formatearTelefonoVisible(cli.telefono)}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* Formulario rápido de integrante exclusivo de tanda */}
                <div className="space-y-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                  <input
                    type="text"
                    value={nuevoPart.nombre}
                    onChange={(e) =>
                      setNuevoPart({ ...nuevoPart, nombre: e.target.value, cliente_id: null })
                    }
                    placeholder="Nombre del participante"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs focus:outline-none focus:border-teal-600"
                  />

                  <div className="flex gap-1.5">
                    <select
                      value={nuevoPart.lada}
                      onChange={(e) => setNuevoPart({ ...nuevoPart, lada: e.target.value })}
                      className="w-28 px-2 py-2 rounded-xl border border-slate-300 text-[11px] font-semibold bg-white focus:outline-none focus:border-teal-600 shrink-0"
                    >
                      {LADAS_PAISES.map((pais) => (
                        <option key={pais.code} value={pais.code}>
                          {pais.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="tel"
                      maxLength={paisSeleccionado.maxDigits}
                      value={nuevoPart.telefono}
                      onChange={(e) =>
                        setNuevoPart({
                          ...nuevoPart,
                          telefono: e.target.value.replace(/\D/g, ''),
                        })
                      }
                      placeholder="Teléfono (10 dígitos)"
                      className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs focus:outline-none focus:border-teal-600"
                    />
                    <button
                      type="button"
                      onClick={agregarParticipanteATurno}
                      className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold shrink-0"
                    >
                      + Turno
                    </button>
                  </div>
                </div>

                {/* Lista de turnos agregados */}
                {formTanda.turnos.length > 0 && (
                  <div className="max-h-36 overflow-y-auto space-y-1.5 bg-slate-50 p-2 rounded-xl border border-slate-200">
                    {formTanda.turnos.map((turno, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between text-xs bg-white px-2.5 py-1.5 rounded-lg border border-slate-200"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-teal-700">Turno #{idx + 1}:</span>{' '}
                          <span className="font-semibold text-slate-800">{turno.nombre}</span>
                          {turno.telefono !== '520000000000' && (
                            <span className="text-[10px] text-slate-400 ml-1.5 inline-flex items-center gap-0.5">
                              <Phone size={9} /> {formatearTelefonoVisible(turno.telefono)}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => quitarParticipanteDeTurno(idx)}
                          className="text-slate-400 hover:text-red-600 ml-2"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={guardando}
                className="w-full py-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-semibold text-sm shadow-sm disabled:opacity-50"
              >
                {guardando
                  ? 'Creando Tanda...'
                  : `Guardar Tanda (${formTanda.turnos.length} rondas)`}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}