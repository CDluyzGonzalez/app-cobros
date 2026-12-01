import React from 'react';
import { Clock, DollarSign, ShieldAlert, UserX } from 'lucide-react';
import { Service } from '../../types';
import { StatusBadge } from './StatusBadge';
import { WhatsAppButton } from './WhatsAppButton';
import { formatCOP } from '../../utils/formatters';
import type { ClientCollectionGroup } from '../../utils/collections';

interface CollectionGroupCardProps {
  group: ClientCollectionGroup;
  allServices?: Service[];
  otherPendingCount?: number;
  isLoading?: boolean;
  showMissingPhoneWarning?: boolean;
  showStatusBanners?: boolean;
  onWait24h: () => void;
  onOpenPayment: () => void;
  onNoRenew: () => void;
}

export const CollectionGroupCard: React.FC<CollectionGroupCardProps> = ({
  group,
  allServices,
  otherPendingCount = 0,
  isLoading = false,
  showMissingPhoneWarning = false,
  showStatusBanners = false,
  onWait24h,
  onOpenPayment,
  onNoRenew,
}) => {
  const hasMultiple = group.services.length > 1;
  const diff = group.minDiff;

  const borderClass =
    showStatusBanners && group.isCancelAlert
      ? 'border-red-700/80 bg-red-950/20 shadow-red-950/20'
      : showStatusBanners && group.isPendingPayment
      ? 'border-cyan-800/80 bg-cyan-950/20'
      : 'border-slate-800 hover:border-slate-700';

  return (
    <div
      className={`p-4 bg-slate-900 border rounded-3xl flex flex-col justify-between gap-3.5 transition-all shadow-md ${borderClass}`}
    >
      {/* Encabezado de la Tarjeta */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h4 className="text-sm font-bold text-white truncate">{group.cliente_nombre}</h4>
            {hasMultiple && (
              <span className="text-[10px] font-bold text-emerald-400 bg-emerald-950/80 border border-emerald-800/60 px-2 py-0.5 rounded-full">
                {group.services.length} plataformas
              </span>
            )}
            {otherPendingCount > 0 && (
              <span
                className="text-[10px] font-semibold text-amber-300 bg-amber-950/70 border border-amber-700/60 px-2 py-0.5 rounded-full"
                title="Este cliente tiene otros cobros pendientes en otra pestaña"
              >
                +{otherPendingCount} otro pendiente
              </span>
            )}
          </div>

          {!hasMultiple && (
            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
              <span className="text-xs font-semibold text-emerald-400">{group.services[0].plataforma}</span>
              {group.services[0].perfil && (
                <span className="text-[10px] text-slate-400 bg-slate-800 px-1.5 py-0.5 rounded-md">
                  Perfil: {group.services[0].perfil}
                </span>
              )}
            </div>
          )}

          <div className="mt-2 space-y-0.5 text-xs text-slate-400">
            <p>
              Vence:{' '}
              <span className="font-semibold text-slate-200">
                {group.earliestDate ? group.earliestDate.split('T')[0] : 'N/A'}
              </span>
            </p>
            {diff < 0 && (
              <p className="text-[11px] text-rose-400 font-semibold">
                ⚠️ Vencido hace {Math.abs(diff)} día{Math.abs(diff) > 1 ? 's' : ''}
              </p>
            )}
            {diff === 0 && (
              <p className="text-[11px] text-amber-400 font-semibold">🔔 Vence hoy</p>
            )}
            {diff > 0 && diff <= 5 && (
              <p className="text-[11px] text-cyan-400 font-medium">
                ⏳ Vence en {diff} día{diff > 1 ? 's' : ''}
              </p>
            )}
            {group.cliente_telefono ? (
              <p className="text-[11px] text-slate-400">📱 {group.cliente_telefono}</p>
            ) : showMissingPhoneWarning ? (
              <p className="text-[11px] text-amber-400 font-medium">⚠️ Sin teléfono asignado</p>
            ) : null}
          </div>
        </div>

        <div className="text-right shrink-0">
          <p className="text-sm font-bold text-white">{formatCOP(group.totalValor)}</p>
          <div className="mt-1">
            <StatusBadge status={group.primaryStatus} size="sm" />
          </div>
        </div>
      </div>

      {/* Desglose de plataformas con fecha individual cuando son 2 o más */}
      {hasMultiple && (
        <div className="space-y-1.5 pt-2 border-t border-slate-800/80">
          {group.services.map((srv) => {
            const srvDue = srv.fecha_proximo_pago ? srv.fecha_proximo_pago.split('T')[0] : 'N/A';
            return (
              <div
                key={srv.id}
                className="flex items-center justify-between gap-2 text-xs py-1 px-2.5 bg-slate-950/60 rounded-xl border border-slate-800/60"
              >
                <div className="flex items-center gap-1.5 min-w-0 truncate">
                  <span className="font-semibold text-emerald-400 shrink-0">{srv.plataforma}</span>
                  {srv.perfil && (
                    <span className="text-[10px] text-slate-400 bg-slate-800 px-1.5 py-0.5 rounded-md truncate">
                      Perfil: {srv.perfil}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] text-slate-400">{srvDue}</span>
                  <span className="font-bold text-white text-xs">{formatCOP(srv.valor)}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Avisos especiales */}
      {showStatusBanners && group.isCancelAlert && (
        <div className="p-2.5 bg-red-950/80 border border-red-700/80 rounded-2xl text-xs text-red-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-red-400 shrink-0" />
          <span>36h cumplidas sin pago. Listo para suspensión.</span>
        </div>
      )}

      {showStatusBanners && group.isPendingPayment && (
        <div className="p-2 bg-cyan-950/60 border border-cyan-800/50 rounded-2xl text-xs text-cyan-300 flex items-center gap-2">
          <Clock className="w-4 h-4 text-cyan-400 shrink-0" />
          <span>Cliente confirmó intención de pago.</span>
        </div>
      )}

      {/* 4 Acciones */}
      <div className="pt-2 border-t border-slate-800/80 grid grid-cols-2 sm:grid-cols-4 gap-2">
        <WhatsAppButton
          nombre={group.cliente_nombre}
          plataforma={group.services.map((s) => s.plataforma).join(', ')}
          fecha={group.earliestDate}
          valor={group.totalValor}
          telefono={group.cliente_telefono}
          clienteId={group.cliente_id}
          allServices={allServices}
          clientServices={group.services}
          type={diff < 0 ? 'reminder' : 'collection'}
          className="w-full py-2.5"
        />

        <button
          type="button"
          onClick={onWait24h}
          disabled={isLoading}
          style={{ backgroundColor: '#b996d2' }}
          className="w-full py-2.5 px-2 text-slate-950 hover:brightness-105 active:brightness-95 font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-1 shadow-md cursor-pointer disabled:opacity-50"
          title="Cliente confirmó intención de pago, poner en espera 24h"
        >
          <Clock className="w-3.5 h-3.5" /> Recordar 24h
        </button>

        <button
          type="button"
          onClick={onOpenPayment}
          disabled={isLoading}
          style={{ backgroundColor: '#6bb6e8' }}
          className="w-full py-2.5 px-2 text-slate-950 hover:brightness-105 active:brightness-95 font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-1 shadow-md cursor-pointer disabled:opacity-50"
        >
          <DollarSign className="w-3.5 h-3.5" /> Registrar Pago
        </button>

        <button
          type="button"
          onClick={onNoRenew}
          disabled={isLoading}
          style={{ backgroundColor: '#6a0101' }}
          className="w-full py-2.5 px-2 text-white hover:brightness-125 font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-1 shadow-md cursor-pointer disabled:opacity-50"
        >
          <UserX className="w-3.5 h-3.5" /> No renueva
        </button>
      </div>
    </div>
  );
};
