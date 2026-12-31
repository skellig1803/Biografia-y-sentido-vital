-- ============================================================================
-- Faro Biográfico - Migración Ligera EGM (Goldfish State + Ancla Biográfica)
-- ============================================================================
-- Ejecutar en Supabase -> SQL Editor. Es 100% idempotente.
-- Compatible con schema.sql, schema_assistant.sql y schema_faro_notifications.sql.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Estado operativo diario de memoria corta (Goldfish) y preferencias rápidas
-- de exclusión/anclaje para evitar repeticiones en Faro Diario (Audio & Correo).
CREATE TABLE IF NOT EXISTS public.goldfish_state (
  user_id            UUID        PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  active_date        DATE        NULL,
  last_delivered_at  TIMESTAMPTZ NULL,
  last_read_at       TIMESTAMPTZ NULL,
  -- Lista negativa anti-repetición de los últimos 10-14 días:
  -- Array JSON de objetos { key, label, date }
  recent_motifs      JSONB       NOT NULL DEFAULT '[]'::jsonb,
  -- Motivos silenciados manualmente por el usuario (no vuelven a aparecer)
  muted_motifs       JSONB       NOT NULL DEFAULT '[]'::jsonb,
  -- Ancla biográfica fijada opcional (ej. hito personal o extraído de biografias)
  pinned_anchor      JSONB       NULL,
  recent_tone        TEXT        NULL,
  cadence_mode       TEXT        NOT NULL DEFAULT 'daily'
                                 CHECK (cadence_mode IN ('daily', 'gentle_return', 'weekly')),
  ephemeral_note     TEXT        NULL,
  expires_at         TIMESTAMPTZ NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_goldfish_state_cadence
  ON public.goldfish_state (cadence_mode);

CREATE INDEX IF NOT EXISTS idx_goldfish_state_last_read
  ON public.goldfish_state (last_read_at);

-- Reutilizar función trigger de updated_at existente en el proyecto
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_goldfish_state_updated_at ON public.goldfish_state;
CREATE TRIGGER trg_goldfish_state_updated_at
  BEFORE UPDATE ON public.goldfish_state
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- RLS alineado con el resto de Faro Biográfico (backend con service_role)
ALTER TABLE public.goldfish_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "goldfish_state_service_all" ON public.goldfish_state;
CREATE POLICY "goldfish_state_service_all"
  ON public.goldfish_state
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

COMMENT ON TABLE public.goldfish_state IS
  'Estado ligero EGM (capa Goldfish) para evitar repeticiones en cápsulas diarias, activar retorno amable y fijar/silenciar un ancla biográfica.';
