-- ============================================================================
-- MIGRATION ADDITIVE (100% NON-DESTRUCTIVE) : COLONNES MANQUANTES PRODUCTION
-- Fichier : supabase/sql/schema_prod_missing_columns.sql
-- ============================================================================

-- 1. Colonnes d'abonnement et d'historique sur public.customers
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS subscription_history JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS subscription_clothes_remaining INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS subscription_clothes_total INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS subscription_id TEXT,
  ADD COLUMN IF NOT EXISTS subscription_name TEXT,
  ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscription_type TEXT,
  ADD COLUMN IF NOT EXISTS subscription_started_at TIMESTAMPTZ;

-- 2. Colonnes de commandes (notes, marquage, livraison, excès abonnement, soft-delete) sur public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS client_notes TEXT,
  ADD COLUMN IF NOT EXISTS code_marquage TEXT,
  ADD COLUMN IF NOT EXISTS pickup_type TEXT,
  ADD COLUMN IF NOT EXISTS delivery_fee INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS excess_clothes_count INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS excess_settlement_mode TEXT,
  ADD COLUMN IF NOT EXISTS excess_amount INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS subscription_used_clothes INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
