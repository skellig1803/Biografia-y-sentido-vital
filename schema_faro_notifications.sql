-- ============================================================================
-- Faro Biográfico - Migración de Notificaciones (Web Push, Email, Telegram)
-- ============================================================================
-- Ejecutar en Supabase -> SQL Editor. Es 100% idempotente.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Preferencias de canales en la tabla `users`
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS notify_web_push BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS notify_email BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS notify_telegram BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS telegram_chat_id TEXT NULL;

-- 2. Trazabilidad e idempotencia de despacho en `daily_audio_cache`
ALTER TABLE public.daily_audio_cache
  ADD COLUMN IF NOT EXISTS dispatched_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS dispatch_channels JSONB NULL;

-- 3. Tabla de suscripciones Web Push (VAPID) por navegador/dispositivo
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID        NULL REFERENCES public.users(id) ON DELETE CASCADE,
  email       TEXT        NULL,
  endpoint    TEXT        UNIQUE NOT NULL,
  p256dh      TEXT        NOT NULL,
  auth        TEXT        NOT NULL,
  user_agent  TEXT        NULL,
  enabled     BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id
  ON public.push_subscriptions (user_id);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_enabled
  ON public.push_subscriptions (enabled)
  WHERE enabled = TRUE;

-- Trigger para mantener updated_at en push_subscriptions
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_push_subscriptions_updated_at ON public.push_subscriptions;
CREATE TRIGGER trg_push_subscriptions_updated_at
  BEFORE UPDATE ON public.push_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- RLS para push_subscriptions (acceso mediante service_role desde el backend)
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "push_subscriptions_service_all" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_service_all"
  ON public.push_subscriptions
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');
