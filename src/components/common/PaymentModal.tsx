import React, { useMemo, useRef, useState } from 'react';
import { X, CheckCircle2, DollarSign, Calendar, AlertTriangle } from 'lucide-react';
import { Service } from '../../types';
import { api } from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { advanceFixedMonthDate, formatCOP, getCyclesToCatchUp, getTodayIso } from '../../utils/formatters';

interface PaymentModalProps {
  service: Service;
  servicesGroup?: Service[];
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (nextDate: string, summaryMessage?: string) => void;
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pay_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  service,
  servicesGroup,
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { user } = useAuth();
  const effectiveServices = useMemo(
    () => (servicesGroup && servicesGroup.length > 0 ? servicesGroup : [service]),
    [service, servicesGroup]
  );

  const todayIso = getTodayIso();

  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>(() =>
    effectiveServices.map((s) => s.id)
  );
  const [cyclesByService, setCyclesByService] = useState<Record<string, number>>(() =>
    Object.fromEntries(effectiveServices.map((s) => [s.id, 1]))
  );

  const initialTotal = effectiveServices.reduce((sum, s) => sum + (Number(s.valor) || 0), 0);
  const [customSingleValor, setCustomSingleValor] = useState(initialTotal.toString());
  const [metodo, setMetodo] = useState('Transferencia (Bancolombia / Nequi)');
  const [comprobante, setComprobante] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());

  const targetServices = useMemo(
    () => effectiveServices.filter((s) => selectedServiceIds.includes(s.id)),
    [effectiveServices, selectedServiceIds]
  );

  const previews = useMemo(() => {
    return effectiveServices.map((srv) => {
      const cycles = cyclesByService[srv.id] || 1;
      const currentCycleDate = (srv.fecha_proximo_pago || todayIso).split('T')[0];
      const nextDate = advanceFixedMonthDate(currentCycleDate, srv.dia_ancla, cycles);
      const stillOverdue = nextDate <= todayIso;
      const catchUpCycles = getCyclesToCatchUp(currentCycleDate, srv.dia_ancla, todayIso);
      const lineTotal = (Number(srv.valor) || 0) * cycles;
      return {
        srv,
        cycles,
        currentCycleDate,
        nextDate,
        stillOverdue,
        catchUpCycles,
        lineTotal,
      };
    });
  }, [effectiveServices, cyclesByService, todayIso]);

  const selectedPreviews = useMemo(
    () => previews.filter((p) => selectedServiceIds.includes(p.srv.id)),
    [previews, selectedServiceIds]
  );

  const calculatedTotal = useMemo(
    () => selectedPreviews.reduce((sum, p) => sum + p.lineTotal, 0),
    [selectedPreviews]
  );

  const overdueAfterPayList = useMemo(
    () => selectedPreviews.filter((p) => p.stillOverdue),
    [selectedPreviews]
  );

  const isSingleSelected = selectedPreviews.length === 1;

  const resetIdempotency = () => {
    idempotencyKeyRef.current = createIdempotencyKey();
  };

  const handleToggleService = (srvId: string) => {
    resetIdempotency();
    setSelectedServiceIds((prev) => {
      const next = prev.includes(srvId) ? prev.filter((id) => id !== srvId) : [...prev, srvId];
      const nextSum = effectiveServices
        .filter((s) => next.includes(s.id))
        .reduce((sum, s) => sum + (Number(s.valor) || 0) * (cyclesByService[s.id] || 1), 0);
      setCustomSingleValor(nextSum.toString());
      return next;
    });
  };

  const handleCyclesChange = (srvId: string, nextCycles: number) => {
    const safe = Math.max(1, Math.min(12, nextCycles));
    resetIdempotency();
    setCyclesByService((prev) => {
      const updated = { ...prev, [srvId]: safe };
      const nextSum = effectiveServices
        .filter((s) => selectedServiceIds.includes(s.id))
        .reduce((sum, s) => sum + (Number(s.valor) || 0) * (updated[s.id] || 1), 0);
      setCustomSingleValor(nextSum.toString());
      return updated;
    });
  };

  const handleCatchUpAll = () => {
    resetIdempotency();
    const updated: Record<string, number> = { ...cyclesByService };
    for (const p of selectedPreviews) {
      if (p.stillOverdue) {
        updated[p.srv.id] = p.catchUpCycles;
      }
    }
    setCyclesByService(updated);
    const nextSum = effectiveServices
      .filter((s) => selectedServiceIds.includes(s.id))
      .reduce((sum, s) => sum + (Number(s.valor) || 0) * (updated[s.id] || 1), 0);
    setCustomSingleValor(nextSum.toString());
  };

  if (!isOpen) return null;

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (loading) return;

    if (targetServices.length === 0) {
      setError('Debes seleccionar al menos un servicio para registrar el pago.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      // Modo demo: no enviar token falso a la API de producción
      if (user?.email === 'demo@appcobros.com') {
        const lastNextDate = selectedPreviews[selectedPreviews.length - 1]?.nextDate || todayIso;
        onSuccess(lastNextDate, `Pago demo simulado (${selectedPreviews.length} servicio(s)).`);
        onClose();
        return;
      }

      const items = selectedPreviews.map((p) => ({
        servicio_id: p.srv.id,
        cycles: p.cycles,
        valor: isSingleSelected ? Number(customSingleValor) : p.lineTotal,
      }));

      const res = await api.registerBatchPayment({
        items,
        metodo_pago: metodo,
        comprobante_ref: comprobante,
        idempotency_key: idempotencyKeyRef.current,
      });

      const summary = res.results
        .map((r) => `${r.plataforma}: ${r.fecha_ciclo_anterior} → ${r.fecha_proximo_pago}`)
        .join(' | ');

      onSuccess(res.fecha_proximo_pago, summary || res.message);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error registrando el pago');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 relative max-h-[92vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          disabled={loading}
          aria-label="Cerrar modal de pago"
          className="absolute top-4 right-4 text-slate-400 hover:text-white p-1 rounded-lg bg-slate-800/50 disabled:opacity-50"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-xl bg-emerald-950/80 border border-emerald-800/50 flex items-center justify-center text-emerald-400">
            <DollarSign className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">Registrar Pago</h3>
            <p className="text-xs text-slate-400">
              {service.cliente_nombre} •{' '}
              {effectiveServices.length > 1
                ? `${effectiveServices.length} plataformas en este cobro`
                : service.plataforma}
            </p>
          </div>
        </div>

        {/* Detalle individual por servicio: fechas actuales, próximo vencimiento y selector de ciclos */}
        <div className="mb-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-300">
              {effectiveServices.length > 1
                ? `Plataformas a renovar (${selectedServiceIds.length} de ${effectiveServices.length}):`
                : 'Detalle del ciclo (Día Ancla Fijo):'}
            </span>
          </div>

          <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
            {previews.map(({ srv, cycles, currentCycleDate, nextDate, stillOverdue, lineTotal }) => {
              const checked = selectedServiceIds.includes(srv.id);
              return (
                <div
                  key={srv.id}
                  className={`p-2.5 rounded-xl border text-xs transition-all ${
                    checked
                      ? stillOverdue
                        ? 'bg-amber-950/30 border-amber-700/70 text-white'
                        : 'bg-emerald-950/35 border-emerald-800/70 text-white'
                      : 'bg-slate-950/40 border-slate-800 text-slate-400 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                      {effectiveServices.length > 1 && (
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleService(srv.id)}
                          className="rounded border-slate-700 text-emerald-600 focus:ring-0"
                        />
                      )}
                      <span className="font-semibold truncate">{srv.plataforma}</span>
                      {srv.perfil && (
                        <span className="text-[10px] text-slate-300 bg-slate-800 px-1.5 py-0.5 rounded truncate">
                          Perfil: {srv.perfil}
                        </span>
                      )}
                    </label>

                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        aria-label={`Meses a pagar para ${srv.plataforma}`}
                        value={cycles}
                        disabled={!checked || loading}
                        onChange={(e) => handleCyclesChange(srv.id, Number(e.target.value))}
                        className="px-1.5 py-0.5 bg-slate-950 border border-slate-700 rounded-lg text-[11px] text-slate-200 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                      >
                        {[1, 2, 3, 4, 5, 6].map((n) => (
                          <option key={n} value={n}>
                            {n} {n === 1 ? 'mes' : 'meses'}
                          </option>
                        ))}
                      </select>
                      <span className="font-bold text-emerald-400 min-w-[68px] text-right">
                        {formatCOP(lineTotal)}
                      </span>
                    </div>
                  </div>

                  <div className="mt-1.5 pt-1.5 border-t border-slate-800/70 flex items-center justify-between text-[11px]">
                    <span className="text-slate-400 flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-indigo-400" />
                      {currentCycleDate}
                    </span>
                    <span className={`font-semibold flex items-center gap-1 ${stillOverdue ? 'text-amber-400' : 'text-emerald-400'}`}>
                      {stillOverdue ? (
                        <AlertTriangle className="w-3 h-3" />
                      ) : (
                        <CheckCircle2 className="w-3 h-3" />
                      )}
                      → {nextDate}
                      {stillOverdue && ' (aún vencido)'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <p className="text-[10px] text-slate-500 italic">
            * El retraso en el pago no altera el día ancla mensual. Todas las plataformas seleccionadas se guardan en una sola transacción atómica.
          </p>
        </div>

        {/* Alerta proactiva cuando algún servicio tiene >1 mes de atraso y seguiría vencido */}
        {overdueAfterPayList.length > 0 && (
          <div className="mb-4 p-3 bg-amber-950/50 border border-amber-700/70 rounded-xl space-y-2">
            <div className="flex items-start gap-2 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  {overdueAfterPayList.length === 1
                    ? `${overdueAfterPayList[0].srv.plataforma} tiene más de 1 mes de atraso`
                    : `${overdueAfterPayList.length} servicios tienen más de 1 mes de atraso`}
                </p>
                <p className="text-[11px] text-amber-300/90 mt-0.5">
                  Con los meses seleccionados seguirá apareciendo como vencido hoy ({todayIso}). Si el cliente pagó todo al día, ajusta los meses antes de confirmar.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCatchUpAll}
              className="w-full py-1.5 px-3 bg-amber-600/30 hover:bg-amber-600/50 border border-amber-500/50 text-amber-100 rounded-lg text-xs font-semibold transition-colors"
            >
              Ajustar meses para poner al día automáticamente
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              {isSingleSelected ? 'Valor Recibido ($ COP)' : 'Total a Registrar ($ COP — calculado por servicio)'}
            </label>
            <div className="relative">
              <span className="absolute left-3 top-2.5 text-slate-400 text-sm">$</span>
              {isSingleSelected ? (
                <input
                  type="number"
                  min={0}
                  value={customSingleValor}
                  onChange={(e) => {
                    resetIdempotency();
                    setCustomSingleValor(e.target.value);
                  }}
                  required
                  className="w-full pl-8 pr-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white font-semibold text-sm focus:outline-none focus:border-emerald-500"
                />
              ) : (
                <input
                  type="text"
                  value={calculatedTotal.toLocaleString('es-CO')}
                  readOnly
                  className="w-full pl-8 pr-3 py-2 bg-slate-950/60 border border-slate-800 rounded-xl text-emerald-400 font-semibold text-sm cursor-not-allowed"
                />
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Método de Pago</label>
            <select
              value={metodo}
              onChange={(e) => setMetodo(e.target.value)}
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white text-xs focus:outline-none focus:border-emerald-500"
            >
              <option value="Transferencia (Bancolombia / Nequi)">Transferencia (Bancolombia / Nequi)</option>
              <option value="Daviplata">Daviplata</option>
              <option value="Efectivo">Efectivo</option>
              <option value="Nu">Nu</option>
              <option value="Otro">Otro</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Referencia / Comprobante (Opcional)</label>
            <input
              type="text"
              value={comprobante}
              onChange={(e) => setComprobante(e.target.value)}
              placeholder="Ej: Nequi #84729 o Nota"
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white text-xs placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>

          {error && (
            <div className="p-2.5 bg-rose-950/60 border border-rose-800/80 rounded-xl text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="flex-1 py-2.5 px-4 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={loading || targetServices.length === 0}
              className="flex-1 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold transition-colors shadow-lg shadow-emerald-900/30 disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white/80 border-t-transparent rounded-full animate-spin" />
                  Guardando...
                </>
              ) : (
                `Confirmar Pago (${targetServices.length})`
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
