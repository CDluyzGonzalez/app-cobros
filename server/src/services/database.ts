import { db } from '../config/firebase.js';
import { decryptSecret } from '../utils/crypto.js';
import { getTodayColombiaIso, isSamePlatform, safeGetDaysDifference } from '../utils/dates.js';
import { Account, Client, HistoryItem, PlatformPayment, ServiceDTO, ServiceEntity, User } from '../types/index.js';

function mapClientsSnapshot(snapshot: FirebaseFirestore.QuerySnapshot): Client[] {
  return snapshot.docs.map((doc) => {
    const data = doc.data();
    delete data.id;
    return { ...data, id: doc.id } as Client;
  });
}

function mapPlatformPaymentsSnapshot(snapshot: FirebaseFirestore.QuerySnapshot): PlatformPayment[] {
  return snapshot.docs.map((doc) => {
    const data = doc.data();
    delete data.id;
    return { ...data, id: doc.id } as PlatformPayment;
  });
}

function buildAccountsWithCounts(
  accountsDocs: FirebaseFirestore.QueryDocumentSnapshot[],
  rawServices: Array<ServiceEntity & { id: string }>
): Account[] {
  return accountsDocs.map((doc) => {
    const data = doc.data();
    delete data.id;
    delete data.password;
    delete data.password_encrypted;

    const accountId = doc.id;
    const correo = (data.correo_cuenta || '').toLowerCase().trim();
    const plataforma = (data.plataforma || '').toLowerCase().trim();

    const activeCount = rawServices.filter((s) => {
      if (s.estado === 'CANCELADO') return false;
      const servicePlat = (s.plataforma || '').toLowerCase().trim();

      if (!isSamePlatform(plataforma, servicePlat)) {
        return false;
      }

      if (s.cuenta_id && s.cuenta_id === accountId) return true;
      if (correo && s.correo_cuenta && s.correo_cuenta.toLowerCase().trim() === correo) {
        return true;
      }
      return false;
    }).length;

    return {
      ...data,
      id: accountId,
      costo_mensual: Number(data.costo_mensual) || 0,
      perfiles_totales: Number(data.perfiles_totales) || 5,
      cupos_ocupados: activeCount,
    } as Account;
  });
}

function buildEnrichedServices(
  rawServices: Array<ServiceEntity & { id: string }>,
  clients: Client[],
  accounts: Account[]
): ServiceDTO[] {
  const clientsMap = new Map<string, Client>(clients.map((c) => [c.id, c]));
  const accountsMap = new Map<string, Account>(accounts.map((a) => [a.id, a]));

  return rawServices.map((data) => {
    const client = clientsMap.get(data.cliente_id);
    const account = accountsMap.get(data.cuenta_id);
    const decryptedPin = decryptSecret(data.pin_encrypted || data.pin || '');

    const { pin_encrypted: _ignoredPinEnc, ...restData } = data;
    return {
      ...restData,
      pin: decryptedPin,
      cliente_nombre: client ? client.nombre : 'Cliente Desconocido',
      cliente_telefono: client ? client.telefono : '',
      cliente_correo: client ? client.correo : '',
      plataforma: data.plataforma || (account ? account.plataforma : 'Netflix'),
      correo_cuenta: (account ? account.correo_cuenta : '') || data.correo_cuenta || '',
    };
  });
}

export function computeDashboardData(services: ServiceDTO[], platformPayments: PlatformPayment[]) {
  const todayStr = getTodayColombiaIso();

  const pendientesHoyYAtrasados = services
    .filter((srv) => {
      if (srv.estado === 'CANCELADO') return false;
      const diff = safeGetDaysDifference(srv.fecha_proximo_pago, todayStr);
      return diff !== null && diff <= 0;
    })
    .sort((a, b) => (a.fecha_proximo_pago || '').localeCompare(b.fecha_proximo_pago || ''));

  const cobrosHoy = services.filter(
    (srv) => srv.fecha_proximo_pago === todayStr && srv.estado !== 'CANCELADO'
  );

  const cobrosVencidos = services.filter((srv) => {
    if (srv.estado === 'CANCELADO') return false;
    const diff = safeGetDaysDifference(srv.fecha_proximo_pago, todayStr);
    return diff !== null && diff < 0;
  });

  const activeServices = services.filter((s) => s.estado !== 'CANCELADO');
  const totalIngresosEsperados = activeServices.reduce((acc, s) => acc + (Number(s.valor) || 0), 0);

  const uniqueCostsMap = new Map<string, number>();
  platformPayments.forEach((p) => {
    const key = (p.cuenta_id || p.concepto || '').trim().toLowerCase();
    if (!key) return;
    if (!uniqueCostsMap.has(key) || p.estado === 'PENDIENTE') {
      uniqueCostsMap.set(key, Number(p.valor) || 0);
    }
  });
  const totalCostosPlataformas = Array.from(uniqueCostsMap.values()).reduce((acc, v) => acc + v, 0);
  const gananciaEstimada = totalIngresosEsperados - totalCostosPlataformas;

  return {
    metrics: {
      totalIngresosEsperados,
      totalCostosPlataformas,
      gananciaEstimada,
      serviciosActivos: activeServices.length,
      pendientesHoyCount: pendientesHoyYAtrasados.length,
      totalPendienteHoyValor: pendientesHoyYAtrasados.reduce((acc, s) => acc + (Number(s.valor) || 0), 0),
      pendingCancelCount: services.filter((s) => s.estado === 'CANCELACION_PENDIENTE').length,
    },
    pendientesHoyYAtrasados,
    cobros: {
      hoy: cobrosHoy,
      vencidos: cobrosVencidos,
    },
  };
}

export class DatabaseService {
  static async getUsers(): Promise<User[]> {
    const snapshot = await db.collection('usuarios').get();
    return snapshot.docs.map((doc) => {
      const data = doc.data();
      delete data.id;
      return { ...data, id: doc.id } as User;
    });
  }

  static async getClients(): Promise<Client[]> {
    const snapshot = await db.collection('clientes').get();
    return mapClientsSnapshot(snapshot);
  }

  static async getAccounts(): Promise<Account[]> {
    const [accountsSnap, servicesSnap] = await Promise.all([
      db.collection('cuentas').get(),
      db.collection('servicios').get(),
    ]);

    const rawServices = servicesSnap.docs.map((doc) => ({
      ...(doc.data() as ServiceEntity),
      id: doc.id,
    }));

    return buildAccountsWithCounts(accountsSnap.docs, rawServices);
  }

  static async getPlatformPayments(): Promise<PlatformPayment[]> {
    const snapshot = await db.collection('pagos_plataformas').get();
    return mapPlatformPaymentsSnapshot(snapshot);
  }

  static async getEnrichedServices(): Promise<ServiceDTO[]> {
    const [servicesSnap, clientsSnap, accountsSnap] = await Promise.all([
      db.collection('servicios').get(),
      db.collection('clientes').get(),
      db.collection('cuentas').get(),
    ]);

    const rawServices = servicesSnap.docs.map((doc) => ({
      ...(doc.data() as ServiceEntity),
      id: doc.id,
    }));
    const clients = mapClientsSnapshot(clientsSnap);
    const accounts = buildAccountsWithCounts(accountsSnap.docs, rawServices);

    return buildEnrichedServices(rawServices, clients, accounts);
  }

  /**
   * Lee cada colección una sola vez en paralelo para evitar amplificación de lecturas en Firestore.
   */
  static async getBootstrapData(historyLimit = 50) {
    const safeLimit = Math.max(1, Math.min(200, historyLimit));

    const [clientsSnap, accountsSnap, servicesSnap, paymentsSnap, historySnap] = await Promise.all([
      db.collection('clientes').get(),
      db.collection('cuentas').get(),
      db.collection('servicios').get(),
      db.collection('pagos_plataformas').get(),
      db.collection('historial').orderBy('created_at', 'desc').limit(safeLimit).get(),
    ]);

    const rawServices = servicesSnap.docs.map((doc) => ({
      ...(doc.data() as ServiceEntity),
      id: doc.id,
    }));
    const clients = mapClientsSnapshot(clientsSnap);
    const accounts = buildAccountsWithCounts(accountsSnap.docs, rawServices);
    const services = buildEnrichedServices(rawServices, clients, accounts);
    const platformPayments = mapPlatformPaymentsSnapshot(paymentsSnap);
    const dashboard = computeDashboardData(services, platformPayments);
    const history = historySnap.docs.map((doc) => ({ id: doc.id, ...doc.data() } as HistoryItem));

    return {
      dashboard,
      clients,
      services,
      accounts,
      platformPayments,
      history,
    };
  }

  static async logHistory(
    entidad: string,
    entidad_id: string,
    accion: string,
    descripcion: string,
    usuario: string = 'Sistema'
  ) {
    await db.collection('historial').add({
      entidad,
      entidad_id,
      accion,
      descripcion,
      usuario,
      created_at: new Date().toISOString(),
    });
  }
}
