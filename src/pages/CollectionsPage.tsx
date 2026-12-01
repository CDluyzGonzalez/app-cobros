import React, { useState, useMemo } from 'react';
import { Search } from 'lucide-react';
import { Service } from '../types';
import { CollectionGroupCard } from '../components/common/CollectionGroupCard';
import { ClientCollectionGroup, groupServicesByContact } from '../utils/collections';
import { getContactGroupKey } from '../utils/whatsapp';
import { formatCOP, getDaysDiff } from '../utils/formatters';
import { api } from '../services/api';
import { useAuth } from '../context/useAuth';

export type { ClientCollectionGroup };

interface CollectionsPageProps {
  services: Service[];
  onRefresh: () => void;
  onOpenPaymentModal: (service: Service, servicesGroup?: Service[]) => void;
}

type TabType = 'TODOS' | 'HOY' | 'POR_VENCER' | 'VENCIDOS' | 'EN_ESPERA' | 'CANCELACION';

export const CollectionsPage: React.FC<CollectionsPageProps> = ({
  services,
  onRefresh,
  onOpenPaymentModal,
}) => {
  const { user } = useAuth();
  const [currentTab, setCurrentTab] = useState<TabType>('TODOS');
  const [searchTerm, setSearchTerm] = useState('');
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const handleNoRenew = async (service: Service) => {
    const motivo = prompt(`¿Motivo por el cual ${service.cliente_nombre} no renueva? (Opcional):`);
    if (motivo === null) return; // Canceló el prompt

    setActionLoading(service.id);
    try {
      await api.noRenewService(service.id, motivo, user?.nombre);
      onRefresh();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setActionLoading(null);
    }
  };

  const handleNoRenewGroup = async (servicesList: Service[]) => {
    if (servicesList.length === 1) {
      return handleNoRenew(servicesList[0]);
    }

    const clientName = servicesList[0]?.cliente_nombre || 'Cliente';
    const optionsText = servicesList
      .map((s, idx) => `${idx + 1}. ${s.plataforma} (${formatCOP(s.valor)})`)
      .join('\n');

    const answer = prompt(
      `¿Qué servicio no renueva ${clientName}?\n\n0. Cancelar TODOS (${servicesList.length} servicios)\n${optionsText}\n\nEscribe el número correspondiente (o presiona Cancelar):`
    );
    if (answer === null) return;

    const choice = answer.trim();
    let toCancel: Service[] = [];
    if (choice === '0') {
      toCancel = servicesList;
    } else {
      const idx = parseInt(choice, 10) - 1;
      if (idx >= 0 && idx < servicesList.length) {
        toCancel = [servicesList[idx]];
      } else {
        alert('Opción no válida');
        return;
      }
    }

    const motivo = prompt(`Motivo por el cual no renueva (Opcional):`);
    if (motivo === null) return;

    const actionKey = servicesList.map((s) => s.id).join('_');
    setActionLoading(actionKey);
    try {
      for (const s of toCancel) {
        await api.noRenewService(s.id, motivo, user?.nombre);
      }
      onRefresh();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setActionLoading(null);
    }
  };

  const handleWait24hGroup = async (servicesList: Service[]) => {
    const actionKey = servicesList.map((s) => s.id).join('_');
    setActionLoading(actionKey);
    try {
      if (user?.email === 'demo@appcobros.com') {
        alert('Modo demo: cambio a En Espera (24h) simulado.');
        onRefresh();
        return;
      }
      for (const s of servicesList) {
        await api.wait24hService(s.id, user?.nombre);
      }
      onRefresh();
    } catch (err) {
      alert('Error al poner en espera: ' + (err instanceof Error ? err.message : 'Error desconocido'));
    } finally {
      setActionLoading(null);
    }
  };

  // Filtrado por Tabs y Búsqueda
  const filteredServices = useMemo(() => {
    return services.filter((s) => {
      // Ignorar cancelados en la gestión de cobros activos
      if (s.estado === 'CANCELADO') return false;

      // Buscador por nombre o plataforma
      const matchesSearch =
        s.cliente_nombre.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.plataforma.toLowerCase().includes(searchTerm.toLowerCase());
      if (!matchesSearch) return false;

      const diff = getDaysDiff(s.fecha_proximo_pago);

      switch (currentTab) {
        case 'HOY':
          // Solo los que vencen hoy exactamente
          return diff === 0;

        case 'POR_VENCER':
          // Vencen en los próximos 5 días (del día 1 al día 5)
          return diff >= 1 && diff <= 5;

        case 'VENCIDOS':
          // Vencidos en días anteriores a hoy que no han pagado
          return diff < 0;

        case 'EN_ESPERA':
          return s.estado === 'EN_ESPERA' || s.estado === 'PAGO_PENDIENTE' || s.estado === 'RECORDATORIO_ENVIADO';

        case 'CANCELACION':
          return s.estado === 'CANCELACION_PENDIENTE';

        case 'TODOS':
        default:
          return true;
      }
    }).sort((a, b) => (a.fecha_proximo_pago || '').localeCompare(b.fecha_proximo_pago || ''));
  }, [services, currentTab, searchTerm]);

  // Total de servicios pendientes (hoy o vencidos) por cliente para alertar si hay otros fuera de la pestaña actual
  const totalPendingByContact = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of services) {
      if (s.estado === 'CANCELADO') continue;
      if (getDaysDiff(s.fecha_proximo_pago) <= 0) {
        const key = getContactGroupKey(s.cliente_id, s.cliente_telefono, s.cliente_nombre);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    return counts;
  }, [services]);

  // Agrupación de cobros por Cliente
  const groupedCollections = useMemo(
    () => groupServicesByContact(filteredServices),
    [filteredServices]
  );

  return (
    <div className="space-y-5 pb-24 md:pb-8">
      {/* Cabecera */}
      <div>
        <h2 className="text-xl font-bold text-white tracking-tight">Gestión de Cobros</h2>
        <p className="text-xs text-slate-400">Cobros automáticos, ciclo mensual fijo y renovaciones</p>
      </div>

      {/* Buscador y Tabs */}
      <div className="space-y-3">
        {/* Barra de búsqueda */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
          <input
            type="text"
            placeholder="Buscar por cliente o plataforma..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-3 bg-slate-900 border border-slate-800 rounded-2xl text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        {/* 6 Tabs de Filtrado Inteligente */}
        <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-none">
          {[
            { id: 'TODOS', label: 'Todos' },
            { id: 'HOY', label: 'Hoy' },
            { id: 'POR_VENCER', label: 'Por vencer' },
            { id: 'VENCIDOS', label: 'Vencidos' },
            { id: 'EN_ESPERA', label: '⏳ En Espera (24h)' },
            { id: 'CANCELACION', label: '⚠️ Cancelación (36h)' },
          ].map((tab) => {
            const active = currentTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setCurrentTab(tab.id as TabType)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                  active
                    ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-950 scale-[1.02]'
                    : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Contador de resultados */}
      <div className="flex items-center justify-between text-xs text-slate-400 px-1">
        <span>
          Mostrando {groupedCollections.length} cliente{groupedCollections.length !== 1 ? 's' : ''} ({filteredServices.length} servicio{filteredServices.length !== 1 ? 's' : ''})
        </span>
      </div>

      {/* Lista de Tarjetas de Cobro Agrupadas por Cliente */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {groupedCollections.length === 0 ? (
          <div className="col-span-full py-12 text-center text-slate-500 bg-slate-900/50 border border-slate-800/80 rounded-3xl">
            <p className="text-sm font-medium">No hay cobros en esta pestaña.</p>
          </div>
        ) : (
          groupedCollections.map((group) => {
            const actionKey = group.services.map((s) => s.id).join('_');
            const isLoading = group.services.some((s) => actionLoading === s.id) || actionLoading === actionKey;
            const totalPendingForClient = totalPendingByContact.get(group.key) || 0;
            const pendingInGroup = group.services.filter((s) => getDaysDiff(s.fecha_proximo_pago) <= 0).length;
            const otherPendingCount = Math.max(0, totalPendingForClient - pendingInGroup);

            return (
              <CollectionGroupCard
                key={group.key}
                group={group}
                allServices={services}
                otherPendingCount={otherPendingCount}
                isLoading={isLoading}
                showMissingPhoneWarning
                showStatusBanners
                onWait24h={() => handleWait24hGroup(group.services)}
                onOpenPayment={() => onOpenPaymentModal(group.services[0], group.services)}
                onNoRenew={() => handleNoRenewGroup(group.services)}
              />
            );
          })
        )}
      </div>
    </div>
  );
};