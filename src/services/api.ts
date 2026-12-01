// ── API REST ───────────────────────────────────────────────────────────────────────
import { Account, Client, DashboardData, HistoryItem, PlatformPayment, Service, User, AppData } from '../types';

const API_URL = import.meta.env.VITE_API_URL || 'https://app-cobros-api-535051602259.us-central1.run.app/api';
const SESSION_TOKEN_KEY = 'APP_COBROS_JWT_TOKEN';
const USER_KEY = 'APP_COBROS_USER';

export const setSessionToken = (token: string) => localStorage.setItem(SESSION_TOKEN_KEY, token);
export const getSessionToken = () => localStorage.getItem(SESSION_TOKEN_KEY) || '';
export const clearSession = () => {
  localStorage.removeItem(SESSION_TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
};

export const setStoredUser = (user: User) => localStorage.setItem(USER_KEY, JSON.stringify(user));
export const getStoredUser = (): User | null => {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    clearSession();
    return null;
  }
};

type ActorRef = string | { nombre?: string } | undefined;

function resolveActorName(actor: ActorRef): string | undefined {
  if (!actor) return undefined;
  return typeof actor === 'string' ? actor : actor.nombre;
}

async function request<T>(endpoint: string, options: RequestInit = {}, authenticated = true): Promise<T> {
  const token = getSessionToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (authenticated && token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && authenticated) {
    clearSession();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:unauthorized'));
    }
  }

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.message || `Error en servidor (HTTP ${res.status})`);
  }

  const data = await res.json();
  return data as T;
}

export const api = {
  // ── AUTENTICACIÓN ────────────────────────────────────────────────────────
  login: async (email: string, password: string): Promise<{ user: User; token: string }> => {
    const res = await request<{ success: boolean; user: User; token: string }>(
      '/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      },
      false
    );
    setSessionToken(res.token);
    setStoredUser(res.user);
    return res;
  },

  updatePreferences: (_userId: string, prefs: { hora_notificacion?: string; fcm_token?: string }) =>
    request<{ success: boolean; message: string }>('/auth/preferences', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    }),

  // ── DASHBOARD & COBROS ───────────────────────────────────────────────────
  getDashboard: () => request<DashboardData>('/dashboard'),

  getCollections: (tab: 'todos' | 'hoy' | 'por_vencer' | 'vencidos' | 'en_espera' | 'cancelacion' = 'todos') =>
    request<{ success: boolean; count: number; services: Service[] }>(`/collections?tab=${tab}`),

  registerBatchPayment: (payload: {
    items: Array<{ servicio_id: string; valor?: number; cycles?: number }>;
    metodo_pago?: string;
    comprobante_ref?: string;
    idempotency_key?: string;
  }) =>
    request<{
      success: boolean;
      idempotent_replay?: boolean;
      message: string;
      total_valor: number;
      fecha_proximo_pago: string;
      results: Array<{
        servicio_id: string;
        plataforma: string;
        fecha_ciclo_anterior: string;
        fecha_proximo_pago: string;
        cycles: number;
        estado_resultante: 'ACTIVO' | 'VENCIDO';
        still_overdue: boolean;
      }>;
    }>('/services/batch-pay', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getPayments: (params?: { cliente_id?: string; servicio_id?: string; limit?: number }) => {
    const query = new URLSearchParams();
    if (params?.cliente_id) query.set('cliente_id', params.cliente_id);
    if (params?.servicio_id) query.set('servicio_id', params.servicio_id);
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return request<{ success: boolean; count: number; payments: Record<string, unknown>[] }>(
      `/payments${qs ? `?${qs}` : ''}`
    );
  },

  registerPayment: (
    serviceIdOrPayment: string | { servicio_id: string; valor?: number; metodo_pago?: string; comprobante_ref?: string },
    paymentOrUser?: Record<string, unknown> | ActorRef,
    maybeUser?: ActorRef
  ) => {
    let serviceId = '';
    let payload: Record<string, unknown> = {};

    if (typeof serviceIdOrPayment === 'string') {
      serviceId = serviceIdOrPayment;
      payload = (typeof paymentOrUser === 'object' && paymentOrUser ? { ...paymentOrUser } : {}) as Record<string, unknown>;
      const actor = resolveActorName(maybeUser);
      if (actor) payload.usuario = actor;
    } else {
      serviceId = serviceIdOrPayment.servicio_id;
      payload = { ...serviceIdOrPayment };
      const actor = resolveActorName(paymentOrUser as ActorRef);
      if (actor) payload.usuario = actor;
    }

    return request<{ success: boolean; message: string; fecha_proximo_pago: string }>(`/services/${serviceId}/pay`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  noRenewService: (serviceId: string, motivo?: string, usuario?: string) =>
    request<{ success: boolean; message: string }>(`/services/${serviceId}/no-renew`, {
      method: 'POST',
      body: JSON.stringify({ motivo, usuario }),
    }),

  wait24hService: (serviceId: string, usuario?: string) =>
    request<{ success: boolean; message: string }>(`/services/${serviceId}/wait-24h`, {
      method: 'POST',
      body: JSON.stringify({ usuario }),
    }),

  // ── CUENTAS MATRICES ─────────────────────────────────────────────────────
  getAccounts: () => request<Account[]>('/accounts'),
  saveAccount: (account: Partial<Account>, _user?: ActorRef) => {
    const cleanId = (account.id || '').trim();
    if (cleanId) {
      return request<{ success: boolean }>(`/accounts/${cleanId}`, { method: 'PUT', body: JSON.stringify(account) });
    }
    return request<{ success: boolean; id: string }>('/accounts', { method: 'POST', body: JSON.stringify(account) });
  },
  deleteAccount: (id: string) => {
    const cleanId = (id || '').trim();
    if (!cleanId) {
      throw new Error('ID de cuenta inválido para eliminar.');
    }
    return request<{ success: boolean }>(`/accounts/${cleanId}`, { method: 'DELETE' });
  },
  cancelAccount: (id: string) => api.deleteAccount(id),

  // ── CLIENTES ─────────────────────────────────────────────────────────────
  getClients: () => request<Client[]>('/clients'),
  saveClient: (client: Partial<Client>, _user?: ActorRef) => {
    if (client.id) {
      return request<{ success: boolean }>(`/clients/${client.id}`, { method: 'PUT', body: JSON.stringify(client) });
    }
    return request<{ success: boolean; id: string }>('/clients', { method: 'POST', body: JSON.stringify(client) });
  },
  batchUpdatePhones: (phones: Array<{ id: string; telefono: string }>) =>
    request<{ success: boolean; updated: number }>('/clients/batch-phones', {
      method: 'PUT',
      body: JSON.stringify({ phones }),
    }),
  deleteClient: (id: string) => request<{ success: boolean }>(`/clients/${id}`, { method: 'DELETE' }),

  // ── SERVICIOS ────────────────────────────────────────────────────────────
  getServices: () => request<Service[]>('/services'),
  saveService: (service: Partial<Service>, usuario?: ActorRef) => {
    const userNombre = resolveActorName(usuario);
    const body = userNombre ? { ...service, usuario: userNombre } : service;
    if (service.id) {
      return request<{ success: boolean; id: string }>(`/services/${service.id}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
    }
    return request<{ success: boolean; id: string }>('/services', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  deleteService: (id: string) => request<{ success: boolean }>(`/services/${id}`, { method: 'DELETE' }),
  changeStatus: (serviceId: string, newStatus: string, notes?: string, usuario?: ActorRef) => {
    if (newStatus === 'CANCELADO') {
      return api.noRenewService(serviceId, notes, resolveActorName(usuario));
    }
    return request<{ success: boolean }>(`/services/${serviceId}`, {
      method: 'PUT',
      body: JSON.stringify({ estado: newStatus, notas: notes }),
    });
  },

  // ── FACTURACIÓN A PLATAFORMAS (COSTOS) ───────────────────────────────────
  getPlatformPayments: () => request<PlatformPayment[]>('/billing'),
  savePlatformPayment: (payment: Partial<PlatformPayment>, _user?: ActorRef) =>
    request<{ success: boolean }>('/billing', { method: 'POST', body: JSON.stringify(payment) }),
  payPlatformInvoice: (id: string, usuario?: ActorRef) =>
    request<{ success: boolean; message: string }>(`/billing/${id}/pay`, {
      method: 'POST',
      body: JSON.stringify({ usuario: resolveActorName(usuario) }),
    }),
  markPlatformPaymentPaid: (id: string, usuario?: ActorRef) => api.payPlatformInvoice(id, usuario),
  undoPlatformInvoice: (id: string) =>
    request<{ success: boolean; message: string }>(`/billing/${id}/undo-pay`, { method: 'POST' }),
  deletePlatformPayment: (id: string) =>
    request<{ success: boolean }>(`/billing/${id}`, { method: 'DELETE' }),

  // ── APP DATA UNIFICADA (1 SOLA PETICIÓN) ─────────────────────────────────
  getAppData: () => request<AppData>('/bootstrap'),

  // ── RECUPERAR CONTRASEÑA ─────────────────────────────────────────────────
  resetPassword: (data: { email: string; masterKey: string; newPassword: string }) =>
    request<{ success: boolean; message: string }>(
      '/auth/reset-password',
      {
        method: 'POST',
        body: JSON.stringify(data),
      },
      false
    ),

  // ── HISTORIAL ────────────────────────────────────────────────────────────
  getHistory: (limit = 50) => request<HistoryItem[]>(`/history?limit=${limit}`),

  // ── MODO DEMOSTRACIÓN ──────────────────────────────────────────────────
  loginDemo: async (): Promise<{ user: User; token: string }> => {
    const demoUser: User = {
      id: 'USR-DEMO',
      nombre: 'Usuario Demo',
      email: 'demo@appcobros.com',
      rol: 'OPERADOR',
      hora_notificacion: '08:00',
    };
    const demoToken = 'DEMO_SESSION_TOKEN_2026';
    setSessionToken(demoToken);
    setStoredUser(demoUser);
    return { user: demoUser, token: demoToken };
  },

  // ── NOTIFICACIONES WEB PUSH (VAPID / APNs) ───────────────────────────────
  getVapidPublicKey: () => request<{ publicKey: string }>('/notifications/vapid-public-key', {}, false),

  subscribePush: (subscription: PushSubscriptionJSON, userId?: string) =>
    request<{ success: boolean; message: string }>('/notifications/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subscription, userId }),
    }),

  sendTestNotification: (userId?: string, delaySeconds?: number) =>
    request<{ success: boolean; message: string }>('/notifications/test', {
      method: 'POST',
      body: JSON.stringify({ userId, delaySeconds }),
    }),

  sendDailyNotifications: () =>
    request<{ success: boolean; message: string }>('/notifications/send-daily', {
      method: 'POST',
    }),
};
