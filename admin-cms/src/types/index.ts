export type Role = 'super_admin' | 'manager' | 'editeur_catalogue' | 'agent_accueil' | 'agent_lavage_repassage' | 'livreur';

export type OrderStatus =
  | 'en_attente_validation'
  | 'en_attente'
  | 'traitement'
  | 'en_cours_lavage'
  | 'en_cours_repassage'
  | 'pret'
  | 'a_livrer'
  | 'a_recuperer'
  | 'en_cours_livraison'
  | 'restitue'
  | 'annule';

export interface Store {
  id: string;
  nom: string;
  code: string;
  adresse: string;
  ville?: string;
  telephone?: string;
  responsable_id?: string;
  responsable_nom?: string;
  statut: 'actif' | 'inactif';
  latitude?: number;
  longitude?: number;
  created_at?: string;
}

export interface DeliveryZone {
  id: string;
  store_id?: string | null;
  label_zone: string;
  min_km: number;
  max_km: number;
  frais_livraison: number;
  is_active?: boolean;
  created_at?: string;
}

export interface PickupZone {
  id: string;
  store_id?: string | null;
  label_zone: string;
  min_km: number;
  max_km: number;
  frais_livraison: number;
  is_active?: boolean;
  created_at?: string;
}

export interface StaffPermissions {
  can_view_dashboard?: boolean;
  can_manage_orders?: boolean;
  can_manage_crm?: boolean;
  can_edit_catalog?: boolean;
  can_view_logs?: boolean;
  can_manage_staff?: boolean;
}

export interface Staff {
  id: string;
  nom: string;
  prenom: string;
  role: Role;
  email: string;
  telephone?: string;
  code_pin?: string;
  statut: 'actif' | 'inactif';
  store_id?: string;
  permissions?: StaffPermissions;
  created_at?: string;
}

export interface ActiveSubscription {
  catalog_item_id: string;
  name: string;
  total_clothes: number;
  remaining_clothes: number;
  clothes_washed?: number;
  duree_jours?: number;
  subscribed_at: string;
  expires_at: string;
  end_date?: string;
}

export interface Customer {
  id: string;
  nom: string;
  prenom: string;
  telephone: string;
  adresse?: string;
  quartier?: string;
  ville?: string;
  latitude?: number | null;
  longitude?: number | null;
  coordonnees_livraison?: string | null;
  indicatif?: string;
  preferences_pliage?: string;
  points_fidelite?: number;
  solde_dette?: number;
  active_subscription?: ActiveSubscription | null;
  rewards?: any[];
  store_id?: string;
  created_by_id?: string;
  created_by_name?: string;
  created_at?: string;
}

export interface OrderItem {
  article: string;
  service: string;
  quantite: number;
  prix: number;
  price?: number;
  quantity?: number;
}

export interface SubscriptionDetails {
  name?: string;
  total_clothes?: number;
  remaining_clothes?: number;
  previous_balance?: number;
  new_balance?: number;
  clothes_deducted?: number;
  immediate_subscription?: any;
  type_livraison?: string;
  remise_pourcentage?: number;
  remise_montant?: number;
  prix_base_avant_remise?: number;
}

export interface Order {
  id: string;
  customer_id?: string | null;
  statut: OrderStatus;
  type_article: string;
  type_service: string;
  niveau_urgence: string;
  mode_reglement: string;
  avance_payee: number;
  prix_total: number;
  total?: number;
  remise_pourcentage?: number;
  remise_montant?: number;
  prix_base_avant_remise?: number;
  frais_livraison?: number;
  frais_recuperation?: number;
  with_pickup?: boolean;
  distance_km?: number;
  identifiant_unique_marquage: string;
  created_at?: string;
  due_date?: string | null;
  acompte_paid_at?: string | null;
  solde_paid_at?: string | null;
  items?: OrderItem[];
  articles?: OrderItem[];
  is_subscription_order?: boolean;
  pay_with_subscription?: boolean;
  subscribe_plan_id?: string;
  subscription_details?: SubscriptionDetails;
  store_id?: string | null;
  motif_annulation?: string;
  cree_par_livreur?: boolean;
  validee_par_caisse?: boolean;
  reference_paiement?: string | null;
  reference_momo?: string | null;
  operateur_momo?: string | null;
  created_by_id?: string | null;
  created_by_name?: string | null;
}

export interface CatalogItem {
  id: string;
  article: string;
  service: string;
  prix: number;
  categorie?: 'individuel' | 'abonnement' | 'exclusif';
  description?: string;
  is_active?: boolean;
  statut?: 'actif' | 'inactif';
  store_id?: string | null;
  nombre_vetements?: number | null;
  duree_jours?: number | null;
  ramassage?: boolean;
  nombre_ramassages?: number | null;
  ramassage_gratuit?: boolean;
  livraison_gratuite?: boolean;
}

export interface ActivityLog {
  id: string;
  user_id: string;
  user_name: string;
  store_id?: string;
  action: string;
  details: string;
  timestamp: string;
}

export interface PinResetRequest {
  id: string;
  email: string;
  staff_name?: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

export interface AdminSettings {
  express_hours: number;
  express_markup: number;
  normal_hours: number;
  receipt_header: string;
  receipt_footer: string;
}

export interface RewardItem {
  id: string;
  title: string;
  cost: number;
  discount_amount?: number;
  icon_name?: string;
  description?: string;
  is_active?: boolean;
  created_at?: string;
}

export interface SupportTicket {
  id: string;
  ticket_type: 'bug' | 'help' | 'feature';
  subject: string;
  module_name: string;
  priority: 'Basse' | 'Moyenne' | 'Haute' | 'Critique';
  status: 'Ouvert' | 'En cours' | 'Résolu' | 'Fermé';
  description: string;
  steps_to_reproduce?: string;
  contact_phone?: string;
  contact_email?: string;
  user_id?: string;
  user_name?: string;
  store_id?: string;
  attached_files?: any[];
  response_notes?: string;
  created_at?: string;
  updated_at?: string;
}

export interface RewardPointAdjustment {
  id: string;
  customer_id: string;
  customer_name?: string;
  store_id?: string;
  points_delta: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  requested_by_id?: string;
  requested_by_name?: string;
  requested_by_role?: string;
  validated_by_id?: string;
  validated_by_name?: string;
  validated_by_role?: string;
  rejection_reason?: string;
  created_at?: string;
  validated_at?: string;
}

export interface CustomerDeletionRequest {
  id: string;
  customer_id: string;
  customer_name?: string;
  customer_phone?: string;
  store_id?: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  requested_by_id?: string;
  requested_by_name?: string;
  requested_by_role?: string;
  source?: 'admin' | 'mobile';
  validated_by_id?: string;
  validated_by_name?: string;
  validated_by_role?: string;
  rejection_reason?: string;
  created_at?: string;
  validated_at?: string;
}

export interface Expense {
  id: string;
  store_id: string;
  category: string;
  label: string;
  description?: string;
  amount: number;
  payment_method: string;
  expense_date: string;
  status: 'validee' | 'en_attente' | 'rejetee';
  reference?: string;
  created_by_id?: string;
  created_by_name?: string;
  created_by_role?: string;
  source?: 'app' | 'admin';
  created_at?: string;
  updated_at?: string;
}

export interface MemoryStore {
  stores: Store[];
  selected_store_id: string;
  roles: { id: Role; label: string }[];
  staff: Staff[];
  customers: Customer[];
  orders: Order[];
  logs: ActivityLog[];
  catalog: CatalogItem[];
  rewards?: RewardItem[];
  reward_point_adjustments?: RewardPointAdjustment[];
  customer_deletion_requests?: CustomerDeletionRequest[];
  expenses?: Expense[];
  delivery_zones?: DeliveryZone[];
  pickup_zones?: PickupZone[];
  order_tracking_sessions?: any[];
  support_tickets?: SupportTicket[];
  current_user: Staff | null;
  pin_reset_requests: PinResetRequest[];
  settings: AdminSettings;
  cash_closures: any[];
  debt_payments: any[];
}
