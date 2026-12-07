import { DEFAULT_STAFF, DEFAULT_CUSTOMERS, DEFAULT_ORDERS, DEFAULT_LOGS, DEFAULT_CATALOG, DEFAULT_ROLES } from './seeds.js';
import { MemoryStore } from '../../types';

function loadInitialSettings() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('klin_up_settings') : null;
    if (raw) return JSON.parse(raw);
  } catch (e) { /* fallback */ }
  return null;
}

const savedInitialSettings = loadInitialSettings();

export const memoryDb: MemoryStore = {
  stores: [],
  selected_store_id: 'all',
  staff: DEFAULT_STAFF as any,
  customers: DEFAULT_CUSTOMERS as any,
  orders: DEFAULT_ORDERS as any,
  logs: DEFAULT_LOGS as any,
  catalog: [],
  roles: [],
  rewards: [],
  reward_point_adjustments: [],
  customer_deletion_requests: [],
  expenses: [],
  delivery_zones: [],
  pickup_zones: [],
  order_tracking_sessions: [],
  support_tickets: [],
  current_user: null,
  pin_reset_requests: [],
  settings: {
    express_hours: 6,
    express_markup: 50,
    normal_hours: 48,
    receipt_header: "Pressing Pro - Laverie & Pressing Premium",
    receipt_footer: "Merci de votre confiance ! À bientôt chez Pressing Pro.",
    ...(savedInitialSettings || {})
  },
  cash_closures: [],
  debt_payments: []
};

export const listeners = new Set<() => void>();

export const notifyListeners = (): void => {
  listeners.forEach(l => l());
};
