import { useState, useEffect, useCallback } from 'react';
import { AuthProvider } from './context/AuthContext';
import { useAuth } from './context/useAuth';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { CollectionsPage } from './pages/CollectionsPage';
import { ClientsPage } from './pages/ClientsPage';
import { PhoneSetupPage } from './pages/PhoneSetupPage';
import { AccountsPage } from './pages/AccountsPage';
import { BillingPage } from './pages/BillingPage';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { BottomNav } from './components/mobile/BottomNav';
import { Sidebar } from './components/desktop/Sidebar';
import { PaymentModal } from './components/common/PaymentModal';
import { Client, Service, Account, PlatformPayment, DashboardData, HistoryItem, AppData } from './types';
import { api } from './services/api';
import { RefreshCw, LogOut, Download } from 'lucide-react';
import { InstallPwaBanner } from './components/common/InstallPwaBanner';
import { InstallModal } from './components/common/InstallModal';
import { syncPushSubscriptionSilently } from './services/pushSync';
import { useTabNavigation } from './hooks/useTabNavigation';
import { getDemoAppData } from './mocks/demoData';

async function fetchAppData(userEmail?: string): Promise<AppData> {
  if (userEmail === 'demo@appcobros.com') {
    return getDemoAppData();
  }
  return api.getAppData();
}

function MainApp() {
  const { isAuthenticated, user, logout } = useAuth();
  const [currentTab, setCurrentTab] = useTabNavigation('dashboard');
  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [platformPayments, setPlatformPayments] = useState<PlatformPayment[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);

  // Modal de pago (declarado antes de cualquier return condicional)
  const [selectedServiceForPayment, setSelectedServiceForPayment] = useState<Service | null>(null);
  const [selectedServicesGroupForPayment, setSelectedServicesGroupForPayment] = useState<Service[] | undefined>(undefined);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 5000);
  }, []);

  const applyAppData = useCallback((data: AppData) => {
    setDashboardData(data.dashboard);
    setClients(data.clients);
    setServices(data.services);
    setAccounts(data.accounts);
    setPlatformPayments(data.platformPayments);
    setHistory(data.history);
    setLoadError(null);
  }, []);

  const userEmail = user?.email;
  const userId = user?.id;

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchAppData(userEmail);
      applyAppData(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error cargando datos de la aplicación.';
      console.error('Error cargando datos:', err);
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, [userEmail, applyAppData]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;

    fetchAppData(userEmail)
      .then((data) => {
        if (!active) return;
        applyAppData(data);
      })
      .catch((err) => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'Error cargando datos de la aplicación.';
        console.error('Error cargando datos:', err);
        setLoadError(msg);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    if (userId && userEmail !== 'demo@appcobros.com') {
      syncPushSubscriptionSilently(userId);
    }

    return () => {
      active = false;
    };
  }, [isAuthenticated, userId, userEmail, applyAppData]);

  const handleTriggerInstall = useCallback(async () => {
    const promptEvent = (window as unknown as { deferredPrompt?: any }).deferredPrompt;
    if (promptEvent) {
      promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        (window as unknown as { deferredPrompt?: any }).deferredPrompt = null;
      }
    } else {
      setIsInstallModalOpen(true);
    }
  }, []);

  useEffect(() => {
    window.addEventListener('open-install-modal', handleTriggerInstall);
    return () => window.removeEventListener('open-install-modal', handleTriggerInstall);
  }, [handleTriggerInstall]);

  if (!isAuthenticated) {
    return <LoginPage />;
  }

  const handleOpenPaymentModal = (service: Service, servicesGroup?: Service[]) => {
    setSelectedServiceForPayment(service);
    setSelectedServicesGroupForPayment(servicesGroup);
    setIsPaymentModalOpen(true);
  };

  const handlePaymentSuccess = (_nextDate: string, summaryMessage?: string) => {
    if (summaryMessage) {
      showToast(`✅ Pago guardado — ${summaryMessage}`);
    }
    loadData();
  };

  const handleCancelService = async (service: Service, servicesGroup?: Service[]) => {
    if (actionBusy) return;
    const list = servicesGroup && servicesGroup.length > 0 ? servicesGroup : [service];
    const names = list.map((s) => s.plataforma).join(', ');
    if (!confirm(`¿Marcar como no renovado el servicio (${names}) de ${service.cliente_nombre}?`)) return;
    setActionBusy(true);
    try {
      if (user?.email === 'demo@appcobros.com') {
        showToast('Modo demo: cancelación simulada.');
        loadData();
        return;
      }
      for (const s of list) {
        await api.noRenewService(s.id, 'Cliente no renueva el servicio.', user?.nombre);
      }
      showToast(`Servicio(s) marcados como No Renueva.`);
      loadData();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Error al cancelar servicio.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleWait24hService = async (service: Service, servicesGroup?: Service[]) => {
    if (actionBusy) return;
    const list = servicesGroup && servicesGroup.length > 0 ? servicesGroup : [service];
    setActionBusy(true);
    try {
      if (user?.email === 'demo@appcobros.com') {
        showToast('Modo demo: puesto en espera (24h).');
        loadData();
        return;
      }
      for (const s of list) {
        await api.wait24hService(s.id, user?.nombre);
      }
      showToast(`Servicio(s) puestos en espera (Recordar 24h).`);
      loadData();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Error al poner el servicio en espera.');
    } finally {
      setActionBusy(false);
    }
  };

  const pendingCollectionsBadge =
    dashboardData?.metrics.pendientesHoyCount ??
    dashboardData?.pendientesHoyYAtrasados?.length ??
    (dashboardData?.cobros.hoy.length || 0) + (dashboardData?.cobros.vencidos.length || 0);

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col md:flex-row text-slate-100">
      {/* Toast de confirmación no bloqueante */}
      {toastMessage && (
        <div className="fixed bottom-20 md:bottom-6 right-4 z-50 max-w-md px-4 py-3 bg-emerald-950/95 border border-emerald-700/80 text-emerald-100 rounded-2xl shadow-2xl text-xs font-medium animate-fade-in">
          {toastMessage}
        </div>
      )}

      {/* Desktop Sidebar */}
      <Sidebar
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        badgeCounts={{
          collections: pendingCollectionsBadge,
          pendingCancels: dashboardData?.metrics.pendingCancelCount || 0,
        }}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile Header */}
        <header className="md:hidden sticky top-0 z-30 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <img
              src="/logo.png"
              alt="Platnex"
              className="w-7 h-7 rounded-lg object-contain bg-slate-800/80 p-0.5"
            />
            <div>
              <h1 className="text-xs font-bold text-white tracking-wide">PLATNEX</h1>
              <p className="text-[10px] text-slate-400 font-medium">{user?.nombre}</p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={loadData}
              disabled={loading}
              className="p-2 text-slate-400 hover:text-emerald-400 rounded-lg bg-slate-800/50"
              title="Recargar datos"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-emerald-400' : ''}`} />
            </button>
            <button
              onClick={() => setCurrentTab('settings')}
              className="p-2 text-slate-400 hover:text-white rounded-lg bg-slate-800/50"
              title="Configuración"
            >
              ⚙️
            </button>
            <button
              onClick={handleTriggerInstall}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-400 rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95 cursor-pointer"
              title="Descargar e Instalar App"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Descargar App</span>
              <span className="sm:hidden">Instalar</span>
            </button>

            <button
              onClick={logout}
              className="p-2 text-rose-400 hover:text-rose-300 rounded-lg bg-slate-800/50"
              title="Salir"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Content Container */}
        <main className="flex-1 p-4 md:p-8 max-w-7xl w-full mx-auto overflow-y-auto">
          {currentTab === 'dashboard' && (
            <DashboardPage
              data={dashboardData}
              services={services}
              loading={loading}
              error={loadError}
              onRetry={loadData}
              onNavigate={setCurrentTab}
              onOpenPaymentModal={handleOpenPaymentModal}
              onCancelService={handleCancelService}
              onWait24hService={handleWait24hService}
            />
          )}

          {currentTab === 'collections' && (
            <CollectionsPage
              services={services}
              onRefresh={loadData}
              onOpenPaymentModal={handleOpenPaymentModal}
            />
          )}

          {currentTab === 'clients' && (
            <ClientsPage
              clients={clients}
              services={services}
              accounts={accounts}
              onRefresh={loadData}
            />
          )}

          {currentTab === 'phones' && (
            <PhoneSetupPage
              clients={clients}
              onRefresh={loadData}
            />
          )}

          {currentTab === 'accounts' && (
            <AccountsPage
              accounts={accounts}
              services={services}
              onRefresh={loadData}
            />
          )}

          {currentTab === 'billing' && (
            <BillingPage
              payments={platformPayments}
              accounts={accounts}
              onRefresh={loadData}
            />
          )}

          {currentTab === 'history' && (
            <HistoryPage history={history} />
          )}

          {currentTab === 'settings' && (
            <SettingsPage />
          )}
        </main>
      </div>

      {/* Mobile Dedicated Bottom Nav */}
      <BottomNav
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        badgeCounts={{
          collections: pendingCollectionsBadge,
          pendingCancels: dashboardData?.metrics.pendingCancelCount || 0,
        }}
      />

      {/* Modal de Pago Global (Día Ancla Fijo) */}
      {selectedServiceForPayment && (
        <PaymentModal
          key={`${selectedServiceForPayment.id}_${(selectedServicesGroupForPayment || []).map((s) => s.id).join('_')}`}
          service={selectedServiceForPayment}
          servicesGroup={selectedServicesGroupForPayment}
          isOpen={isPaymentModalOpen}
          onClose={() => {
            setIsPaymentModalOpen(false);
            setSelectedServiceForPayment(null);
            setSelectedServicesGroupForPayment(undefined);
          }}
          onSuccess={handlePaymentSuccess}
        />
      )}
      <InstallPwaBanner />
      <InstallModal
        isOpen={isInstallModalOpen}
        onClose={() => setIsInstallModalOpen(false)}
      />
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}

export default App;
