import { Trash2 } from 'lucide-react';

export default function ConfirmDeleteModal({
  abierto,
  titulo = '¿Confirmar eliminación?',
  mensaje,
  detalle,
  textoConfirmar = 'Sí, eliminar',
  cargando = false,
  onConfirmar,
  onCancelar,
}) {
  if (!abierto) return null;

  return (
    <div
      onClick={() => !cargando && onCancelar?.()}
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-white rounded-2xl p-6 shadow-xl border border-slate-200 text-center space-y-4"
      >
        <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
          <Trash2 size={24} />
        </div>

        <div className="space-y-1.5">
          <h3 className="text-base font-bold text-slate-800">{titulo}</h3>
          {mensaje && <p className="text-xs text-slate-600 leading-relaxed">{mensaje}</p>}
          {detalle && (
            <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 mt-2">
              {detalle}
            </p>
          )}
          <p className="text-[11px] text-slate-400 pt-1">Esta acción no se puede deshacer.</p>
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            disabled={cargando}
            onClick={onCancelar}
            className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={cargando}
            onClick={onConfirmar}
            className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-sm transition disabled:opacity-50"
          >
            {cargando ? 'Eliminando...' : textoConfirmar}
          </button>
        </div>
      </div>
    </div>
  );
}