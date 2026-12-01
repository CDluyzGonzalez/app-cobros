import React, { useMemo } from 'react';
import {
  CreditCard,
  Wallet,
  Clock,
  CheckCircle2,
  PhoneCall,
  ArrowUpRight,
  ShieldAlert,
  DollarSign,
} from 'lucide-react';
import { DashboardData, Service } from '../types';
import { CollectionGroupCard } from '../components/common/CollectionGroupCard';
import { groupServicesByContact } from '../utils/collections';
import { formatCOP } from '../utils/formatters';
import { NavTab } from '../components/mobile/BottomNav';

interface DashboardPageProps {
  data: DashboardData | null;
  services?: Service[];
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
  onNavigate: (tab: NavTab) => void;
  onOpenPaymentModal: (service: Service, servicesGroup?: Service[]) => void;
  onCancelService: (service: Service, servicesGroup?: Service[]) => void;
  onWait24hService?: (service: Service, servicesGroup?: Service[]) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  data,
  services,
  loading,
  error,
  onRetry,
  onNavigate,
  onOpenPaymentModal,
  onCancelService,
  onWait24hService,
}) => {
  const listaPendientes = useMemo(() => {
    if (!data) return [];
    return data.pendientesHoyYAtrasados || [...(data.cobros.vencidos || []), ...(data.cobros.hoy || [])];
  }, [data]);

  const groupedPendientes = useMemo(() => groupServicesByContact(listaPendientes), [listaPendientes]);

  if (error && !data) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <div className="max-w-sm w-full p-6 bg-slate-900 border border-rose-800/70 rounded-2xl text-center space-y-3">
          <ShieldAlert className="w-8 h-8 text-rose-400 mx-auto" />
          <h3 className="text-sm font-bold text-white">No se pudieron cargar los datos</h3>
          <p className="text-xs text-slate-400">{error}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold transition-colors"
            >
              Reintentar
            </button>
          )}
        </div>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-3 border-emerald-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-slate-400">Cargando métricas desde Google Cloud Firestore...</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return null;
  }

  const { metrics } = data;
  const totalIngresos = metrics.totalIngresosEsperados ?? metrics.totalIncome ?? 0;
  const totalCostos = metrics.totalCostosPlataformas ?? metrics.totalCosts ?? 0;
  const ganancia = metrics.gananciaEstimada ?? metrics.profit ?? (totalIngresos - totalCostos);
  const pendientesCount = metrics.pendientesHoyCount ?? listaPendientes.length;

  return (
    <div className="space-y-6 pb-24 md:pb-8">
      {/* Alerta de Cancelaciones Pendientes (36 Horas) */}
      {(metrics.pendingCancelCount || 0) > 0 && (
        <div className="p-4 bg-rose-950/80 border border-rose-800/80 rounded-2xl flex items-center justify-between shadow-lg shadow-rose-950/40">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-900/80 flex items-center justify-center text-rose-300 shrink-0">
              <ShieldAlert className="w-6 h-6 animate-bounce" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">
                ⚠️ {metrics.pendingCancelCount} Servicio(s) Listo(s) para Cancelación (36h+)
              </h3>
              <p className="text-xs text-rose-300/80">Vencieron y no confirmaron pago.</p>
            </div>
          </div>
          <button
            onClick={() => onNavigate('collections')}
            className="px-3 py-2 bg-rose-600 hover:bg-rose-500 text-white font-semibold rounded-xl text-xs transition-colors shrink-0 cursor-pointer"
          >
            Revisar
          </button>
        </div>
      )}

      {/* Tarjetas Financieras Principales */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <div className="p-4 bg-slate-900/80 border border-slate-800/80 rounded-3xl flex items-center gap-3.5 shadow-sm">
          <div className="w-10 h-10 rounded-2xl bg-emerald-950/80 border border-emerald-800/40 flex items-center justify-center text-emerald-400 shrink-0">
            <DollarSign className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-medium text-slate-400">Ingresos Esperados</p>
            <h4 className="text-base font-bold text-white tracking-tight">{formatCOP(totalIngresos)}</h4>
          </div>
        </div>

        <div className="p-4 bg-slate-900/80 border border-slate-800/80 rounded-3xl flex items-center gap-3.5 shadow-sm">
          <div className="w-10 h-10 rounded-2xl bg-rose-950/80 border border-rose-800/40 flex items-center justify-center text-rose-400 shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-medium text-slate-400">Costo Cuentas</p>
            <h4 className="text-base font-bold text-white tracking-tight">{formatCOP(totalCostos)}</h4>
          </div>
        </div>

        <div className="p-4 bg-slate-900/80 border border-slate-800/80 rounded-3xl flex items-center gap-3.5 shadow-sm">
          <div className="w-10 h-10 rounded-2xl bg-indigo-950/80 border border-indigo-800/40 flex items-center justify-center text-indigo-400 shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-medium text-slate-400">Ganancia Estimada</p>
            <h4 className="text-base font-bold text-emerald-400 tracking-tight">{formatCOP(ganancia)}</h4>
          </div>
        </div>

        <div className="p-4 bg-slate-900/80 border border-slate-800/80 rounded-3xl flex flex-col justify-between shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-medium text-slate-400">Cobros Hoy y Atrasados</p>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <h4 className="text-lg font-bold text-amber-400">{pendientesCount}</h4>
            <span className="text-[10px] text-slate-500">servicios</span>
          </div>
          <button
            onClick={() => onNavigate('collections')}
            className="text-[11px] text-emerald-400 hover:text-emerald-300 flex items-center gap-1 mt-1 font-medium cursor-pointer"
          >
            Ir a Gestión de Cobros <ArrowUpRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Acceso Rápido a Teléfonos */}
      <div className="p-4 bg-slate-900/60 border border-slate-800/80 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-950/80 text-indigo-400 flex items-center justify-center shrink-0">
            <PhoneCall className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-xs font-semibold text-white">¿Clientes sin número de WhatsApp?</h4>
            <p className="text-[11px] text-slate-400">Asigna teléfonos para habilitar el cobro en 1 toque.</p>
          </div>
        </div>
        <button
          onClick={() => onNavigate('phones')}
          className="w-full sm:w-auto px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-medium rounded-xl text-xs transition-all shrink-0 cursor-pointer"
        >
          Cargar Teléfonos
        </button>
      </div>

      {/* SECCIÓN DESTACADA: COBROS PENDIENTES (HOY + ATRASADOS) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-emerald-400" /> Cobros Pendientes (Hoy y Atrasados)
          </h3>
          <button
            onClick={() => onNavigate('collections')}
            className="text-xs text-emerald-400 hover:text-emerald-300 font-medium cursor-pointer"
          >
            Ver todos ({pendientesCount})
          </button>
        </div>

        {groupedPendientes.length === 0 ? (
          <div className="p-8 bg-slate-900/40 border border-slate-800/60 rounded-3xl text-center">
            <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2 opacity-80" />
            <p className="text-xs text-slate-300 font-medium">¡Al día! No hay cobros atrasados ni para hoy.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {groupedPendientes.slice(0, 8).map((group) => (
              <CollectionGroupCard
                key={group.key}
                group={group}
                allServices={services || listaPendientes}
                onWait24h={() => onWait24hService && onWait24hService(group.services[0], group.services)}
                onOpenPayment={() => onOpenPaymentModal(group.services[0], group.services)}
                onNoRenew={() => onCancelService(group.services[0], group.services)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
