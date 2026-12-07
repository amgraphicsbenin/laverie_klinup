import { ActivityLog, CatalogItem, Customer, Order, OrderStatus, RewardPointAdjustment, Staff, Store } from '../../types/index.ts';
import {
  clearAuthenticatedSession,
  generateSecureRandomPin,
  hashPinSha256,
  saveAuthenticatedSession,
  stripSensitiveUserFields
} from '../../utils/securityUtils.js';
import { supabase } from '../supabaseClient.js';
import { listeners, memoryDb, notifyListeners } from './memoryStore.ts';
import { performMutation, saveSession, wipeSensitiveMemoryData } from './syncEngine.ts';

function assertAuthenticated(): Staff {
  const u = memoryDb.current_user;
  if (!u) {
    throw new Error('Action refusée : session non authentifiée.');
  }
  return u;
}

function assertStaffAdmin(): Staff {
  const u = assertAuthenticated();
  if (u.role !== 'super_admin' && !u.permissions?.can_manage_staff) {
    throw new Error('Action refusée : droits d’administration du personnel requis.');
  }
  return u;
}

function assertSuperAdmin(): Staff {
  const u = assertAuthenticated();
  if (u.role !== 'super_admin') {
    throw new Error('Action refusée : réservée au Super Administrateur.');
  }
  return u;
}

export { listeners, memoryDb, notifyListeners };

// ─── Order helpers ─────────────────────────────────────────────────────────

export function normalizeOrderStatus(rawStatus: any): OrderStatus {
  if (!rawStatus) return 'en_attente';
  const s = String(rawStatus).trim().toLowerCase();
  if (s === 'en_attente_validation' || s === 'attente_validation' || s === 'pending_validation' || s === 'a_valider') return 'en_attente_validation';
  if (s === 'pending' || s === 'attente' || s === 'en_attente') return 'en_attente';
  if (s === 'processing' || s === 'traitement') return 'traitement';
  if (s === 'washing' || s === 'lavage_cours' || s === 'en_cours_lavage') return 'en_cours_lavage';
  if (s === 'ironing' || s === 'repassage_cours' || s === 'en_cours_repassage') return 'en_cours_repassage';
  if (s === 'ready' || s === 'pret') return 'pret';
  if (s === 'a_livrer') return 'a_livrer';
  if (s === 'a_recuperer') return 'a_recuperer';
  if (s === 'in_delivery' || s === 'delivering' || s === 'en_cours_livraison') return 'en_cours_livraison';
  if (s === 'livre' || s === 'delivered' || s === 'completed' || s === 'restitue') return 'restitue';
  if (s === 'canceled' || s === 'cancelled' || s === 'annule') return 'annule';
  if (s === 'retard' || s === 'en_retard' || s === 'late') return 'traitement';
  return 'en_attente';
}

export function hydrateOrder(order: any): Order {
  if (!order) return order;
  const hydrated: Order = { ...order };
  if (order.id !== undefined && order.id !== null) {
    hydrated.id = String(order.id);
  }
  // Standard ID numérique : si l'identifiant unique de marquage est manquant ou contient l'ancien format PRO-, l'aligner sur l'ID
  if (!hydrated.identifiant_unique_marquage || String(hydrated.identifiant_unique_marquage).startsWith('PRO-') || String(hydrated.identifiant_unique_marquage).startsWith('KLIN-')) {
    hydrated.identifiant_unique_marquage = String(hydrated.id);
  }
  hydrated.statut = normalizeOrderStatus(order.statut || order.status);

  const isCompleted = hydrated.statut === 'restitue' || hydrated.statut === 'annule';
  if (!isCompleted && order.due_date) {
    const d = new Date(order.due_date);
    hydrated.est_en_retard = !isNaN(d.getTime()) && d < new Date();
  } else {
    hydrated.est_en_retard = false;
  }

  if (order.subscription_details) {
    if (order.subscription_details.remise_pourcentage !== undefined)
      hydrated.remise_pourcentage = Number(order.subscription_details.remise_pourcentage) || 0;
    if (order.subscription_details.remise_montant !== undefined)
      hydrated.remise_montant = Number(order.subscription_details.remise_montant) || 0;
    if (order.subscription_details.prix_base_avant_remise !== undefined)
      hydrated.prix_base_avant_remise = Number(order.subscription_details.prix_base_avant_remise) || 0;
  }
  return hydrated;
}

export function reconcileOrderStates(): boolean {
  if (!memoryDb || !Array.isArray(memoryDb.orders)) return false;
  let hasChanges = false;
  const now = new Date();
  memoryDb.orders.forEach(order => {
    if (!order) return;
    const normalized = normalizeOrderStatus(order.statut);
    if (order.statut !== normalized) { order.statut = normalized; hasChanges = true; }
    const isCompleted = order.statut === 'restitue' || order.statut === 'annule';
    let isLate = false;
    if (!isCompleted && order.due_date) {
      const d = new Date(order.due_date);
      if (!isNaN(d.getTime()) && d < now) isLate = true;
    }
    if (order.est_en_retard !== isLate) { order.est_en_retard = isLate; hasChanges = true; }
    if (order.prix_total !== undefined && typeof order.prix_total !== 'number') {
      order.prix_total = Number(order.prix_total) || 0; hasChanges = true;
    }
    if (order.avance_payee !== undefined && typeof order.avance_payee !== 'number') {
      order.avance_payee = Number(order.avance_payee) || 0; hasChanges = true;
    }
  });
  return hasChanges;
}

let orderCronTimerAdmin: any = null;
export function startOrderStateCron(): void {
  if (orderCronTimerAdmin) return;
  if (reconcileOrderStates()) notifyListeners();
  orderCronTimerAdmin = setInterval(() => {
    try { if (reconcileOrderStates()) notifyListeners(); } catch (e) { /* silent */ }
  }, 5000);
}

// ─── Main dbEngine ────────────────────────────────────────────────────────
// All mutating methods are async and Supabase-first:
//   1. await performMutation(...) — throws if Supabase fails
//   2. update memoryDb — only after Supabase confirms
//   3. notifyListeners() — update React UI

export const dbEngine = {

  // ── Getters (synchronous) ──────────────────────────────────────────────

  haversineKm: (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371; // Rayon de la Terre en km
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  },

  calculateDeliveryFee: (storeId: string, coordonneesLivraison: string | null, clientLat: number | null, clientLng: number | null) => {
    let zones = (memoryDb.delivery_zones || []).filter(z => z.is_active !== false && (!z.store_id || !storeId || z.store_id === storeId));
    if (zones.length === 0) {
      zones = (memoryDb.delivery_zones || []).filter(z => z.is_active !== false);
    }
    const defaultFee = zones.length > 0 ? (Number(zones[0].frais_livraison) || 1000) : 1000;
    const defaultLabel = zones.length > 0 ? (zones[0].label_zone || 'Forfait livraison') : 'Forfait livraison';

    let cLat = clientLat != null ? Number(clientLat) : null;
    let cLng = clientLng != null ? Number(clientLng) : null;

    if ((cLat == null || cLng == null) && coordonneesLivraison) {
      const parts = String(coordonneesLivraison).split(',');
      if (parts.length >= 2) {
        const lat = parseFloat(parts[0].trim());
        const lng = parseFloat(parts[1].trim());
        if (!isNaN(lat) && !isNaN(lng)) {
          cLat = lat;
          cLng = lng;
        }
      }
    }

    if (cLat == null || cLng == null || isNaN(cLat) || isNaN(cLng)) {
      return { fee: defaultFee, distanceKm: 0, zoneLabel: defaultLabel, zoneId: zones[0]?.id || null };
    }

    const stores = memoryDb.stores || [];
    let store = stores.find(s => s.id === storeId || s.code === storeId);
    if (!store) store = stores[0];
    const sLat = store ? Number(store.latitude) : 6.3703;
    const sLng = store ? Number(store.longitude) : 2.3912;

    const distanceKm = dbEngine.haversineKm(sLat, sLng, cLat, cLng);

    let matchedZone = null;
    for (const zone of zones) {
      const minKm = Number(zone.min_km);
      const maxKm = Number(zone.max_km);
      if (distanceKm >= minKm && distanceKm < maxKm) {
        matchedZone = zone;
        break;
      }
    }

    if (!matchedZone) {
      const lastZone = zones[zones.length - 1];
      const fee = lastZone ? Number(lastZone.frais_livraison) : defaultFee;
      return { fee: fee > 0 ? fee : defaultFee, distanceKm: Math.round(distanceKm * 10) / 10, zoneLabel: lastZone?.label_zone || defaultLabel, zoneId: lastZone?.id || null };
    }

    return {
      fee: Number(matchedZone.frais_livraison) || defaultFee,
      distanceKm: Math.round(distanceKm * 10) / 10,
      zoneLabel: matchedZone.label_zone || `Zone ${matchedZone.id}`,
      zoneId: matchedZone.id
    };
  },

  calculatePickupFee: (storeId: string, coordonneesLivraison: string | null, clientLat: number | null, clientLng: number | null) => {
    let zones = (memoryDb.pickup_zones || []).filter(z => z.is_active !== false && (!z.store_id || !storeId || z.store_id === storeId));
    if (zones.length === 0) {
      zones = (memoryDb.delivery_zones || []).filter(z => z.is_active !== false && (!z.store_id || !storeId || z.store_id === storeId));
    }
    if (zones.length === 0) {
      zones = (memoryDb.pickup_zones || memoryDb.delivery_zones || []).filter(z => z.is_active !== false);
    }
    const defaultFee = zones.length > 0 ? (Number(zones[0].frais_livraison) || 1000) : 1000;
    const defaultLabel = zones.length > 0 ? (zones[0].label_zone || 'Forfait récupération') : 'Forfait récupération';

    let cLat = clientLat != null ? Number(clientLat) : null;
    let cLng = clientLng != null ? Number(clientLng) : null;

    if ((cLat == null || cLng == null) && coordonneesLivraison) {
      const parts = String(coordonneesLivraison).split(',');
      if (parts.length >= 2) {
        const lat = parseFloat(parts[0].trim());
        const lng = parseFloat(parts[1].trim());
        if (!isNaN(lat) && !isNaN(lng)) {
          cLat = lat;
          cLng = lng;
        }
      }
    }

    if (cLat == null || cLng == null || isNaN(cLat) || isNaN(cLng)) {
      return { fee: defaultFee, distanceKm: 0, zoneLabel: defaultLabel, zoneId: zones[0]?.id || null };
    }

    const stores = memoryDb.stores || [];
    let store = stores.find(s => s.id === storeId || s.code === storeId);
    if (!store) store = stores[0];
    const sLat = store ? Number(store.latitude) : 6.3703;
    const sLng = store ? Number(store.longitude) : 2.3912;

    const distanceKm = dbEngine.haversineKm(sLat, sLng, cLat, cLng);

    let matchedZone = null;
    for (const zone of zones) {
      const minKm = Number(zone.min_km);
      const maxKm = Number(zone.max_km);
      if (distanceKm >= minKm && distanceKm < maxKm) {
        matchedZone = zone;
        break;
      }
    }

    if (!matchedZone) {
      const lastZone = zones[zones.length - 1];
      const fee = lastZone ? Number(lastZone.frais_livraison) : defaultFee;
      return { fee: fee > 0 ? fee : defaultFee, distanceKm: Math.round(distanceKm * 10) / 10, zoneLabel: lastZone?.label_zone || defaultLabel, zoneId: lastZone?.id || null };
    }

    return {
      fee: Number(matchedZone.frais_livraison) || defaultFee,
      distanceKm: Math.round(distanceKm * 10) / 10,
      zoneLabel: matchedZone.label_zone || `Zone ${matchedZone.id}`,
      zoneId: matchedZone.id
    };
  },

  getStores: (): Store[] => memoryDb.stores ? [...memoryDb.stores] : [],
  getDeliveryZones: (storeId?: string) => {
    const zones = memoryDb.delivery_zones || [];
    if (!storeId || storeId === 'all') return [...zones];
    return zones.filter(z => !z.store_id || z.store_id === storeId);
  },
  saveDeliveryZone: async (zone: any) => {
    const id = zone.id || ('zone_' + Date.now());
    const payload = {
      id,
      store_id: (zone.store_id === 'all' || zone.store_id === 'store_central') ? null : (zone.store_id || null),
      label_zone: zone.label_zone || `Zone (${zone.min_km} - ${zone.max_km} km)`,
      min_km: Number(zone.min_km) || 0,
      max_km: Number(zone.max_km) || 3,
      frais_livraison: Number(zone.frais_livraison) || 0,
      is_active: zone.is_active !== false,
      created_at: zone.created_at || new Date().toISOString()
    };
    await performMutation('upsert', 'delivery_zones', id, payload);
    const existingIdx = (memoryDb.delivery_zones || []).findIndex(z => z.id === id);
    if (existingIdx > -1) {
      memoryDb.delivery_zones[existingIdx] = payload;
    } else {
      memoryDb.delivery_zones = [...(memoryDb.delivery_zones || []), payload];
    }
    notifyListeners();
    return payload;
  },
  deleteDeliveryZone: async (id: string) => {
    await performMutation('delete', 'delivery_zones', id);
    memoryDb.delivery_zones = (memoryDb.delivery_zones || []).filter(z => z.id !== id);
    notifyListeners();
  },
  getPickupZones: (storeId?: string) => {
    const zones = memoryDb.pickup_zones || [];
    if (!storeId || storeId === 'all') return [...zones];
    return zones.filter(z => !z.store_id || z.store_id === storeId);
  },
  savePickupZone: async (zone: any) => {
    const generateUUID = () => {
      if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
      });
    };
    const id = zone.id || generateUUID();
    const payload = {
      id,
      store_id: (zone.store_id === 'all' || zone.store_id === 'store_central') ? null : (zone.store_id || null),
      label_zone: zone.label_zone || `Zone (${zone.min_km} - ${zone.max_km} km)`,
      min_km: Number(zone.min_km) || 0,
      max_km: Number(zone.max_km) || 3,
      frais_livraison: Number(zone.frais_livraison) || 0,
      is_active: zone.is_active !== false,
      created_at: zone.created_at || new Date().toISOString()
    };
    await performMutation('upsert', 'pickup_zones', id, payload);
    const existingIdx = (memoryDb.pickup_zones || []).findIndex(z => z.id === id);
    if (existingIdx > -1) {
      memoryDb.pickup_zones[existingIdx] = payload;
    } else {
      memoryDb.pickup_zones = [...(memoryDb.pickup_zones || []), payload];
    }
    notifyListeners();
    return payload;
  },
  deletePickupZone: async (id: string) => {
    await performMutation('delete', 'pickup_zones', id);
    memoryDb.pickup_zones = (memoryDb.pickup_zones || []).filter(z => z.id !== id);
    notifyListeners();
  },
  getSupportTickets: () => memoryDb.support_tickets ? [...memoryDb.support_tickets] : [],
  createSupportTicket: async (ticketData: any) => {
    const id = ticketData.id || `TICK-${Math.floor(1000 + Math.random() * 9000)}`;
    const payload = {
      id,
      ticket_type: ticketData.ticket_type || 'bug',
      subject: ticketData.subject,
      module_name: ticketData.module_name || 'Autre',
      priority: ticketData.priority || 'Moyenne',
      status: ticketData.status || 'Ouvert',
      description: ticketData.description,
      steps_to_reproduce: ticketData.steps_to_reproduce || '',
      contact_phone: ticketData.contact_phone || '',
      contact_email: ticketData.contact_email || '',
      user_id: ticketData.user_id || memoryDb.current_user?.id || null,
      user_name: ticketData.user_name || `${memoryDb.current_user?.prenom || ''} ${memoryDb.current_user?.nom || 'Utilisateur'}`.trim(),
      store_id: ticketData.store_id || memoryDb.current_user?.store_id || null,
      attached_files: ticketData.attached_files || [],
      created_at: ticketData.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    try {
      await performMutation('upsert', 'support_tickets', id, payload);
    } catch (e) {
      console.warn('[KLIN UP DB] Sauvegarde distante ticket en repli local:', e);
    }
    memoryDb.support_tickets = [payload, ...(memoryDb.support_tickets || []).filter(t => t.id !== id)];
    notifyListeners();
    return payload;
  },
  deleteSupportTicket: async (ticketId: string) => {
    try {
      await performMutation('delete', 'support_tickets', ticketId);
    } catch (e) {
      console.warn('[KLIN UP DB] Suppression distante ticket en repli local:', e);
    }
    memoryDb.support_tickets = (memoryDb.support_tickets || []).filter(t => t.id !== ticketId);
    notifyListeners();
  },
  updateStoreCoordinates: async (storeId: string, latitude: number, longitude: number) => {
    const store = memoryDb.stores.find(s => s.id === storeId || s.code === storeId);
    if (!store) return;
    const payload = { latitude: Number(latitude), longitude: Number(longitude) };
    await performMutation('update', 'stores', store.id, payload);
    store.latitude = Number(latitude);
    store.longitude = Number(longitude);
    notifyListeners();
    return store;
  },
  getSelectedStoreId: (): string => {
    const user = memoryDb.current_user;
    if (user && user.role !== 'super_admin') {
      const userStore = user.store_id || (user as any).laverie_id || (user as any).laverie || 'store_central';
      return userStore;
    }
    return memoryDb.selected_store_id || 'all';
  },

  getAllStaff: (): Staff[] => {
    const user = memoryDb.current_user;
    if (user && user.role !== 'super_admin') {
      return dbEngine.getStaff();
    }
    return [...memoryDb.staff];
  },
  getStaff: (): Staff[] => {
    const user = memoryDb.current_user;
    const isSuperAdmin = user?.role === 'super_admin';
    const sid = (!isSuperAdmin && user)
      ? (user.store_id || (user as any).laverie_id || (user as any).laverie || 'store_central')
      : (memoryDb.selected_store_id || 'all');

    if (sid === 'all') return [...memoryDb.staff];
    const targetStore = memoryDb.stores?.find(st => st.id === sid || st.code === sid);
    const storeCode = targetStore?.code;
    return memoryDb.staff.filter(s =>
      s.role === 'super_admin' ||
      s.store_id === 'all' ||
      s.store_id === sid ||
      (storeCode && s.store_id === storeCode)
    );
  },

  getAllCustomers: (): Customer[] => {
    const user = memoryDb.current_user;
    if (user && user.role !== 'super_admin') {
      return dbEngine.getCustomers();
    }
    return [...memoryDb.customers];
  },
  getCustomers: (): Customer[] => {
    const user = memoryDb.current_user;
    const isSuperAdmin = user?.role === 'super_admin';
    const sid = (!isSuperAdmin && user)
      ? (user.store_id || (user as any).laverie_id || (user as any).laverie || 'store_central')
      : (memoryDb.selected_store_id || 'all');

    if (sid === 'all') return [...memoryDb.customers];

    const targetStore = memoryDb.stores?.find(st => st.id === sid || st.code === sid);
    const storeCode = targetStore?.code;
    const storeId = targetStore?.id || sid;

    // Staff member IDs belonging to this store
    const storeStaffIds = new Set(
      memoryDb.staff.filter(s => s.store_id === storeId || (storeCode && s.store_id === storeCode)).map(s => s.id)
    );

    return memoryDb.customers.filter((c: any) => {
      if (!c.store_id || c.store_id === 'all' || c.store_id === '') return true;
      if (c.store_id === sid) return true;
      if (c.store_id === storeId) return true;
      if (storeCode && c.store_id === storeCode) return true;
      if (c.created_by_id && storeStaffIds.has(c.created_by_id)) return true;
      return false;
    });
  },

  getAllOrders: (): Order[] => {
    const user = memoryDb.current_user;
    if (user && user.role !== 'super_admin') {
      return dbEngine.getOrders();
    }
    return [...memoryDb.orders];
  },
  getOrders: (): Order[] => {
    const user = memoryDb.current_user;
    const isSuperAdmin = user?.role === 'super_admin';
    const sid = (!isSuperAdmin && user)
      ? (user.store_id || (user as any).laverie_id || (user as any).laverie || 'store_central')
      : (memoryDb.selected_store_id || 'all');

    if (sid === 'all') return [...memoryDb.orders];
    const targetStore = memoryDb.stores?.find(st => st.id === sid || st.code === sid);
    const storeCode = targetStore?.code;

    return memoryDb.orders.filter(o => {
      if (o.store_id === sid) return true;
      if (storeCode && o.store_id === storeCode) return true;
      return false;
    });
  },

  getAllLogs: (): ActivityLog[] => {
    const user = memoryDb.current_user;
    if (user && user.role !== 'super_admin') {
      return dbEngine.getLogs();
    }
    return [...memoryDb.logs];
  },
  getLogs: (): ActivityLog[] => {
    const user = memoryDb.current_user;
    const isSuperAdmin = user?.role === 'super_admin';
    const sid = (!isSuperAdmin && user)
      ? (user.store_id || (user as any).laverie_id || (user as any).laverie || 'store_central')
      : (memoryDb.selected_store_id || 'all');

    if (sid === 'all') return [...memoryDb.logs];
    const targetStore = memoryDb.stores?.find(st => st.id === sid || st.code === sid);
    const storeCode = targetStore?.code?.toLowerCase();
    const storeName = targetStore?.nom?.toLowerCase();

    return memoryDb.logs.filter((l: any) => {
      const userObj = memoryDb.staff.find(s => s.id === l.user_id);
      const logStore = l.store_id || userObj?.store_id;
      if (logStore === sid || (storeCode && logStore === storeCode)) return true;

      const detailsLower = (l.details || '').toLowerCase();
      if (storeCode && detailsLower.includes(storeCode)) return true;
      if (storeName && detailsLower.includes(storeName)) return true;

      return false;
    });
  },

  getCatalog: (): CatalogItem[] => [...memoryDb.catalog],
  getCurrentUser: (): Staff | null => memoryDb.current_user ? { ...memoryDb.current_user } : null,
  getRoles: () => memoryDb.roles || [],
  saveRole: (roleData: any): any => {
    assertStaffAdmin();
    if (!memoryDb.roles) {
      memoryDb.roles = [];
    }

    const existingIdx = memoryDb.roles.findIndex(
      (r: any) => (roleData.id && r.id === roleData.id) || (roleData.key && r.key === roleData.key)
    );

    let savedRole: any;

    if (existingIdx !== -1) {
      const current = memoryDb.roles[existingIdx];
      savedRole = {
        ...current,
        ...roleData,
        id: current.id,
        key: current.key || current.id,
        permissions: { ...current.permissions, ...roleData.permissions }
      };
      memoryDb.roles[existingIdx] = savedRole;
      dbEngine.logAction('MODIFICATION_ROLE', `Rôle mis à jour : ${savedRole.label}`);
    } else {
      const baseSlug = (roleData.label || 'role')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'role';
      const hasCollision = memoryDb.roles.some((r: any) => r.id === baseSlug || r.key === baseSlug);
      const key = roleData.key || (hasCollision ? `${baseSlug}_${Date.now().toString(36)}` : baseSlug);
      savedRole = {
        id: roleData.id || key,
        key: key,
        label: roleData.label || 'Nouveau Rôle',
        shortLabel: roleData.shortLabel || roleData.label || 'Rôle',
        color: roleData.color || '#2563eb',
        description: roleData.description || '',
        isSystem: false,
        permissions: roleData.permissions || { can_access_mobile: true }
      };
      memoryDb.roles.push(savedRole);
      dbEngine.logAction('CREATION_ROLE', `Nouveau rôle créé : ${savedRole.label}`);
    }

    // Update staff members' permissions in memory and persist to Supabase
    if (memoryDb.staff) {
      memoryDb.staff.forEach(async (s: any) => {
        if (s.role === savedRole.id || s.role === savedRole.key) {
          s.permissions = { ...savedRole.permissions };
          try {
            await performMutation('update', 'staff', s.id, { permissions: s.permissions });
          } catch (e) {
            console.warn('[KLIN UP DB] ⚠️ Mise à jour permissions staff suite à modification rôle :', e);
          }
        }
      });
    }

    // Persister le rôle vers Supabase (asynchrone sans bloquer l'UI)
    performMutation('upsert', 'roles', savedRole.id, {
      id: savedRole.id,
      key: savedRole.key || savedRole.id,
      label: savedRole.label,
      short_label: savedRole.shortLabel || savedRole.label,
      color: savedRole.color,
      description: savedRole.description || '',
      is_system: savedRole.isSystem ?? false,
      permissions: savedRole.permissions || {}
    }).catch(e => console.warn('[KLIN UP DB] ⚠️ Persistance rôle Supabase :', e.message));

    notifyListeners();
    return savedRole;
  },

  deleteRole: (roleId: string): boolean => {
    assertStaffAdmin();
    if (!memoryDb.roles) return false;
    const idx = memoryDb.roles.findIndex((r: any) => r.id === roleId || r.key === roleId);
    if (idx === -1) return false;

    const roleToDelete = memoryDb.roles[idx];
    if (roleToDelete.isSystem) {
      dbEngine.logAction('ATTEMPTE_SUPPRESSION_ROLE_SYSTEME', `Impossible de supprimer le rôle système natif : ${roleToDelete.label}`);
      return false;
    }

    memoryDb.roles.splice(idx, 1);
    dbEngine.logAction('SUPPRESSION_ROLE', `Rôle supprimé : ${roleToDelete.label}`);

    // Supprimer le rôle sur Supabase (asynchrone sans bloquer l'UI)
    performMutation('delete', 'roles', roleToDelete.id).catch(e =>
      console.warn('[KLIN UP DB] ⚠️ Suppression rôle Supabase :', e.message)
    );

    notifyListeners();
    return true;
  },
  getSettings: () => {
    const catalog = memoryDb.catalog || [];
    const spendItem = catalog.find((c: any) => c.id === 'setting_fidelity_spend_per_point');
    const activeItem = catalog.find((c: any) => c.id === 'setting_fidelity_active');
    const bronzeItem = catalog.find((c: any) => c.id === 'setting_fidelity_tier_bronze_max_pts');
    const silverItem = catalog.find((c: any) => c.id === 'setting_fidelity_tier_silver_pts');
    const goldItem = catalog.find((c: any) => c.id === 'setting_fidelity_tier_gold_pts');
    const platItem = catalog.find((c: any) => c.id === 'setting_fidelity_tier_platinum_pts');
    const expHoursItem = catalog.find((c: any) => c.id === 'setting_express_hours');
    const normHoursItem = catalog.find((c: any) => c.id === 'setting_normal_hours');
    const expMarkupItem = catalog.find((c: any) => c.id === 'setting_express_markup');
    const whatsappItem = catalog.find((c: any) => c.id === 'setting_whatsapp_config');

    const defaults = {
      express_hours: 6,
      express_markup: 50,
      normal_hours: 48,
      receipt_header: 'Pressing Pro - Laverie & Pressing Premium',
      receipt_footer: 'Merci de votre confiance ! À bientôt chez Pressing Pro.',
      fidelity_active: true,
      fidelity_spend_per_point: 1000,
      fidelity_tier_bronze_max_pts: 49,
      fidelity_tier_silver_pts: 50,
      fidelity_tier_gold_pts: 150,
      fidelity_tier_platinum_pts: 300,
      invoice_paper_format: '80mm',
      invoice_paper_width: 80,
      invoice_paper_height: 0,
      invoice_orientation: 'portrait',
      invoice_margin: 5
    };

    const localSettings = memoryDb.settings || {};
    const merged: Record<string, any> = {
      ...defaults,
      ...localSettings
    };

    if (spendItem) merged.fidelity_spend_per_point = Number(spendItem.prix) || 1000;
    if (activeItem) merged.fidelity_active = Number(activeItem.prix) !== 0;
    if (bronzeItem) merged.fidelity_tier_bronze_max_pts = Number(bronzeItem.prix);
    if (silverItem) merged.fidelity_tier_silver_pts = Number(silverItem.prix);
    if (goldItem) merged.fidelity_tier_gold_pts = Number(goldItem.prix);
    if (platItem) merged.fidelity_tier_platinum_pts = Number(platItem.prix);
    if (expHoursItem) merged.express_hours = Number(expHoursItem.prix);
    if (normHoursItem) merged.normal_hours = Number(normHoursItem.prix);
    if (expMarkupItem) merged.express_markup = Number(expMarkupItem.prix);
    if (whatsappItem && whatsappItem.description) {
      try {
        const parsedWa = JSON.parse(whatsappItem.description);
        if (parsedWa && typeof parsedWa === 'object') {
          merged.whatsapp_config = parsedWa;
        }
      } catch (e) {
        console.warn('[DB] Invalid whatsapp_config JSON in catalog:', e);
      }
    }

    return merged;
  },
  updateSettings: async (newSettings: Record<string, any>) => {
    memoryDb.settings = {
      ...(memoryDb.settings || {}),
      ...newSettings
    };
    saveSession('klin_up_settings', memoryDb.settings);

    const syncSettingItem = async (id: string, article: string, prix: number, description: string) => {
      const catalogItem = {
        id,
        article,
        service: 'system',
        prix: Number(prix),
        categorie: 'system_setting',
        description,
        is_active: true,
        statut: 'actif'
      };

      const existingIdx = (memoryDb.catalog || []).findIndex((c: any) => c.id === id);
      if (existingIdx >= 0) {
        memoryDb.catalog[existingIdx] = { ...memoryDb.catalog[existingIdx], ...catalogItem };
      } else {
        if (!memoryDb.catalog) memoryDb.catalog = [];
        (memoryDb.catalog as any[]).push(catalogItem);
      }

      await performMutation('upsert', 'catalog', id, catalogItem).catch(e => console.warn(`[DB] error upserting setting ${id}:`, e));
    };

    if (newSettings.fidelity_spend_per_point !== undefined) {
      await syncSettingItem('setting_fidelity_spend_per_point', 'Tranche Dépense par Point (FCFA)', Number(newSettings.fidelity_spend_per_point), 'Montant en FCFA requis pour gagner 1 point de fidélité');
    }
    if (newSettings.fidelity_active !== undefined) {
      await syncSettingItem('setting_fidelity_active', 'Programme Fidélité Actif', newSettings.fidelity_active ? 1 : 0, '1 = activé, 0 = désactivé');
    }
    if (newSettings.fidelity_tier_bronze_max_pts !== undefined) {
      await syncSettingItem('setting_fidelity_tier_bronze_max_pts', 'Seuil Max Bronze', Number(newSettings.fidelity_tier_bronze_max_pts), 'Seuil max Bronze');
    }
    if (newSettings.fidelity_tier_silver_pts !== undefined) {
      await syncSettingItem('setting_fidelity_tier_silver_pts', 'Seuil Argent', Number(newSettings.fidelity_tier_silver_pts), 'Seuil Argent');
    }
    if (newSettings.fidelity_tier_gold_pts !== undefined) {
      await syncSettingItem('setting_fidelity_tier_gold_pts', 'Seuil Or', Number(newSettings.fidelity_tier_gold_pts), 'Seuil Or');
    }
    if (newSettings.fidelity_tier_platinum_pts !== undefined) {
      await syncSettingItem('setting_fidelity_tier_platinum_pts', 'Seuil Platine VIP', Number(newSettings.fidelity_tier_platinum_pts), 'Seuil Platine VIP');
    }
    if (newSettings.express_hours !== undefined) {
      await syncSettingItem('setting_express_hours', 'Délais Express (h)', Number(newSettings.express_hours), 'Nombre d heures express');
    }
    if (newSettings.normal_hours !== undefined) {
      await syncSettingItem('setting_normal_hours', 'Délais Normal (h)', Number(newSettings.normal_hours), 'Nombre d heures normal');
    }
    if (newSettings.express_markup !== undefined) {
      await syncSettingItem('setting_express_markup', 'Majoration Express (%)', Number(newSettings.express_markup), 'Pourcentage majoration express');
    }
    if (newSettings.whatsapp_config !== undefined) {
      await syncSettingItem('setting_whatsapp_config', 'Configuration Messages WhatsApp', 1, JSON.stringify(newSettings.whatsapp_config));
    }

    if (newSettings.reward_catalog && Array.isArray(newSettings.reward_catalog)) {
      await dbEngine.updateRewardCatalog(newSettings.reward_catalog);
    }

    dbEngine.logAction('MODIFICATION_PARAMETRES', 'Mise à jour des paramètres système et du programme de fidélité.');
    notifyListeners();
    return dbEngine.getSettings();
  },
  updateCatalogPrice: async (itemId: string, newPrice: number): Promise<CatalogItem | undefined> => {
    const numPrice = Number(newPrice) || 0;
    const item = (memoryDb.catalog || []).find((c: any) => c.id === itemId);
    if (item) {
      item.prix = numPrice;
      await performMutation('update', 'catalog', itemId, { prix: numPrice }).catch(e => console.warn('[DB] error updateCatalogPrice:', e));
      notifyListeners();
      return item;
    } else {
      const catalogItem = {
        id: itemId,
        article: itemId,
        service: 'system',
        prix: numPrice,
        categorie: 'system_setting',
        description: 'Paramètre système',
        is_active: true,
        statut: 'actif'
      };
      if (!memoryDb.catalog) memoryDb.catalog = [];
      (memoryDb.catalog as any[]).push(catalogItem);
      await performMutation('upsert', 'catalog', itemId, catalogItem).catch(e => console.warn('[DB] error upsertCatalogPrice:', e));
      notifyListeners();
      return catalogItem as any;
    }
  },
  getRewardCatalog: () => {
    // Priority 1: read from memoryDb.rewards (dedicated table `public.rewards` synced from Supabase)
    if (memoryDb.rewards && Array.isArray(memoryDb.rewards) && memoryDb.rewards.length > 0) {
      return memoryDb.rewards.map((r: any) => ({
        id: r.id,
        title: r.title || r.article,
        cost: Number(r.cost !== undefined ? r.cost : r.prix),
        discountAmount: Number(r.discount_amount !== undefined ? r.discount_amount : (r.discountAmount !== undefined ? r.discountAmount : 0)),
        iconName: r.icon_name || r.service || 'Gift',
        description: r.description || '',
        is_active: r.is_active !== false
      }));
    }

    // Priority 2: read from memoryDb.catalog (synced from Supabase)
    const fromCatalog = (memoryDb.catalog || []).filter((c: any) => c.categorie === 'reward_catalog');
    if (fromCatalog.length > 0) {
      return fromCatalog.map((c: any) => ({
        id: c.id,
        title: c.article,
        cost: Number(c.prix),
        discountAmount: Number(c.discount_amount !== undefined ? c.discount_amount : (c.discountAmount !== undefined ? c.discountAmount : 0)),
        iconName: c.service || 'Gift',
        description: c.description || '',
        is_active: c.is_active !== false
      }));
    }

    // Priority 3: Standard default reward catalog
    return [
      { id: 'remise_1000', title: 'Remise de 1 000 FCFA', cost: 30, discountAmount: 1000, iconName: 'Tag', description: 'Réduction de 1 000 FCFA sur la prochaine commande.', is_active: true },
      { id: 'lavage_offert', title: 'Lavage 1 Vêtement Offert', cost: 50, discountAmount: 2000, iconName: 'Shirt', description: 'Un lavage gratuit pour une pièce au choix.', is_active: true },
      { id: 'livraison_offerte', title: 'Livraison Offerte', cost: 60, discountAmount: 1500, iconName: 'Truck', description: 'Frais de livraison 100% offerts.', is_active: true },
      { id: 'repassage_offert', title: 'Repassage Offert', cost: 100, discountAmount: 4000, iconName: 'Sparkles', description: 'Repassage complet offert sur vos vêtements.', is_active: true },
      { id: 'remise_5000', title: 'Remise 5 000 FCFA Abonnement', cost: 150, discountAmount: 5000, iconName: 'Gift', description: 'Réduction de 5 000 FCFA lors du renouvellement d\'abonnement.', is_active: true }
    ];
  },
  updateRewardCatalog: async (catalog: any[]) => {
    if (!memoryDb.settings) {
      memoryDb.settings = {} as any;
    }
    memoryDb.settings.reward_catalog = catalog;
    saveSession('klin_up_settings', memoryDb.settings);

    const existingRewards = memoryDb.rewards || [];
    const newRewardIds = new Set((catalog || []).map(r => r.id));

    // 1. Delete removed rewards from Supabase `rewards` table
    for (const existingItem of existingRewards) {
      if (!newRewardIds.has(existingItem.id)) {
        const idx = (memoryDb.rewards || []).findIndex((r: any) => r.id === existingItem.id);
        if (idx >= 0) (memoryDb.rewards as any[]).splice(idx, 1);
        await performMutation('delete', 'rewards', existingItem.id).catch(e => console.warn('[DB] delete reward error:', e));
      }
    }

    // 2. Upsert each reward in memoryDb.rewards AND Supabase `rewards` table
    const updatedMemoryRewards: any[] = [];
    for (const reward of catalog) {
      const discountVal = Number(reward.discountAmount !== undefined ? reward.discountAmount : (reward.discount_amount || 0));
      const rewardRow = {
        id: reward.id,
        title: reward.title,
        cost: Number(reward.cost),
        discount_amount: discountVal,
        icon_name: reward.iconName || reward.icon_name || reward.service || 'Gift',
        description: reward.description || '',
        is_active: true
      };

      updatedMemoryRewards.push(rewardRow);
      await performMutation('upsert', 'rewards', reward.id, rewardRow).catch(e => console.warn('[DB] upsert reward error:', e));

      // Also update catalog fallback for backwards compatibility
      const catalogItem = {
        id: reward.id,
        article: reward.title,
        prix: Number(reward.cost),
        service: reward.iconName || 'Gift',
        categorie: 'reward_catalog',
        description: reward.description || '',
        discount_amount: discountVal,
        is_active: true,
        statut: 'actif'
      };
      await performMutation('upsert', 'catalog', reward.id, catalogItem).catch(() => { });
    }

    memoryDb.rewards = updatedMemoryRewards;

    dbEngine.logAction('MODIFICATION_CATALOGUE_RECOMPENSES', `Mise à jour du catalogue des récompenses (${catalog.length} offres).`);
    notifyListeners();
    return dbEngine.getRewardCatalog();
  },
  getCashClosures: () => {
    const closures = memoryDb.cash_closures ? [...memoryDb.cash_closures] : [];
    const user = memoryDb.current_user;
    const isSuperAdmin = user?.role === 'super_admin';
    const sid = (!isSuperAdmin && user)
      ? (user.store_id || (user as any).laverie_id || (user as any).laverie || 'store_central')
      : (memoryDb.selected_store_id || 'all');

    if (sid === 'all') return closures;
    const targetStore = memoryDb.stores?.find(st => st.id === sid || st.code === sid);
    const storeCode = targetStore?.code;
    return closures.filter((c: any) => c.store_id === sid || (storeCode && c.store_id === storeCode));
  },
  getDebtPayments: () => {
    const debtPayments = memoryDb.debt_payments ? [...memoryDb.debt_payments] : [];
    const user = memoryDb.current_user;
    const isSuperAdmin = user?.role === 'super_admin';
    const sid = (!isSuperAdmin && user)
      ? (user.store_id || (user as any).laverie_id || (user as any).laverie || 'store_central')
      : (memoryDb.selected_store_id || 'all');

    if (sid === 'all') return debtPayments;
    const targetStore = memoryDb.stores?.find(st => st.id === sid || st.code === sid);
    const storeCode = targetStore?.code;
    return debtPayments.filter((d: any) => d.store_id === sid || (storeCode && d.store_id === storeCode));
  },
  getPinResetRequests: () => memoryDb.pin_reset_requests ? [...memoryDb.pin_reset_requests] : [],

  canUserViewCA: (user: Staff | null): boolean => !!(user && (user.role === 'super_admin' || user.role === 'manager')),
  canUserViewDashboard: (user: Staff | null): boolean => !!(user && (user.role === 'super_admin' || user.role === 'manager')),
  canUserManageOrders: (user: Staff | null): boolean => !!user,
  canUserManageCRM: (user: Staff | null): boolean => !!user,
  canUserEditCatalog: (user: Staff | null): boolean => !!(user && (user.role === 'super_admin' || user.role === 'manager')),
  canUserManageStaff: (user: Staff | null): boolean => !!(user && user.role === 'super_admin'),

  // ── Session/preference setters ──

  setCurrentUser: (user: Staff | null): void => {
    const sanitized = stripSensitiveUserFields(user);
    memoryDb.current_user = sanitized;
    if (sanitized) {
      saveAuthenticatedSession(sanitized, { locked: false, issuedAt: Date.now() });
      if (sanitized.role !== 'super_admin') {
        const userStore = sanitized.store_id || (sanitized as any).laverie_id || (sanitized as any).laverie || 'store_central';
        memoryDb.selected_store_id = userStore;
        saveSession('klin_up_selected_store', userStore);
      }
      dbEngine.logAction('CONNEXION', `Connexion de ${sanitized.prenom} ${sanitized.nom} (${sanitized.role})`);
    } else {
      clearAuthenticatedSession();
      dbEngine.logAction('DECONNEXION', `Déconnexion de l'utilisateur`);
      wipeSensitiveMemoryData();
    }
    notifyListeners();
  },

  setSelectedStoreId: (storeId: string): void => {
    const user = memoryDb.current_user;
    if (user && user.role !== 'super_admin') {
      // Les managers et agents ne peuvent pas changer de laverie ni accéder aux données globales
      return;
    }
    memoryDb.selected_store_id = storeId;
    saveSession('klin_up_selected_store', storeId);
    const store = memoryDb.stores?.find(s => s.id === storeId);
    const storeName = store ? store.nom : 'Tous les points (Global)';
    dbEngine.logAction('CHANGEMENT_POINT_LAVERIE', `Changement du point de laverie actif vers : ${storeName}`);
    notifyListeners();
  },

  // ── Activity log ──

  logAction: (action: string, details: string): ActivityLog => {
    const currentUser = dbEngine.getCurrentUser();
    const currentStoreId = dbEngine.getSelectedStoreId();
    const logStoreId = currentStoreId !== 'all' ? currentStoreId : (currentUser?.store_id || 'store_central');
    const newLog: ActivityLog = {
      id: 'l_' + Math.random().toString(36).substr(2, 9),
      user_id: currentUser ? currentUser.id : 'u_system',
      user_name: currentUser ? `${currentUser.prenom} ${currentUser.nom}` : 'Système',
      store_id: logStoreId,
      action,
      details,
      timestamp: new Date().toISOString(),
    };
    memoryDb.logs.unshift(newLog);
    notifyListeners();

    // Payload Supabase complet avec user_name et store_id
    const dbPayload = {
      id: newLog.id,
      user_id: newLog.user_id,
      user_name: newLog.user_name || (currentUser ? `${currentUser.prenom} ${currentUser.nom}` : 'Système'),
      store_id: newLog.store_id || 'store_central',
      action: newLog.action,
      details: newLog.details,
      timestamp: newLog.timestamp
    };

    performMutation('insert', 'activity_logs', newLog.id, dbPayload)
      .catch(e => console.warn('[DB] Log sync failed:', e.message));
    return newLog;
  },

  // ── Stores ──

  addStore: async (storeData: Partial<Store>): Promise<Store> => {
    assertSuperAdmin();
    const newStore: Store = {
      id: 'store_' + Math.random().toString(36).substr(2, 9),
      nom: storeData.nom || 'Nouveau Point',
      code: storeData.code || ('KLP-' + Math.floor(100 + Math.random() * 900)),
      adresse: storeData.adresse || '',
      ville: storeData.ville || 'Cotonou',
      telephone: storeData.telephone || '',
      responsable_id: storeData.responsable_id || undefined,
      responsable_nom: storeData.responsable_nom || undefined,
      statut: storeData.statut || 'actif',
      created_at: new Date().toISOString()
    };
    await performMutation('insert', 'stores', newStore.id, newStore);
    memoryDb.stores.push(newStore);
    dbEngine.logAction('CREATION_POINT', `Création du point de laverie : ${newStore.nom} (${newStore.code})`);
    notifyListeners();
    return newStore;
  },

  updateStore: async (storeId: string, updatedFields: Partial<Store>): Promise<Store | undefined> => {
    assertSuperAdmin();
    const store = memoryDb.stores.find(s => s.id === storeId);
    if (!store) return;
    const updateData: Partial<Store> = { ...updatedFields };
    delete updateData.id;
    await performMutation('update', 'stores', storeId, updateData);
    Object.assign(store, updateData);
    dbEngine.logAction('MODIFICATION_POINT', `Point de laverie ${store.nom} mis à jour`);
    notifyListeners();
    return store;
  },

  deleteStore: async (storeId: string): Promise<boolean> => {
    assertSuperAdmin();
    const idx = memoryDb.stores.findIndex(s => s.id === storeId);
    if (idx === -1) return false;
    const store = memoryDb.stores[idx];
    await performMutation('delete', 'stores', storeId);
    memoryDb.stores.splice(idx, 1);
    dbEngine.logAction('SUPPRESSION_POINT', `Point de laverie ${store.nom} supprimé`);
    notifyListeners();
    return true;
  },

  // ── Staff ──

  addStaff: async (staffData: Partial<Staff>): Promise<Staff> => {
    assertStaffAdmin();
    const rawPin = (staffData.code_pin && /^\d{6}$/.test(String(staffData.code_pin).trim()))
      ? String(staffData.code_pin).trim()
      : generateSecureRandomPin();
    const hashedPin = await hashPinSha256(rawPin);
    const newStaff: Staff = {
      id: 'u_' + Math.random().toString(36).substr(2, 9),
      nom: staffData.nom || '',
      prenom: staffData.prenom || '',
      role: staffData.role || 'agent_accueil',
      email: staffData.email ? staffData.email.trim().toLowerCase() : '',
      telephone: staffData.telephone || '',
      code_pin: hashedPin,
      statut: staffData.statut || 'actif',
      store_id: staffData.store_id || 'all',
      permissions: staffData.permissions || {
        can_view_dashboard: staffData.role === 'super_admin' || staffData.role === 'manager',
        can_manage_orders: true,
        can_manage_crm: true,
        can_edit_catalog: staffData.role === 'super_admin' || staffData.role === 'manager' || staffData.role === 'editeur_catalogue',
        can_view_logs: staffData.role === 'super_admin',
        can_manage_staff: staffData.role === 'super_admin'
      },
      created_at: new Date().toISOString()
    };

    await performMutation('insert', 'staff', newStaff.id, newStaff);
    memoryDb.staff.push(newStaff);
    dbEngine.logAction('AJOUT_PERSONNEL', `Membre ajouté : ${newStaff.prenom} ${newStaff.nom} (${newStaff.role})`);
    notifyListeners();
    return newStaff;
  },

  updateStaff: async (staffId: string, updatedFields: Partial<Staff>): Promise<Staff | undefined> => {
    assertStaffAdmin();
    const member = memoryDb.staff.find(s => s.id === staffId);
    if (!member) return;

    const updateData: Partial<Staff> = { ...updatedFields };
    delete updateData.id;
    if (updateData.code_pin !== undefined) {
      const clean = String(updateData.code_pin || '').trim();
      if (/^\d{6}$/.test(clean)) {
        updateData.code_pin = await hashPinSha256(clean);
      } else if (!clean.startsWith('sha256:') && !clean.startsWith('$2a$') && !clean.startsWith('$2b$')) {
        delete updateData.code_pin;
      }
    }

    await performMutation('update', 'staff', staffId, updateData);
    Object.assign(member, updateData);
    if (memoryDb.current_user?.id === staffId) {
      const sanitizedMe = stripSensitiveUserFields({ ...memoryDb.current_user, ...updateData }) as Staff;
      memoryDb.current_user = sanitizedMe;
      saveAuthenticatedSession(sanitizedMe, { locked: false });
    }
    dbEngine.logAction('MODIFICATION_PERSONNEL', `Membre mis à jour : ${member.prenom} ${member.nom}`);
    notifyListeners();
    return member;
  },

  resetStaffPin: async (staffId: string, newPin?: string): Promise<string> => {
    assertStaffAdmin();
    const pin = (newPin && /^\d{6}$/.test(String(newPin).trim()))
      ? String(newPin).trim()
      : generateSecureRandomPin();
    const hashedPin = await hashPinSha256(pin);
    await dbEngine.updateStaff(staffId, { code_pin: hashedPin });
    dbEngine.logAction('RESET_PIN_PERSONNEL', `Code PIN réinitialisé pour l'utilisateur ID: ${staffId}`);
    return pin;
  },

  deleteStaff: async (staffId: string): Promise<boolean> => {
    assertStaffAdmin();
    if (memoryDb.current_user?.id === staffId) {
      throw new Error('Vous ne pouvez pas supprimer votre propre compte connecté.');
    }
    const idx = memoryDb.staff.findIndex(s => s.id === staffId);
    if (idx === -1) return false;
    const member = memoryDb.staff[idx];
    await performMutation('delete', 'staff', staffId);
    memoryDb.staff.splice(idx, 1);
    dbEngine.logAction('SUPPRESSION_PERSONNEL', `Membre supprimé : ${member.prenom} ${member.nom}`);
    notifyListeners();
    return true;
  },

  // ── Customers ──

  addCustomer: async (customerData: Partial<Customer>): Promise<Customer> => {
    const currentUser = dbEngine.getCurrentUser();
    const staffMatch = currentUser ? memoryDb.staff.find(s => s.id === currentUser.id || (s.email && s.email.toLowerCase() === (currentUser.email || '').toLowerCase())) : null;
    const userStoreId = (currentUser && currentUser.store_id && currentUser.store_id !== 'all' && currentUser.store_id !== 'GLOBAL') ? currentUser.store_id : (staffMatch && staffMatch.store_id && staffMatch.store_id !== 'all' && staffMatch.store_id !== 'GLOBAL' ? staffMatch.store_id : null);

    const currentStoreId = (customerData.store_id && customerData.store_id !== 'all' && customerData.store_id !== 'GLOBAL')
      ? customerData.store_id
      : (userStoreId ||
        (memoryDb.selected_store_id && memoryDb.selected_store_id !== 'all' && memoryDb.selected_store_id !== 'GLOBAL' ? memoryDb.selected_store_id : null));

    if (!currentStoreId || currentStoreId === 'all' || currentStoreId === 'GLOBAL') {
      throw new Error("Un point de laverie valide et non global est obligatoire pour créer un profil client.");
    }

    const newCustomer: Customer = {
      id: 'c_' + Math.random().toString(36).substr(2, 9),
      nom: customerData.nom || '',
      prenom: customerData.prenom || '',
      telephone: customerData.telephone ? customerData.telephone.trim() : '',
      adresse: customerData.adresse || '',
      quartier: customerData.quartier ? customerData.quartier.trim() : '',
      ville: customerData.ville ? customerData.ville.trim() : 'Cotonou',
      latitude: customerData.latitude != null ? customerData.latitude : null,
      longitude: customerData.longitude != null ? customerData.longitude : null,
      coordonnees_livraison: customerData.coordonnees_livraison || null,
      indicatif: customerData.indicatif || '229',
      preferences_pliage: customerData.preferences_pliage || 'Plié',
      points_fidelite: 0,
      solde_dette: 0,
      store_id: currentStoreId,
      created_by_id: currentUser ? currentUser.id : null,
      created_by_name: currentUser ? `${currentUser.prenom || ''} ${currentUser.nom || ''}`.trim() : null,
      created_at: new Date().toISOString()
    };

    await performMutation('insert', 'customers', newCustomer.id, newCustomer);
    memoryDb.customers.push(newCustomer);
    dbEngine.logAction('CREATION_CLIENT', `Client créé : ${newCustomer.prenom} ${newCustomer.nom} pour le point ${currentStoreId}`);
    notifyListeners();
    return newCustomer;
  },

  updateCustomerDebt: async (customerId: string, amount: number): Promise<Customer | null> => {
    const customer = memoryDb.customers.find(c => c.id === customerId);
    if (!customer) return null;

    const originalDebt = Number(customer.solde_dette || 0);
    const newDebt = Math.max(0, originalDebt + Number(amount));
    customer.solde_dette = newDebt;

    dbEngine.logAction(
      'MAJ_SOLDE_FINANCIER',
      `Solde dette de ${customer.prenom} ${customer.nom} modifié de ${amount} FCFA (Nouveau solde: ${newDebt} FCFA)`
    );
    notifyListeners();

    try {
      await performMutation('update', 'customers', customerId, { solde_dette: newDebt });
    } catch (e) {
      customer.solde_dette = originalDebt;
      notifyListeners();
      console.warn('[DB] performMutation error on updateCustomerDebt:', e);
      throw e;
    }

    return customer;
  },

  updateCustomer: async (customerId: string, updatedFields: Partial<Customer>): Promise<Customer | undefined> => {
    const customer = memoryDb.customers.find(c => c.id === customerId);
    if (!customer) return;

    const updateData: Partial<Customer> = { ...updatedFields };
    delete updateData.id;

    if (updateData.store_id !== undefined && (!updateData.store_id || updateData.store_id === 'all' || updateData.store_id === 'GLOBAL')) {
      throw new Error("Un point de laverie valide et non global est obligatoire pour un profil client.");
    }

    await performMutation('update', 'customers', customerId, updateData);
    Object.assign(customer, updateData);
    dbEngine.logAction('MODIFICATION_CLIENT', `Client mis à jour : ${customer.prenom} ${customer.nom}`);
    notifyListeners();
    return customer;
  },

  deleteCustomer: async (customerId: string, reason?: string): Promise<any> => {
    const cleanReason = (reason || '').trim();
    if (!cleanReason || cleanReason.length < 3) {
      throw new Error("Un motif d'au moins 3 caractères est obligatoire pour la suppression.");
    }
    const idx = memoryDb.customers.findIndex(c => c.id === customerId);
    if (idx === -1) return false;
    const customer = memoryDb.customers[idx];

    const activeOrders = (memoryDb.orders || []).filter(
      (o: any) => o.customer_id === customerId && !o.deleted_at && !['livre', 'restitue', 'annule'].includes(o.statut)
    );
    if (activeOrders.length > 0) {
      throw new Error(`Impossible de supprimer ce client : il possède ${activeOrders.length} commande(s) active(s) en cours.`);
    }

    const existingPending = (memoryDb.customer_deletion_requests || []).find(
      (r: any) => r.customer_id === customerId && r.status === 'pending'
    );
    if (existingPending) {
      throw new Error("Une demande de suppression est déjà en attente de validation pour ce client.");
    }

    const user = memoryDb.current_user;
    const reqId = `cdel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const reqObj = {
      id: reqId,
      customer_id: customer.id,
      customer_name: `${customer.prenom || ''} ${customer.nom || ''}`.trim() || customer.telephone || customer.id,
      customer_phone: customer.telephone || '',
      store_id: customer.store_id || 'store_central',
      reason: cleanReason,
      status: 'pending' as const,
      requested_by_id: user?.id || 'admin',
      requested_by_name: user ? `${user.prenom || ''} ${user.nom || ''}`.trim() : 'Administrateur',
      requested_by_role: user?.role || 'super_admin',
      source: 'admin' as const,
      created_at: nowIso
    };

    await performMutation('insert', 'activity_logs', reqId, {
      id: reqId,
      user_id: user?.id || 'admin',
      user_name: reqObj.requested_by_name,
      action: 'CUST_DEL_REQ',
      details: JSON.stringify(reqObj),
      timestamp: nowIso
    });

    if (!memoryDb.customer_deletion_requests) memoryDb.customer_deletion_requests = [];
    memoryDb.customer_deletion_requests.unshift(reqObj);
    dbEngine.logAction('DEMANDE_SUPPRESSION_CLIENT', `Demande de suppression pour ${reqObj.customer_name} en attente de validation — Motif : ${cleanReason}`);
    notifyListeners();
    return { pendingValidation: true, request: reqObj };
  },

  getCustomerDeletionRequests: () => {
    return [...(memoryDb.customer_deletion_requests || [])].sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );
  },

  validateCustomerDeletion: async (
    requestId: string,
    action: 'approve' | 'reject',
    rejectionReason?: string
  ) => {
    const user = memoryDb.current_user;
    const role = String(user?.role || '').toLowerCase();
    const allowedRoles = ['super_admin', 'manager', 'gestionnaire', 'gestionnaire_laverie'];
    const hasExplicitPerm = (user as any)?.permissions?.can_validate_actions === true;
    const explicitDenied = (user as any)?.permissions?.can_validate_actions === false;
    if (!user || explicitDenied || (!hasExplicitPerm && !allowedRoles.includes(role))) {
      throw new Error("Action refusée : vous n'avez pas l'habilitation « Validations & Suppressions ».");
    }

    const list = memoryDb.customer_deletion_requests || [];
    const idx = list.findIndex(r => r.id === requestId);
    if (idx === -1) throw new Error("Demande de suppression introuvable.");
    const req = list[idx];
    if (req.status !== 'pending') {
      throw new Error("Cette demande de suppression a déjà été traitée.");
    }

    if (role !== 'super_admin' && user.store_id && user.store_id !== 'all' && req.store_id && user.store_id !== req.store_id) {
      throw new Error("Action refusée : vous ne pouvez valider que les demandes de votre point de laverie.");
    }

    if (action === 'approve') {
      const activeOrders = (memoryDb.orders || []).filter(
        (o: any) => o.customer_id === req.customer_id && !o.deleted_at && !['livre', 'restitue', 'annule'].includes(o.statut)
      );
      if (activeOrders.length > 0) {
        throw new Error(`Validation impossible : le client possède désormais ${activeOrders.length} commande(s) active(s).`);
      }
    }

    const nowIso = new Date().toISOString();
    const validatorName = `${user.prenom || ''} ${user.nom || ''}`.trim() || user.email || 'Admin';
    const nextStatus = action === 'approve' ? 'approved' : 'rejected';
    const patch = {
      status: nextStatus as 'approved' | 'rejected',
      validated_by_id: user.id,
      validated_by_name: validatorName,
      validated_by_role: user.role,
      validated_at: nowIso,
      ...(action === 'reject' && rejectionReason ? { rejection_reason: rejectionReason.trim() } : {})
    };

    const decId = `dec_${requestId}_${Date.now()}`;
    await performMutation('insert', 'activity_logs', decId, {
      id: decId,
      user_id: user.id,
      user_name: validatorName,
      action: 'CUST_DEL_DECISION',
      details: JSON.stringify({ id: requestId, ...patch }),
      timestamp: nowIso
    });

    const updatedReq = { ...req, ...patch };
    list[idx] = updatedReq;

    if (action === 'approve') {
      const custIdx = memoryDb.customers.findIndex(c => c.id === req.customer_id);
      if (custIdx !== -1) {
        await performMutation('delete', 'customers', req.customer_id);
        memoryDb.customers.splice(custIdx, 1);
      }
      dbEngine.logAction(
        'SUPPRESSION_CLIENT',
        `Suppression validée par ${validatorName} : ${req.customer_name || req.customer_id} — Motif : ${req.reason}`
      );
    } else {
      dbEngine.logAction(
        'REJET_SUPPRESSION_CLIENT',
        `Suppression refusée par ${validatorName} pour ${req.customer_name || req.customer_id}${rejectionReason ? ` — Raison : ${rejectionReason}` : ''}`
      );
    }

    notifyListeners();
    return updatedReq;
  },

  adjustCustomerPoints: async (customerId: string, pointsDelta: number, reason?: string): Promise<Customer | undefined> => {
    const cleanReason = (reason || '').trim();
    if (!cleanReason) {
      throw new Error("Le motif de l'ajustement est obligatoire.");
    }
    const customer = memoryDb.customers.find(c => c.id === customerId);
    if (!customer) return;

    const currentPts = customer.points_fidelite || 0;
    const newPts = Math.max(0, currentPts + pointsDelta);

    await performMutation('update', 'customers', customerId, { points_fidelite: newPts });
    customer.points_fidelite = newPts;

    const actionText = pointsDelta >= 0 ? `+${pointsDelta} pts` : `${pointsDelta} pts`;
    dbEngine.logAction(
      'AJUSTEMENT_POINTS_FIDELITE',
      `Points de fidélité ajustés pour ${customer.prenom} ${customer.nom} (${actionText}, NOUVEAU SOLDE: ${newPts} pts). Motif: ${cleanReason}`
    );
    notifyListeners();
    return customer;
  },

  getRewardPointAdjustments: (): RewardPointAdjustment[] => {
    return [...(memoryDb.reward_point_adjustments || [])].sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );
  },

  getExpenses: (): any[] => {
    return [...(memoryDb.expenses || [])].sort((a, b) => {
      const dateDiff = new Date(b.expense_date || b.created_at || 0).getTime() - new Date(a.expense_date || a.created_at || 0).getTime();
      if (dateDiff !== 0) return dateDiff;
      return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
    });
  },

  createExpense: async (payload: {
    store_id?: string;
    category: string;
    label: string;
    description?: string;
    amount: number;
    payment_method?: string;
    expense_date?: string;
    reference?: string;
    status?: 'validee' | 'en_attente' | 'rejetee';
  }) => {
    const cleanLabel = String(payload?.label || '').trim();
    const numericAmount = Number(payload?.amount || 0);
    if (!cleanLabel) throw new Error('Le libellé de la dépense est obligatoire.');
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      throw new Error('Le montant de la dépense doit être strictement supérieur à 0.');
    }

    const user = memoryDb.current_user;
    const storeId =
      payload?.store_id && payload.store_id !== 'all'
        ? payload.store_id
        : user?.store_id && user.store_id !== 'all'
          ? user.store_id
          : 'store_central';
    const nowIso = new Date().toISOString();
    const todayDate = nowIso.slice(0, 10);
    const expId = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const newExpense = {
      id: expId,
      store_id: storeId,
      category: String(payload?.category || 'autres').trim() || 'autres',
      label: cleanLabel,
      description: String(payload?.description || '').trim() || null,
      amount: numericAmount,
      payment_method: String(payload?.payment_method || 'especes').trim() || 'especes',
      expense_date: payload?.expense_date || todayDate,
      status: payload?.status || 'validee',
      reference: String(payload?.reference || '').trim() || null,
      created_by_id: user?.id || 'admin',
      created_by_name: user ? `${user.prenom || ''} ${user.nom || ''}`.trim() : 'Administrateur',
      created_by_role: user?.role || 'super_admin',
      source: 'admin' as const,
      created_at: nowIso,
      updated_at: nowIso
    };

    await performMutation('insert', 'expenses', expId, newExpense);
    if (!memoryDb.expenses) memoryDb.expenses = [];
    memoryDb.expenses.unshift(newExpense as any);
    dbEngine.logAction(
      'CREATION_DEPENSE',
      `Dépense "${cleanLabel}" (${newExpense.category}) : ${Math.round(numericAmount)} FCFA [${newExpense.payment_method}]`
    );
    notifyListeners();
    return newExpense;
  },

  updateExpense: async (expenseId: string, patch: Record<string, any>) => {
    const cleanPatch = {
      ...patch,
      updated_at: new Date().toISOString()
    };
    await performMutation('update', 'expenses', expenseId, cleanPatch);
    const list = memoryDb.expenses || [];
    const idx = list.findIndex((e: any) => e.id === expenseId);
    if (idx !== -1) {
      list[idx] = { ...list[idx], ...cleanPatch };
    }
    dbEngine.logAction('MODIFICATION_DEPENSE', `Dépense ${expenseId} mise à jour`);
    notifyListeners();
    return idx !== -1 ? list[idx] : cleanPatch;
  },

  deleteExpense: async (expenseId: string, reason: string) => {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      throw new Error('Un motif de suppression est obligatoire.');
    }
    const existing = (memoryDb.expenses || []).find((e: any) => e.id === expenseId);
    const targetLabel = existing?.label || expenseId;
    await performMutation('delete', 'expenses', expenseId);
    memoryDb.expenses = (memoryDb.expenses || []).filter((e: any) => e.id !== expenseId);
    dbEngine.logAction(
      'SUPPRESSION_DEPENSE',
      `Dépense "${targetLabel}" (${expenseId}) supprimée — Motif : ${cleanReason}`
    );
    notifyListeners();
  },

  uploadExpenseReceipt: async (expenseId: string, file: File) => {
    assertAuthenticated();
    if (!file) throw new Error('Aucun fichier sélectionné.');

    const displayName = file.name || `facture_${Date.now()}`;
    const detectedMime = String(file.type || '').toLowerCase().trim();
    const extFromName = displayName.split('.').pop()?.toLowerCase() || '';
    let resolvedMime = '';
    if (detectedMime.startsWith('image/')) resolvedMime = detectedMime;
    else if (detectedMime === 'application/pdf') resolvedMime = 'application/pdf';
    else if (extFromName === 'pdf') resolvedMime = 'application/pdf';
    else if (['jpg', 'jpeg'].includes(extFromName)) resolvedMime = 'image/jpeg';
    else if (extFromName === 'png') resolvedMime = 'image/png';
    else if (extFromName === 'webp') resolvedMime = 'image/webp';
    else if (extFromName === 'heic') resolvedMime = 'image/heic';
    else if (extFromName === 'heif') resolvedMime = 'image/heif';

    if (!resolvedMime) {
      throw new Error('Format non supporté. Veuillez choisir une image (JPG, PNG, WEBP) ou un fichier PDF.');
    }
    if (file.size <= 0) {
      throw new Error('Le fichier sélectionné est vide.');
    }
    if (file.size > 10 * 1024 * 1024) {
      throw new Error('Le fichier dépasse la limite de 10 Mo.');
    }

    const fileExt =
      resolvedMime === 'application/pdf'
        ? 'pdf'
        : resolvedMime === 'image/png'
          ? 'png'
          : resolvedMime === 'image/webp'
            ? 'webp'
            : resolvedMime === 'image/heic'
              ? 'heic'
              : resolvedMime === 'image/heif'
                ? 'heif'
                : 'jpg';
    const safeBase = displayName
      .replace(/\.[^.]+$/, '')
      .replace(/[^A-Za-z0-9_-]/g, '_')
      .slice(0, 40) || 'facture';
    const storagePath = `${expenseId}/${Date.now()}_${safeBase}.${fileExt}`;

    const { error: uploadError } = await supabase.storage
      .from('expense-receipts')
      .upload(storagePath, file, {
        contentType: resolvedMime,
        upsert: true
      });

    if (uploadError) {
      if (String(uploadError.message || '').toLowerCase().includes('bucket not found')) {
        throw new Error("Bucket de stockage 'expense-receipts' introuvable. Exécutez la migration SQL schema_expense_receipt.sql.");
      }
      throw new Error(uploadError.message || 'Échec du téléversement de la facture.');
    }

    const { data: urlData } = supabase.storage.from('expense-receipts').getPublicUrl(storagePath);
    const publicUrl = urlData?.publicUrl || '';
    if (!publicUrl) {
      throw new Error("Impossible d'obtenir l'URL publique du justificatif.");
    }

    const patch = {
      receipt_url: publicUrl,
      receipt_name: displayName,
      receipt_mime_type: resolvedMime,
      updated_at: new Date().toISOString()
    };

    await performMutation('update', 'expenses', expenseId, patch);
    const list = memoryDb.expenses || [];
    const idx = list.findIndex((e: any) => e.id === expenseId);
    if (idx !== -1) {
      list[idx] = { ...list[idx], ...patch };
    }
    const label = idx !== -1 ? list[idx].label : expenseId;
    dbEngine.logAction(
      'TELEVERSEMENT_FACTURE_DEPENSE',
      `Facture "${displayName}" (${resolvedMime}) jointe à la dépense "${label}" (${expenseId})`
    );
    notifyListeners();
    return idx !== -1 ? list[idx] : { id: expenseId, ...patch };
  },

  deleteExpenseReceipt: async (expenseId: string) => {
    assertAuthenticated();
    const patch = {
      receipt_url: null,
      receipt_name: null,
      receipt_mime_type: null,
      updated_at: new Date().toISOString()
    };
    await performMutation('update', 'expenses', expenseId, patch);
    const list = memoryDb.expenses || [];
    const idx = list.findIndex((e: any) => e.id === expenseId);
    if (idx !== -1) {
      list[idx] = { ...list[idx], ...patch };
    }
    const label = idx !== -1 ? list[idx].label : expenseId;
    dbEngine.logAction(
      'SUPPRESSION_FACTURE_DEPENSE',
      `Facture retirée de la dépense "${label}" (${expenseId})`
    );
    notifyListeners();
    return idx !== -1 ? list[idx] : { id: expenseId, ...patch };
  },

  requestRewardPointAdjustment: async (
    customerId: string,
    pointsDelta: number,
    reason: string
  ): Promise<RewardPointAdjustment> => {
    const cleanReason = (reason || '').trim();
    if (!cleanReason) {
      throw new Error("Le motif de l'ajustement est obligatoire.");
    }
    if (!pointsDelta || Number.isNaN(pointsDelta) || pointsDelta === 0) {
      throw new Error("Veuillez saisir une variation de points non nulle.");
    }
    const customer = memoryDb.customers.find(c => c.id === customerId);
    if (!customer) {
      throw new Error("Client introuvable.");
    }

    const user = memoryDb.current_user;
    const storeId = customer.store_id || (user?.store_id && user.store_id !== 'all' ? user.store_id : 'store_central');
    const adjId = `rwd_adj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nowIso = new Date().toISOString();

    const newAdj: RewardPointAdjustment = {
      id: adjId,
      customer_id: customer.id,
      customer_name: `${customer.prenom || ''} ${customer.nom || ''}`.trim() || 'Client',
      store_id: storeId,
      points_delta: pointsDelta,
      reason: cleanReason,
      status: 'pending',
      requested_by_id: user?.id || 'admin',
      requested_by_name: user ? `${user.prenom || ''} ${user.nom || ''}`.trim() : 'Administrateur',
      requested_by_role: user?.role || 'super_admin',
      created_at: nowIso
    };

    try {
      await performMutation('insert', 'reward_point_adjustments', adjId, newAdj);
    } catch (err: any) {
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('reward_point_adjustments') || msg.includes('pgrst205') || msg.includes('schema cache') || msg.includes('does not exist')) {
        await performMutation('insert', 'activity_logs', adjId, {
          id: adjId,
          user_id: user?.id || 'admin',
          user_name: newAdj.requested_by_name,
          action: 'REWARD_ADJ_REQ',
          details: JSON.stringify(newAdj),
          timestamp: nowIso
        });
      } else {
        throw err;
      }
    }
    if (!memoryDb.reward_point_adjustments) memoryDb.reward_point_adjustments = [];
    memoryDb.reward_point_adjustments.unshift(newAdj);

    const sign = pointsDelta > 0 ? `+${pointsDelta}` : `${pointsDelta}`;
    dbEngine.logAction(
      'DEMANDE_AJUSTEMENT_POINTS',
      `Demande d'ajustement (${sign} pts) pour ${newAdj.customer_name} en attente de validation — Motif : ${cleanReason}`
    );
    notifyListeners();
    return newAdj;
  },

  validateRewardPointAdjustment: async (
    adjustmentId: string,
    action: 'approve' | 'reject',
    rejectionReason?: string
  ): Promise<RewardPointAdjustment> => {
    const user = memoryDb.current_user;
    const role = String(user?.role || '').toLowerCase();
    const allowedRoles = ['super_admin', 'manager', 'gestionnaire', 'gestionnaire_laverie'];
    if (!user || !allowedRoles.includes(role)) {
      throw new Error("Action refusée : seuls le Super Administrateur et le Gestionnaire de laverie peuvent valider cet ajustement.");
    }

    const list = memoryDb.reward_point_adjustments || [];
    const idx = list.findIndex(a => a.id === adjustmentId);
    if (idx === -1) throw new Error("Demande d'ajustement introuvable.");
    const adj = list[idx];
    if (adj.status !== 'pending') {
      throw new Error("Cette demande d'ajustement a déjà été traitée.");
    }

    if (role !== 'super_admin' && user.store_id && user.store_id !== 'all' && adj.store_id && user.store_id !== adj.store_id) {
      throw new Error("Action refusée : vous ne pouvez valider que les demandes de votre point de laverie.");
    }

    const nowIso = new Date().toISOString();
    const validatorName = `${user.prenom || ''} ${user.nom || ''}`.trim() || user.email || 'Admin';
    const nextStatus = action === 'approve' ? 'approved' : 'rejected';
    const patch: Partial<RewardPointAdjustment> = {
      status: nextStatus,
      validated_by_id: user.id,
      validated_by_name: validatorName,
      validated_by_role: user.role,
      validated_at: nowIso,
      ...(action === 'reject' && rejectionReason ? { rejection_reason: rejectionReason.trim() } : {})
    };

    try {
      await performMutation('update', 'reward_point_adjustments', adjustmentId, patch);
    } catch (err: any) {
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('reward_point_adjustments') || msg.includes('pgrst205') || msg.includes('schema cache') || msg.includes('does not exist')) {
        const decId = `dec_${adjustmentId}_${Date.now()}`;
        await performMutation('insert', 'activity_logs', decId, {
          id: decId,
          user_id: user.id,
          user_name: validatorName,
          action: 'REWARD_ADJ_DECISION',
          details: JSON.stringify({ id: adjustmentId, ...patch }),
          timestamp: nowIso
        });
      } else {
        throw err;
      }
    }
    const updatedAdj: RewardPointAdjustment = { ...adj, ...patch };
    list[idx] = updatedAdj;

    const sign = adj.points_delta > 0 ? `+${adj.points_delta}` : `${adj.points_delta}`;
    const customer = memoryDb.customers.find(c => c.id === adj.customer_id);
    const targetStoreId = adj.store_id || customer?.store_id || 'store_central';

    if (action === 'approve') {
      let newPts = Math.max(0, adj.points_delta);
      if (customer) {
        newPts = Math.max(0, (customer.points_fidelite || 0) + adj.points_delta);
        await performMutation('update', 'customers', customer.id, { points_fidelite: newPts });
        customer.points_fidelite = newPts;
      }

      dbEngine.logAction(
        'VALIDATION_AJUSTEMENT_POINTS',
        `Ajustement validé (${sign} pts → ${newPts} pts) pour ${adj.customer_name || adj.customer_id} par ${validatorName} — Motif : ${adj.reason}`
      );

      // Notification aux appareils des utilisateurs du point de laverie concerné
      if (supabase) {
        const notifId = `notif_rwd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const notifPayload = {
          id: notifId,
          order_id: adj.id,
          store_id: targetStoreId,
          type_action: 'REWARD_ADJUSTMENT_APPROVED',
          titre: '🎁 Ajustement de points validé',
          message: `${adj.customer_name || 'Client'} (${sign} pts → ${newPts} pts). Validé par ${validatorName}. Motif : ${adj.reason}`,
          metadata: {
            customer_id: adj.customer_id,
            adjustment_id: adj.id,
            points_delta: adj.points_delta,
            new_points: newPts
          }
        };
        try {
          await supabase.from('order_notifications').insert(notifPayload);
          await supabase.functions.invoke('send-push-notification', {
            body: {
              type: 'INSERT',
              table: 'order_notifications',
              record: notifPayload
            }
          });
        } catch (pushErr) {
          console.warn('[KLIN UP DB] Notification point de laverie partielle:', pushErr);
        }
      }
    } else {
      dbEngine.logAction(
        'REJET_AJUSTEMENT_POINTS',
        `Ajustement refusé (${sign} pts) pour ${adj.customer_name || adj.customer_id} par ${validatorName}${rejectionReason ? ` — Raison : ${rejectionReason}` : ''}`
      );
    }

    notifyListeners();
    return updatedAdj;
  },

  redeemCustomerReward: async (customerId: string, rewardId: string, rewardTitle: string, pointsCost: number): Promise<Customer | undefined> => {
    const customer = memoryDb.customers.find(c => c.id === customerId);
    if (!customer) return;

    const currentPts = customer.points_fidelite || 0;
    if (currentPts < pointsCost) {
      throw new Error(`Solde de points insuffisant (${currentPts} pts vs ${pointsCost} pts requis).`);
    }

    const newPts = currentPts - pointsCost;

    const catalogItem = (memoryDb.catalog || []).find((item: any) => item.id === rewardId);
    let discountAmount = Number(catalogItem?.discount_amount || catalogItem?.discountAmount || 0);
    if (!discountAmount) {
      const match = (rewardTitle || '').match(/(\d[\d\s]*)\s*FCFA/i);
      if (match) {
        discountAmount = parseInt(match[1].replace(/\s/g, ''), 10) || 0;
      }
    }

    const voucher = {
      id: 'vch_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      reward_id: rewardId,
      title: rewardTitle,
      cost: pointsCost,
      discount_amount: discountAmount,
      icon_name: catalogItem?.service || 'Gift',
      description: catalogItem?.description || `Récompense ${rewardTitle}`,
      created_at: new Date().toISOString(),
      status: 'available'
    };

    if (!Array.isArray((customer as any).rewards)) {
      (customer as any).rewards = [];
    }
    (customer as any).rewards.push(voucher);

    await performMutation('update', 'customers', customerId, {
      points_fidelite: newPts,
      rewards: (customer as any).rewards
    });
    customer.points_fidelite = newPts;

    dbEngine.logAction(
      'UTILISATION_RECOMPENSE',
      `Récompense '${rewardTitle}' débloquée pour ${customer.prenom} ${customer.nom} (-${pointsCost} pts, NOUVEAU SOLDE: ${newPts} pts)`
    );
    notifyListeners();
    return customer;
  },

  markCustomerRewardUsed: async (customerId: string, rewardVoucherId: string, orderId?: string): Promise<void> => {
    const customer = memoryDb.customers.find(c => c.id === customerId);
    if (!customer || !Array.isArray((customer as any).rewards)) return;
    const voucher = (customer as any).rewards.find((r: any) => r.id === rewardVoucherId || r.reward_id === rewardVoucherId);
    if (voucher) {
      voucher.status = 'used';
      voucher.used_at = new Date().toISOString();
      voucher.used_order_id = orderId;
      await performMutation('update', 'customers', customerId, { rewards: (customer as any).rewards });
      notifyListeners();
    }
  },

  // ── Orders ──

  createOrder: async (orderData: Partial<Order>): Promise<Order> => {
    const currentUser = dbEngine.getCurrentUser();
    const currentStoreId = (orderData.store_id && orderData.store_id !== 'all' && orderData.store_id !== 'GLOBAL')
      ? orderData.store_id
      : ((memoryDb.selected_store_id && memoryDb.selected_store_id !== 'all' && memoryDb.selected_store_id !== 'GLOBAL' ? memoryDb.selected_store_id : null) ||
        (currentUser && currentUser.store_id && currentUser.store_id !== 'all' && currentUser.store_id !== 'GLOBAL' ? currentUser.store_id : null));

    if (!currentStoreId || currentStoreId === 'all' || currentStoreId === 'GLOBAL') {
      throw new Error("Un point de laverie valide et non global est obligatoire pour créer une commande.");
    }

    const basePriceBeforeRemise = Number(orderData.prix_base_avant_remise || orderData.prix_total || orderData.total || 0);
    let discountAmount = Number(orderData.remise_montant || 0);
    let discountPercent = Number(orderData.remise_pourcentage || 0);

    if (!discountAmount && discountPercent > 0 && discountPercent <= 100 && basePriceBeforeRemise > 0) {
      discountAmount = Math.round(basePriceBeforeRemise * (discountPercent / 100));
    }
    if (!discountPercent && discountAmount > 0 && basePriceBeforeRemise > 0) {
      discountPercent = Math.round((discountAmount / basePriceBeforeRemise) * 100);
    }

    let deliveryFee = Number(orderData.frais_livraison || (orderData as any).delivery_fee || 0);
    const pickupFee = Number(orderData.frais_recuperation || (orderData as any).pickup_fee || 0);
    const itemsList = orderData.items || (orderData as any).articles || [];
    const totalClothes = itemsList.reduce((sum: number, it: any) => sum + Number(it.quantite || it.quantity || 1), 0);

    const customer = memoryDb.customers.find(c => c.id === orderData.customer_id);
    const isImmediateSub = !!(orderData as any).subscribe_plan_id;
    const isSubOrder = !!(orderData as any).pay_with_subscription ||
      orderData.mode_reglement === 'abonnement' ||
      !!(orderData as any).is_subscription_order ||
      isImmediateSub;

    let calculatedTotal = 0;
    let clearSubOnExhaustion = false;
    let subDetails: any = {
      ...(orderData.subscription_details || {}),
      remise_pourcentage: discountPercent,
      remise_montant: discountAmount,
      prix_base_avant_remise: basePriceBeforeRemise
    };

    if (isSubOrder && !isImmediateSub && (customer as any)?.active_subscription) {
      // Commande couverte par un forfait existant : les vêtements sont déjà réglés
      const sub = (customer as any).active_subscription;
      const prevRemaining = Number(sub.remaining_clothes || 0);
      if (prevRemaining <= 0 || sub.statut === 'epuise') {
        throw new Error("Cet abonnement est épuisé (0 vêtement restant). Veuillez souscrire un nouvel abonnement ou choisir un autre mode de règlement.");
      }
      const excessMode = (orderData as any).excess_mode;
      const excessAmount = Number((orderData as any).excess_amount || 0);
      const isCashExcess = prevRemaining < totalClothes && excessMode === 'cash';

      const prevSubExhausted = (orderData as any).previous_sub_exhausted;
      const prevSubCovered = Math.max(0, Number(prevSubExhausted?.covered_clothes || 0));
      const clothesToDeduct = prevSubCovered > 0 ? Math.max(0, totalClothes - prevSubCovered) : totalClothes;

      if (prevRemaining < clothesToDeduct && !isCashExcess) {
        throw new Error(`Solde d'abonnement insuffisant. Requis : ${clothesToDeduct} vêtements, Disponible : ${prevRemaining} vêtements.`);
      }

      const clothesCoveredBySub = isCashExcess ? prevRemaining : clothesToDeduct;
      const excessClothes = isCashExcess ? (clothesToDeduct - prevRemaining) : 0;

      sub.remaining_clothes = Math.max(0, prevRemaining - clothesCoveredBySub);
      sub.clothes_washed = (Number(sub.clothes_washed || 0) + clothesCoveredBySub);
      const isNowExhausted = sub.remaining_clothes <= 0;
      if (isNowExhausted && customer) {
        clearSubOnExhaustion = true;
        delete (customer as any).active_subscription;
        dbEngine.logAction(
          'ABONNEMENT_EPUISE',
          `Abonnement ${sub.name} de ${customer.prenom || ''} ${customer.nom || ''} épuisé (0/${sub.total_clothes} vêt. restants) — retiré du profil.`
        );
      }

      // Seuls les frais de livraison / récupération (et l'excès éventuel) sont dus en numéraire
      const hasFreeDelivery = dbEngine.isCustomerFreeDeliverySubscription(customer);
      if (hasFreeDelivery) {
        deliveryFee = 0;
      }
      calculatedTotal = (isCashExcess ? Math.max(0, excessAmount - discountAmount) : 0) + deliveryFee + pickupFee;
      subDetails = {
        ...subDetails,
        name: sub.name,
        total_clothes: sub.total_clothes,
        previous_balance: prevRemaining,
        new_balance: sub.remaining_clothes,
        clothes_deducted: clothesCoveredBySub,
        livraison_gratuite: hasFreeDelivery,
        ...(prevSubCovered > 0 ? {
          previous_subscription_exhausted: prevSubExhausted
        } : {}),
        ...(isCashExcess ? {
          excess_mode: 'cash',
          excess_clothes: excessClothes,
          excess_amount: excessAmount
        } : {})
      };
    } else if (isImmediateSub) {
      // Nouvelle souscription immédiate
      const subscribedPlan = memoryDb.catalog.find(c => c.id === (orderData as any).subscribe_plan_id);
      const hasFreeDelivery = !!(subscribedPlan as any)?.livraison_gratuite;
      if (hasFreeDelivery) {
        deliveryFee = 0;
      }
      const planTotalClothes = Number(subscribedPlan?.nombre_vetements || 25);
      const newRemaining = Math.max(0, planTotalClothes - totalClothes);
      const newSub = {
        catalog_item_id: subscribedPlan?.id || 'sub_immediate',
        name: subscribedPlan?.article || 'Abonnement',
        total_clothes: planTotalClothes,
        remaining_clothes: newRemaining,
        clothes_washed: totalClothes,
        livraison_gratuite: hasFreeDelivery,
        subscribed_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + (Number(subscribedPlan?.duree_jours) || 30) * 86400000).toISOString()
      };
      if (customer) {
        (customer as any).active_subscription = newSub;
      }
      calculatedTotal = (subscribedPlan ? Number(subscribedPlan.prix || 0) : 0) + deliveryFee + pickupFee;
      subDetails = {
        ...subDetails,
        name: newSub.name,
        total_clothes: newSub.total_clothes,
        previous_balance: planTotalClothes,
        new_balance: newRemaining,
        clothes_deducted: totalClothes,
        livraison_gratuite: hasFreeDelivery,
        immediate_subscription: {
          id: subscribedPlan?.id,
          name: subscribedPlan?.article,
          prix: subscribedPlan?.prix,
          livraison_gratuite: hasFreeDelivery
        }
      };
    } else {
      const passedTotal = Number(orderData.prix_total || orderData.total || 0);
      calculatedTotal = passedTotal > 0 ? passedTotal : Math.max(0, basePriceBeforeRemise - discountAmount) + deliveryFee + pickupFee;
    }

    // Logique d'ID de commande strictement séquentielle et incrémentale (ID = N + 1)
    let finalOrderId = '';
    if (orderData.id && /^\d+$/.test(String(orderData.id).trim())) {
      finalOrderId = String(orderData.id).trim();
    } else {
      let maxNum = 0;
      // 1. Scanner memoryDb.orders pour trouver le plus grand ID numérique existant
      (memoryDb.orders || []).forEach(o => {
        if (!o || !o.id) return;
        const strId = String(o.id).trim();
        if (/^\d+$/.test(strId)) {
          const n = parseInt(strId, 10);
          if (!isNaN(n) && n > maxNum) maxNum = n;
        }
      });
      // 2. ID incrémental suivant l'ordre de création (ID = N + 1)
      finalOrderId = String(maxNum + 1);
    }

    // L'identifiant de marquage est strictement harmonisé sur l'ID numérique de commande
    const finalMarquage = finalOrderId;

    const newOrder: Order = {
      id: finalOrderId,
      customer_id: orderData.customer_id || '',
      statut: orderData.statut || 'en_attente',
      type_article: orderData.type_article || (itemsList[0] ? itemsList[0].article : 'Divers'),
      type_service: orderData.type_service || (itemsList[0] ? itemsList[0].service : 'lavage_simple'),
      niveau_urgence: orderData.niveau_urgence || 'Normal',
      mode_reglement: isSubOrder ? (isImmediateSub ? (orderData.mode_reglement || 'especes') : 'abonnement') : (orderData.mode_reglement || 'especes'),
      avance_payee: isSubOrder && !isImmediateSub && (deliveryFee + pickupFee === 0) && (orderData as any).excess_mode !== 'cash' ? 0 : Number(orderData.avance_payee || orderData.avance || 0),
      prix_total: calculatedTotal,
      total: calculatedTotal,
      remise_pourcentage: discountPercent,
      remise_montant: discountAmount,
      frais_livraison: deliveryFee,
      frais_recuperation: pickupFee,
      prix_base_avant_remise: basePriceBeforeRemise,
      reference_paiement: orderData.reference_paiement || (orderData as any).momo_ref || null,
      reference_momo: (orderData as any).reference_momo || orderData.reference_paiement || (orderData as any).momo_ref || null,
      operateur_momo: orderData.operateur_momo || null,
      distance_km: Number(orderData.distance_km || 0),
      with_pickup: !!orderData.with_pickup,
      livraison_domicile: !!(orderData.livraison_domicile || (orderData as any).with_delivery || deliveryFee > 0),
      with_delivery: !!(orderData.livraison_domicile || (orderData as any).with_delivery || deliveryFee > 0),
      livraison_gratuite: !!(orderData as any).livraison_gratuite,
      identifiant_unique_marquage: finalMarquage,
      created_at: new Date().toISOString(),
      due_date: orderData.due_date || new Date(Date.now() + 48 * 3600000).toISOString(),
      acompte_paid_at: (orderData.avance_payee || orderData.avance) ? new Date().toISOString() : null,
      solde_paid_at: calculatedTotal <= Number(orderData.avance_payee || orderData.avance || 0) ? new Date().toISOString() : null,
      items: itemsList,
      articles: itemsList,
      is_subscription_order: isSubOrder,
      pay_with_subscription: !!(orderData as any).pay_with_subscription || (isSubOrder && !isImmediateSub),
      subscribe_plan_id: (orderData as any).subscribe_plan_id || null,
      created_by_id: currentUser ? currentUser.id : null,
      created_by_name: currentUser ? `${currentUser.prenom} ${currentUser.nom}` : null,
      store_id: currentStoreId,
      subscription_details: subDetails
    };

    if (customer) {
      const unpaidBalance = Math.max(0, newOrder.prix_total - newOrder.avance_payee);
      if (unpaidBalance > 0) {
        customer.solde_dette = Math.max(0, Number(customer.solde_dette || 0) + unpaidBalance);
      }

      const sysSettings = dbEngine.getSettings();
      const fidelityActive = sysSettings.fidelity_active ?? true;
      const spendPerPoint = Number(sysSettings.fidelity_spend_per_point) || 1000;
      if (fidelityActive && newOrder.avance_payee > 0) {
        const earnedPoints = Math.floor(newOrder.avance_payee / spendPerPoint);
        if (earnedPoints > 0) {
          customer.points_fidelite = (Number(customer.points_fidelite) || 0) + earnedPoints;
        }
      }

      const customerUpdatePayload: any = {
        solde_dette: customer.solde_dette,
        points_fidelite: customer.points_fidelite
      };
      if (clearSubOnExhaustion) {
        customerUpdatePayload.active_subscription = null;
      } else if ((customer as any).active_subscription) {
        customerUpdatePayload.active_subscription = (customer as any).active_subscription;
      }

      await performMutation('update', 'customers', customer.id, customerUpdatePayload)
        .catch(e => console.warn('[DB] Customer update error on createOrder:', e));
    }

    // Mise à jour optimiste de l'UI
    memoryDb.orders.unshift(newOrder);
    notifyListeners();

    try {
      await performMutation('insert', 'orders', newOrder.id, newOrder);
      dbEngine.logAction('CREATION_COMMANDE', `Commande créée : ${newOrder.identifiant_unique_marquage} (${newOrder.prix_total} FCFA)`);
    } catch (e) {
      // Rollback en cas d'erreur
      const idx = memoryDb.orders.findIndex(o => o.id === newOrder.id);
      if (idx !== -1) memoryDb.orders.splice(idx, 1);
      notifyListeners();
      throw e;
    }

    return newOrder;
  },

  isCustomerFreeDeliverySubscription: (customer: any): boolean => {
    const sub = customer?.active_subscription;
    if (!sub) return false;
    if (sub.livraison_gratuite) return true;
    const plan = memoryDb.catalog.find(c =>
      (sub.catalog_item_id && c.id === sub.catalog_item_id) ||
      (sub.name && c.article?.toLowerCase() === String(sub.name).toLowerCase() && (c.categorie === 'abonnement' || c.service === 'abonnement'))
    );
    return !!(plan as any)?.livraison_gratuite;
  },

  hasFreeDeliverySubscription: (order: any): boolean => {
    if (!order) return false;
    if (order.livraison_gratuite || order.subscription_details?.livraison_gratuite) return true;
    if ((order.livraison_domicile || order.with_delivery || order.subscription_details?.livraison_domicile) && Number(order.frais_livraison || 0) <= 0) {
      return true;
    }
    const isSub = !!order.is_subscription_order || order.mode_reglement === 'abonnement' || !!order.pay_with_subscription;
    if (!isSub) return false;
    if (order.subscription_details?.livraison_gratuite || order.subscription_details?.immediate_subscription?.livraison_gratuite) {
      return true;
    }
    const customer = memoryDb.customers.find(c => c.id === order.customer_id);
    if (dbEngine.isCustomerFreeDeliverySubscription(customer)) return true;
    const planName = order.subscription_details?.name || order.subscription_details?.plan_name;
    if (planName) {
      const plan = memoryDb.catalog.find(c =>
        c.article?.toLowerCase() === String(planName).toLowerCase() && (c.categorie === 'abonnement' || c.service === 'abonnement')
      );
      if ((plan as any)?.livraison_gratuite) return true;
    }
    return false;
  },

  getTrackingSessions: (activeOnly: boolean = true) => {
    const list = memoryDb.order_tracking_sessions || [];
    const filtered = activeOnly ? list.filter((s: any) => s.is_active !== false) : [...list];
    return filtered.map((s: any) => {
      if (s.dest_latitude != null && s.dest_longitude != null) return s;
      const order = memoryDb.orders.find((o: any) => String(o.id) === String(s.order_id));
      const store = memoryDb.stores.find((st: any) => st.id === (s.store_id || order?.store_id)) || memoryDb.stores[0];
      const customer = order?.customer_id ? memoryDb.customers.find((c: any) => c.id === order.customer_id) : null;
      if (s.mission_type === 'depot_laverie') {
        return {
          ...s,
          dest_latitude: store?.latitude ?? 6.3703,
          dest_longitude: store?.longitude ?? 2.3912,
          dest_label: s.dest_label || store?.nom || 'Point de laverie'
        };
      }
      let lat = customer?.latitude != null ? Number(customer.latitude) : null;
      let lng = customer?.longitude != null ? Number(customer.longitude) : null;
      if ((lat == null || lng == null || isNaN(lat) || isNaN(lng)) && customer?.coordonnees_livraison) {
        const parts = String(customer.coordonnees_livraison).split(',');
        if (parts.length >= 2) {
          const pLat = parseFloat(parts[0]);
          const pLng = parseFloat(parts[1]);
          if (!isNaN(pLat) && !isNaN(pLng)) { lat = pLat; lng = pLng; }
        }
      }
      return {
        ...s,
        dest_latitude: lat,
        dest_longitude: lng,
        dest_label: s.dest_label || customer?.adresse || (customer ? `${customer.prenom || ''} ${customer.nom || ''}`.trim() : 'Adresse client')
      };
    });
  },

  refreshTrackingSessionsFromDb: async () => {
    if (!supabase) return dbEngine.getTrackingSessions(true);
    try {
      const { data, error } = await supabase
        .from('order_tracking_sessions')
        .select('*')
        .eq('is_active', true)
        .order('updated_at', { ascending: false });
      if (!error && Array.isArray(data)) {
        memoryDb.order_tracking_sessions = data;
        notifyListeners();
      }
    } catch (_) {
      // Fallback silencieux
    }
    return dbEngine.getTrackingSessions(true);
  },

  stopTrackingSession: async (orderId: string) => {
    const sOrderId = String(orderId);
    const nowIso = new Date().toISOString();
    memoryDb.order_tracking_sessions = (memoryDb.order_tracking_sessions || []).map((s: any) =>
      String(s.order_id) === sOrderId ? { ...s, is_active: false, ended_at: nowIso, updated_at: nowIso } : s
    );
    notifyListeners();
    try {
      await performMutation('update', 'order_tracking_sessions', `trk_${sOrderId}`, {
        is_active: false,
        ended_at: nowIso,
        updated_at: nowIso
      });
    } catch (e) {
      // Silencieux si aucune session active
    }
  },

  deliverOrderWithPayment: async (
    orderId: string,
    amountPaid: number,
    paymentMethod: string,
    finalStatus: string = 'restitue',
    referencePaiement: string | null = null,
    operateurMomo: string | null = null
  ): Promise<Order | undefined> => {
    const sOrderId = String(orderId);
    const order = memoryDb.orders.find(o => String(o.id) === sOrderId);
    if (!order) return;

    const normalizedFinalStatus = (finalStatus === 'livre' ? 'restitue' : finalStatus) as OrderStatus;
    const customer = memoryDb.customers.find(c => c.id === order.customer_id);

    const totalVal = Number(order.prix_total || 0);
    const avanceVal = Number(order.avance_payee || 0);
    const cleanAmountPaid = isNaN(Number(amountPaid)) ? Math.max(0, totalVal - avanceVal) : Math.max(0, Number(amountPaid));

    const isSubscription = !!(order as any).is_subscription_order || order.mode_reglement === 'abonnement' || !!(order as any).pay_with_subscription;
    const baseRemaining = isSubscription ? 0 : Math.max(0, totalVal - avanceVal);
    const deliveryFeeRequired =
      normalizedFinalStatus === 'restitue' &&
      ['a_livrer', 'en_cours_livraison'].includes(order.statut) &&
      !order.livraison_domicile &&
      !(order as any).with_delivery &&
      Number(order.frais_livraison || 0) <= 0 &&
      !dbEngine.hasFreeDeliverySubscription(order);
    const deliveryFeeAdded = deliveryFeeRequired ? Math.max(0, cleanAmountPaid - baseRemaining) : 0;

    if (deliveryFeeRequired) {
      order.prix_total = totalVal + deliveryFeeAdded;
      order.frais_livraison = Number(order.frais_livraison || 0) + deliveryFeeAdded;
      order.livraison_domicile = true;
    }

    order.statut = normalizedFinalStatus;
    order.mode_reglement = paymentMethod || order.mode_reglement || 'especes';
    order.avance_payee = avanceVal + cleanAmountPaid;
    order.solde_paid_at = new Date().toISOString();
    if (referencePaiement) (order as any).reference_momo = referencePaiement;
    if (operateurMomo) (order as any).operateur_momo = operateurMomo;

    if (customer && cleanAmountPaid > 0) {
      const currentDette = Number(customer.solde_dette) || 0;
      customer.solde_dette = Math.max(0, currentDette - cleanAmountPaid);

      const sysSettings = dbEngine.getSettings();
      const fidelityActive = sysSettings.fidelity_active ?? true;
      const spendPerPoint = Number(sysSettings.fidelity_spend_per_point) || 1000;
      if (fidelityActive) {
        const earnedPoints = Math.floor(cleanAmountPaid / spendPerPoint);
        if (earnedPoints > 0) {
          customer.points_fidelite = (Number(customer.points_fidelite) || 0) + earnedPoints;
        }
      }

      await performMutation('update', 'customers', customer.id, {
        solde_dette: customer.solde_dette,
        points_fidelite: customer.points_fidelite
      }).catch(e => console.warn('[DB] Customer update error on deliverOrderWithPayment:', e));
    }

    // Optimistic UI update
    notifyListeners();

    try {
      const orderUpdatePayload: Record<string, any> = {
        statut: order.statut,
        mode_reglement: order.mode_reglement,
        avance_payee: order.avance_payee,
        solde_paid_at: order.solde_paid_at
      };
      if (deliveryFeeRequired) {
        orderUpdatePayload.prix_total = order.prix_total;
        orderUpdatePayload.frais_livraison = order.frais_livraison;
      }
      await performMutation('update', 'orders', orderId, orderUpdatePayload);
      if (['restitue', 'annule', 'a_livrer', 'a_recuperer'].includes(order.statut)) {
        dbEngine.stopTrackingSession(orderId);
      }
      dbEngine.logAction('PAIEMENT_FINAL', `Livraison commande ${order.identifiant_unique_marquage || order.id}. Règlement solde: ${cleanAmountPaid} FCFA`);
    } catch (e) {
      console.warn('[DB] performMutation error on deliverOrderWithPayment:', e);
      // NOTE: Rollback should be implemented here in a production environment
    }
    return order;
  },

  updateOrderStatus: async (orderId: string, newStatus: OrderStatus): Promise<Order | undefined> => {
    const sOrderId = String(orderId);
    const order = memoryDb.orders.find(o => String(o.id) === sOrderId);
    if (!order) return;
    const oldStatus = order.statut;
    const normalized = normalizeOrderStatus(newStatus);
    order.statut = normalized;

    // Optimistic update
    notifyListeners();

    try {
      await performMutation('update', 'orders', sOrderId, { statut: normalized });
      if (['en_cours_lavage', 'lavage_cours', 'en_cours_repassage', 'repassage_cours', 'pret', 'a_livrer', 'a_recuperer', 'restitue', 'annule'].includes(normalized)) {
        dbEngine.stopTrackingSession(sOrderId);
      }
      dbEngine.logAction('MISE_A_JOUR_STATUT', `Commande ${order.identifiant_unique_marquage || order.id} passée de '${oldStatus}' à '${normalized}'`);
    } catch (e) {
      order.statut = oldStatus;
      notifyListeners();
      console.warn('[DB] performMutation error on updateOrderStatus:', e);
    }
    return order;
  },

  validateOrderByCashier: async (orderId: string): Promise<Order | undefined> => {
    const sOrderId = String(orderId);
    const order = memoryDb.orders.find(o => String(o.id) === sOrderId);
    if (!order) throw new Error('Commande non trouvée');

    const currentUser = dbEngine.getCurrentUser();
    const nowStr = new Date().toISOString();
    const oldStatus = order.statut;
    const oldValidee = (order as any).validee_par_caisse;

    order.statut = 'en_attente';
    (order as any).validee_par_caisse = true;
    (order as any).validated_by_id = currentUser ? currentUser.id : null;
    (order as any).validated_by_name = currentUser ? `${currentUser.prenom || ''} ${currentUser.nom || ''}`.trim() : 'Admin Caisse';
    (order as any).validated_at = nowStr;

    notifyListeners();

    try {
      await performMutation('update', 'orders', orderId, {
        statut: 'en_attente',
        validee_par_caisse: true,
        validated_by_id: (order as any).validated_by_id,
        validated_by_name: (order as any).validated_by_name,
        validated_at: (order as any).validated_at
      });
      dbEngine.logAction('VALIDATION_COMMANDE', `Commande ${order.identifiant_unique_marquage || order.id} validée par la caisse (${(order as any).validated_by_name})`);
    } catch (e) {
      order.statut = oldStatus;
      (order as any).validee_par_caisse = oldValidee;
      notifyListeners();
      console.warn('[DB] performMutation error on validateOrderByCashier:', e);
      throw e;
    }
    return order;
  },

  cancelOrder: async (orderId: string, reason: string = ''): Promise<Order | undefined> => {
    const sOrderId = String(orderId);
    const order = memoryDb.orders.find(o => String(o.id) === sOrderId);
    if (!order) return;

    const oldStatus = order.statut;
    const oldMotif = order.motif_annulation;

    order.statut = 'annule';
    order.motif_annulation = reason.trim();

    const customer = memoryDb.customers.find(c => c.id === order.customer_id);
    const oldCustomerDebt = customer ? Number(customer.solde_dette || 0) : null;
    const oldRemainingClothes = (customer as any)?.active_subscription ? Number((customer as any).active_subscription.remaining_clothes) : null;
    const oldClothesWashed = (customer as any)?.active_subscription ? Number((customer as any).active_subscription.clothes_washed || 0) : null;

    // Réconciliation financière : déduire le reliquat impayé de la commande annulée
    const unpaid = Math.max(0, Number(order.prix_total || 0) - Number(order.avance_payee || 0));
    if (unpaid > 0 && customer) {
      customer.solde_dette = Math.max(0, Number(customer.solde_dette || 0) - unpaid);
    }

    // Réconciliation abonnement : restituer le quota de vêtements si payé par abonnement
    const isSubOrder = (order as any).pay_with_subscription ||
      order.mode_reglement === 'abonnement' ||
      (order as any).is_subscription_order;
    if (isSubOrder && (customer as any)?.active_subscription) {
      const clothesCount = Number(order.subscription_details?.clothes_deducted) ||
        (order.articles || order.items || []).reduce((sum: number, it: any) => sum + Number(it.quantite || it.quantity || 1), 0);
      const sub = (customer as any).active_subscription;
      sub.remaining_clothes = Math.min(Number(sub.total_clothes || 0), Number(sub.remaining_clothes || 0) + clothesCount);
      sub.clothes_washed = Math.max(0, Number(sub.clothes_washed || 0) - clothesCount);
    }

    notifyListeners();

    try {
      await performMutation('update', 'orders', sOrderId, { statut: 'annule', motif_annulation: reason.trim() });
      if (customer && (unpaid > 0 || isSubOrder)) {
        const custPayload: any = { solde_dette: customer.solde_dette };
        if ((customer as any).active_subscription) {
          custPayload.active_subscription = (customer as any).active_subscription;
        }
        await performMutation('update', 'customers', customer.id, custPayload)
          .catch(e => console.warn('[DB] Customer reconciliation error on cancelOrder:', e));
      }
      dbEngine.logAction('ANNULATION_COMMANDE', `Commande ${order.identifiant_unique_marquage || order.id} annulée. Motif : ${reason}`);
    } catch (e) {
      order.statut = oldStatus;
      order.motif_annulation = oldMotif;
      if (customer && oldCustomerDebt !== null) {
        customer.solde_dette = oldCustomerDebt;
      }
      if (customer && (customer as any)?.active_subscription) {
        if (oldRemainingClothes !== null) {
          (customer as any).active_subscription.remaining_clothes = oldRemainingClothes;
        }
        if (oldClothesWashed !== null) {
          (customer as any).active_subscription.clothes_washed = oldClothesWashed;
        }
      }
      notifyListeners();
      console.warn('[DB] performMutation error on cancelOrder:', e);
      throw e;
    }
    return order;
  },

  updateOrderStore: async (orderId: string, newStoreId: string): Promise<Order | undefined> => {
    const sOrderId = String(orderId);
    const order = memoryDb.orders.find(o => String(o.id) === sOrderId);
    if (!order) return;
    const oldStoreId = order.store_id;

    order.store_id = newStoreId;
    notifyListeners();

    try {
      await performMutation('update', 'orders', sOrderId, { store_id: newStoreId });
      const store = memoryDb.stores?.find(s => s.id === newStoreId || s.code === newStoreId);
      const storeName = store ? store.nom : newStoreId;
      dbEngine.logAction('RATTACHEMENT_COMMANDE', `Commande ${order.identifiant_unique_marquage || order.id} rattachée au point : ${storeName}`);
    } catch (e) {
      order.store_id = oldStoreId;
      notifyListeners();
      console.warn('[DB] performMutation error on updateOrderStore:', e);
    }
    return order;
  },

  deleteOrder: async (orderId: string): Promise<boolean> => {
    const sOrderId = String(orderId);
    const idx = memoryDb.orders.findIndex(o => String(o.id) === sOrderId);
    if (idx === -1) return false;
    const order = memoryDb.orders[idx];
    memoryDb.orders.splice(idx, 1);
    notifyListeners();

    try {
      await performMutation('delete', 'orders', sOrderId);
      dbEngine.logAction('SUPPRESSION_COMMANDE', `Commande supprimée : ${order.identifiant_unique_marquage || order.id}`);
    } catch (e) {
      memoryDb.orders.splice(idx, 0, order);
      notifyListeners();
      console.warn('[DB] performMutation error on deleteOrder:', e);
      return false;
    }
    return true;
  },

  // ── Catalog ──

  addCatalogItem: async (
    itemDataOrArticle: Partial<CatalogItem> | string,
    service?: string,
    prix?: number,
    categorie?: 'individuel' | 'abonnement' | 'exclusif',
    description?: string,
    prix_urgent?: number | null,
    nombre_vetements?: number,
    ramassage?: boolean,
    nombre_ramassages?: number,
    ramassage_gratuit?: boolean,
    livraison_gratuite?: boolean,
    store_id?: string | null
  ): Promise<CatalogItem> => {
    let itemData: Partial<CatalogItem>;
    if (typeof itemDataOrArticle === 'string') {
      const cat = categorie || (service === 'abonnement' ? 'abonnement' : 'individuel');
      itemData = {
        article: itemDataOrArticle,
        service: service || 'lavage_simple',
        prix: Number(prix || 0),
        prix_urgent: (prix_urgent !== undefined && prix_urgent !== null && prix_urgent !== '' && !isNaN(Number(prix_urgent)) && Number(prix_urgent) > 0) ? Number(prix_urgent) : null,
        categorie: cat,
        description: description || '',
        store_id: store_id !== undefined ? store_id : (memoryDb.selected_store_id !== 'all' && memoryDb.selected_store_id !== 'GLOBAL' ? memoryDb.selected_store_id : null)
      };
    } else {
      itemData = itemDataOrArticle || {};
      if (!itemData.categorie) {
        itemData.categorie = itemData.service === 'abonnement' ? 'abonnement' : 'individuel';
      }
    }

    const effectiveStoreId = itemData.store_id !== undefined
      ? itemData.store_id
      : (memoryDb.selected_store_id !== 'all' && memoryDb.selected_store_id !== 'GLOBAL' ? memoryDb.selected_store_id : null);

    if (!effectiveStoreId || effectiveStoreId === 'all' || effectiveStoreId === 'GLOBAL') {
      throw new Error("Un point de laverie valide et non global est obligatoire pour créer un article de catalogue.");
    }

    const calculatedCat = itemData.categorie || (itemData.service === 'abonnement' ? 'abonnement' : 'individuel');
    const rawPrixUrgent = itemData.prix_urgent !== undefined ? itemData.prix_urgent : prix_urgent;
    const calculatedPrixUrgent = (rawPrixUrgent !== undefined && rawPrixUrgent !== null && (rawPrixUrgent as any) !== '' && !isNaN(Number(rawPrixUrgent)) && Number(rawPrixUrgent) > 0)
      ? Number(rawPrixUrgent)
      : null;

    // Standard fonctionnel d'ID purement numérique
    let finalId = '';
    if (itemData.id && String(itemData.id).trim()) {
      const rawIdStr = String(itemData.id).trim();
      const isRep = rawIdStr.includes('_rep');
      const cleanDigits = rawIdStr.replace(/\D/g, '');
      const parsed = parseInt(cleanDigits, 10);
      if (!isNaN(parsed) && parsed > 0) {
        finalId = isRep ? `${cleanDigits}_rep` : cleanDigits;
      } else {
        finalId = rawIdStr;
      }
    }
    if (!finalId) {
      let maxNum = 0;
      (memoryDb.catalog || []).forEach(c => {
        if (!c || !c.id) return;
        const cat = (c.categorie || (c.service === 'abonnement' ? 'abonnement' : 'individuel')).toLowerCase().trim();
        if (cat !== 'individuel' && cat !== 'abonnement') return;
        if (c.service === 'system_setting' || c.service === 'reward_catalog') return;
        if (/^\d+$/.test(String(c.id).trim())) {
          const n = parseInt(String(c.id).trim(), 10);
          if (!isNaN(n) && n > maxNum) maxNum = n;
        }
      });
      if (itemData.service === 'repassage') {
        const sibling = (memoryDb.catalog || []).find(c =>
          c.article?.trim().toLowerCase() === (itemData.article || '').trim().toLowerCase() &&
          c.store_id === effectiveStoreId &&
          c.service !== 'repassage'
        );
        if (sibling && sibling.id) {
          const sibDigits = String(sibling.id).replace(/\D/g, '');
          finalId = sibDigits ? `${sibDigits}_rep` : `${sibling.id}_rep`;
        } else {
          finalId = String(maxNum + 1);
        }
      } else {
        finalId = String(maxNum + 1);
      }
    }

    const newItem: CatalogItem = {
      id: finalId,
      article: itemData.article || 'Article',
      service: itemData.service || 'lavage_simple',
      prix: Number(itemData.prix || 0),
      prix_urgent: calculatedPrixUrgent,
      categorie: calculatedCat,
      description: itemData.description || '',
      nombre_vetements: itemData.nombre_vetements !== undefined ? itemData.nombre_vetements : (nombre_vetements || null),
      duree_jours: calculatedCat === 'abonnement' ? (itemData.duree_jours !== undefined && itemData.duree_jours !== null ? Number(itemData.duree_jours) : 30) : null,
      ramassage: itemData.ramassage !== undefined ? itemData.ramassage : (ramassage || false),
      nombre_ramassages: itemData.nombre_ramassages !== undefined ? itemData.nombre_ramassages : (nombre_ramassages || null),
      ramassage_gratuit: itemData.ramassage_gratuit !== undefined ? itemData.ramassage_gratuit : (ramassage_gratuit || false),
      livraison_gratuite: itemData.livraison_gratuite !== undefined ? itemData.livraison_gratuite : (livraison_gratuite || false),
      is_active: itemData.is_active !== false,
      statut: itemData.is_active !== false ? 'actif' : 'inactif',
      store_id: effectiveStoreId
    };

    await performMutation('insert', 'catalog', newItem.id, newItem);
    memoryDb.catalog.push(newItem);
    dbEngine.logAction('AJOUT_CATALOGUE', `Article ajouté au catalogue : ${newItem.id} ${newItem.article} (${newItem.prix} FCFA)`);
    notifyListeners();
    return newItem;
  },

  addCatalogItemsBatch: async (
    items: Array<Partial<CatalogItem>>,
    options: { updateExisting?: boolean; storeId?: string } = {}
  ): Promise<{ inserted: number; updated: number; errors: string[] }> => {
    let inserted = 0;
    let updated = 0;
    const errors: string[] = [];

    // Déterminer le standard fonctionnel incrémenté de départ (ID purement numérique)
    let currentNextNum = 0;
    const usedBatchNumbers = new Set<number>();
    (memoryDb.catalog || []).forEach(c => {
      if (!c || !c.id) return;
      const cat = (c.categorie || (c.service === 'abonnement' ? 'abonnement' : 'individuel')).toLowerCase().trim();
      if (cat !== 'individuel' && cat !== 'abonnement') return;
      if (c.service === 'system_setting' || c.service === 'reward_catalog') return;
      if (/^\d+$/.test(String(c.id).trim())) {
        const n = parseInt(String(c.id).trim(), 10);
        if (!isNaN(n)) {
          usedBatchNumbers.add(n);
          if (n > currentNextNum) currentNextNum = n;
        }
      }
    });

    for (let i = 0; i < items.length; i++) {
      const itemData = { ...items[i] };
      if (options.storeId && !itemData.store_id) {
        itemData.store_id = options.storeId;
      }

      // Règle montants : cellule vide = 0
      itemData.prix = itemData.prix != null ? Number(itemData.prix) : 0;
      if (itemData.prix_urgent != null) {
        itemData.prix_urgent = Number(itemData.prix_urgent) || null;
      }

      try {
        // 1. Recherche par ID exact d'abord
        let existing = null;
        if (itemData.id) {
          existing = memoryDb.catalog.find(c => c.id === itemData.id);
        }

        // 2. Recherche par correspondance (store_id, service, nom d'article)
        if (!existing && options.updateExisting && itemData.article && itemData.service && itemData.store_id) {
          existing = memoryDb.catalog.find(c =>
            c.store_id === itemData.store_id &&
            c.service === itemData.service &&
            c.article?.trim().toLowerCase() === itemData.article?.trim().toLowerCase()
          );
        }

        if (existing) {
          await dbEngine.updateCatalogItem(existing.id, {
            article: itemData.article || existing.article,
            service: itemData.service || existing.service,
            categorie: itemData.categorie || existing.categorie,
            prix: itemData.prix,
            prix_urgent: itemData.prix_urgent !== undefined ? itemData.prix_urgent : existing.prix_urgent,
            description: itemData.description !== undefined ? itemData.description : existing.description,
            is_active: itemData.is_active !== undefined ? itemData.is_active : existing.is_active,
            statut: itemData.statut || (itemData.is_active !== undefined ? (itemData.is_active ? 'actif' : 'inactif') : existing.statut),
            store_id: itemData.store_id || existing.store_id
          });
          updated++;
          continue;
        }

        // 3. Nouveau produit : attribuer un ID numérique propre
        let finalId = itemData.id ? String(itemData.id).trim() : '';
        if (!finalId) {
          if (itemData.service === 'repassage') {
            const sibling = memoryDb.catalog.find(c =>
              c.article?.trim().toLowerCase() === (itemData.article || '').trim().toLowerCase() &&
              c.store_id === itemData.store_id &&
              c.service !== 'repassage'
            );
            if (sibling && sibling.id) {
              const sibIdStr = String(sibling.id).trim();
              // Only derive sibling _rep ID from genuinely numeric IDs
              if (/^\d+$/.test(sibIdStr)) {
                finalId = `${sibIdStr}_rep`;
              } else {
                // Non-numeric ID (hash, etc.) — fall through to auto-increment
                finalId = '';
              }
            }
          }
          if (!finalId) {
            do {
              currentNextNum += 1;
            } while (usedBatchNumbers.has(currentNextNum));
            finalId = String(currentNextNum);
            usedBatchNumbers.add(currentNextNum);
          }
        }

        itemData.id = finalId;
        await dbEngine.addCatalogItem(itemData);
        inserted++;
      } catch (err: any) {
        errors.push(`Ligne ${i + 1} (${itemData.article || 'Article'}) : ${err?.message || 'Erreur inconnue'}`);
      }
    }

    if (inserted > 0 || updated > 0) {
      dbEngine.logAction('IMPORT_CATALOGUE', `Import catalogue : ${inserted} article(s) ajouté(s), ${updated} mis à jour.`);
    }

    return { inserted, updated, errors };
  },

  updateCatalogItem: async (itemId: string, updatedFields: Partial<CatalogItem>): Promise<CatalogItem | undefined> => {
    const item = memoryDb.catalog.find(c => c.id === itemId);
    if (!item) return;

    const updateData: Partial<CatalogItem> = { ...updatedFields };
    delete updateData.id;

    if (updateData.store_id !== undefined && (!updateData.store_id || updateData.store_id === 'all' || updateData.store_id === 'GLOBAL')) {
      throw new Error("Un point de laverie valide et non global est obligatoire pour un article de catalogue.");
    }

    if (updateData.prix_urgent !== undefined) {
      updateData.prix_urgent = (updateData.prix_urgent !== null && (updateData.prix_urgent as any) !== '' && !isNaN(Number(updateData.prix_urgent)) && Number(updateData.prix_urgent) > 0) ? Number(updateData.prix_urgent) : null;
    }

    if (updateData.is_active !== undefined) {
      updateData.statut = updateData.is_active ? 'actif' : 'inactif';
    } else if (updateData.statut !== undefined) {
      updateData.is_active = updateData.statut === 'actif' || updateData.statut === '1' || (updateData.statut as any) === 1;
    }

    const finalCategory = updateData.categorie || item.categorie || (item.service === 'abonnement' ? 'abonnement' : 'individuel');
    if (finalCategory === 'individuel') {
      updateData.duree_jours = null as any;
    }

    await performMutation('update', 'catalog', itemId, updateData);
    Object.assign(item, updateData);
    dbEngine.logAction('MODIFICATION_CATALOGUE', `Article catalogue mis à jour : ${item.article}`);
    notifyListeners();
    return item;
  },

  deleteCatalogItem: async (itemId: string): Promise<boolean> => {
    const idx = memoryDb.catalog.findIndex(c => c.id === itemId);
    if (idx === -1) return false;
    const item = memoryDb.catalog[idx];
    await performMutation('delete', 'catalog', itemId);
    memoryDb.catalog.splice(idx, 1);
    dbEngine.logAction('SUPPRESSION_CATALOGUE', `Article catalogue supprimé : ${item.article}`);
    notifyListeners();
    return true;
  },

  deleteCatalogItemsBatch: async (itemIds: string[]): Promise<boolean> => {
    if (!itemIds || itemIds.length === 0) return true;
    for (const id of itemIds) {
      const idx = memoryDb.catalog.findIndex(c => c.id === id);
      if (idx !== -1) {
        const item = memoryDb.catalog[idx];
        await performMutation('delete', 'catalog', id).catch(e => console.warn('[DB] delete error:', e));
        memoryDb.catalog.splice(idx, 1);
        dbEngine.logAction('SUPPRESSION_CATALOGUE', `Article catalogue supprimé : ${item.article}`);
      }
    }
    notifyListeners();
    return true;
  },

  toggleCatalogItemActive: async (articleOrId: string): Promise<boolean> => {
    const matchingItems = memoryDb.catalog.filter(c => c.id === articleOrId || c.article === articleOrId);
    if (matchingItems.length === 0) return false;
    const currentActive = matchingItems[0].is_active !== false && matchingItems[0].statut !== 'inactif';
    const newActive = !currentActive;
    const newStatut = newActive ? 'actif' : 'inactif';

    for (const item of matchingItems) {
      await dbEngine.updateCatalogItem(item.id, { is_active: newActive, statut: newStatut });
    }
    dbEngine.logAction('STATUT_CATALOGUE', `Statut catalogue de ${matchingItems[0].article} changé à ${newStatut}`);
    notifyListeners();
    return true;
  },

  // --- GESTION DES ABONNEMENTS CLIENTS ---
  subscribeCustomer: async (customerId: string, catalogItemId: string, options?: { allowWhenActive?: boolean }): Promise<Customer | undefined> => {
    const customer = memoryDb.customers.find(c => c.id === customerId);
    const subPlan = memoryDb.catalog.find(c => c.id === catalogItemId && (c.service === 'abonnement' || c.categorie === 'abonnement'));
    const existingSub = (customer as any)?.active_subscription;
    if (customer && existingSub && !options?.allowWhenActive) {
      throw new Error(`Ce client possède déjà un abonnement actif (${existingSub.name}). Résiliez-le avant d'en souscrire un nouveau.`);
    }
    if (customer && subPlan) {
      let clothesCount = (subPlan as any).nombre_vetements || 25;
      if (!(subPlan as any).nombre_vetements) {
        if (subPlan.article.includes('Premium') || subPlan.id === 'sub2') clothesCount = 50;
        else if (subPlan.article.includes('Prestige') || subPlan.id === 'sub3') clothesCount = 100;
        else if (subPlan.article.includes('VIP') || subPlan.id === 'sub4') clothesCount = 200;
      }

      const dureeJours = Number((subPlan as any).duree_jours || (subPlan as any).duration_days || 30);
      const now = new Date();
      const expires = new Date(now.getTime() + dureeJours * 24 * 60 * 60 * 1000);

      if (options?.allowWhenActive && existingSub) {
        dbEngine.logAction(
          'ABONNEMENT_EPUISE',
          `Abonnement ${existingSub.name} de ${customer.prenom || ''} ${customer.nom || ''} épuisé et retiré lors de la souscription à ${subPlan.article}.`
        );
      }

      const activeSub = {
        catalog_item_id: subPlan.id,
        name: subPlan.article,
        total_clothes: clothesCount,
        remaining_clothes: clothesCount,
        duree_jours: dureeJours,
        livraison_gratuite: !!(subPlan as any).livraison_gratuite,
        subscribed_at: now.toISOString(),
        expires_at: expires.toISOString(),
        end_date: expires.toISOString()
      };

      await performMutation('update', 'customers', customerId, { active_subscription: activeSub });
      (customer as any).active_subscription = activeSub;
      dbEngine.logAction('SOUSCRIPTION_ABONNEMENT', `Client ${customer.prenom} ${customer.nom} a souscrit à l'abonnement ${subPlan.article} (${clothesCount} vêtements, validité ${dureeJours} jours, ${subPlan.prix} FCFA)`);
      notifyListeners();
      return customer;
    }
  },

  unsubscribeCustomer: async (customerId: string): Promise<Customer | undefined> => {
    const customer = memoryDb.customers.find(c => c.id === customerId);
    if ((customer as any)?.active_subscription) {
      const oldName = (customer as any).active_subscription.name;
      await performMutation('update', 'customers', customerId, { active_subscription: null });
      delete (customer as any).active_subscription;
      dbEngine.logAction('DESABONNEMENT', `Client ${customer.prenom} ${customer.nom} s'est désabonné de ${oldName}`);
      notifyListeners();
      return customer;
    }
  }
};
