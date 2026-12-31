import React, { useState } from 'react';
import {
  Bookmark,
  EyeOff,
  Trash2,
  X,
  RotateCcw,
  Sparkles,
  Pin,
  PinOff,
  Save,
} from 'lucide-react';
import type { EgmAnchor, EgmPromptContext, GoldfishState } from '../utils/egm';

interface EgmMemoryPanelProps {
  open: boolean;
  onClose: () => void;
  state: GoldfishState;
  context: EgmPromptContext;
  biografiaAnchor: EgmAnchor | null;
  syncedWithServer: boolean;
  saving?: boolean;
  onAction: (payload: Record<string, any>) => Promise<void> | void;
}

export const EgmMemoryPanel: React.FC<EgmMemoryPanelProps> = ({
  open,
  onClose,
  state,
  context,
  biografiaAnchor,
  syncedWithServer,
  saving = false,
  onAction,
}) => {
  const [noteDraft, setNoteDraft] = useState(state.ephemeral_note || '');
  const [anchorTitle, setAnchorTitle] = useState('');
  const [anchorContent, setAnchorContent] = useState('');

  if (!open) return null;

  const mutedSet = new Set(state.muted_motifs || []);
  const activeAnchor = context.activeAnchor;

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    await onAction({ action: 'save_note', note: noteDraft.trim(), ttlDays: 7 });
  };

  const handlePinCustomAnchor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!anchorTitle.trim()) return;
    await onAction({
      action: 'pin_anchor',
      anchor: {
        title: anchorTitle.trim(),
        content: anchorContent.trim() || 'Hito personal fijado para orientar el ritmo diario.',
        source: 'user',
      },
    });
    setAnchorTitle('');
    setAnchorContent('');
  };

  return (
    <div className="bg-stone-950 border border-amber-500/35 rounded-2xl p-4 sm:p-5 space-y-4 shadow-2xl">
      <div className="flex items-start justify-between gap-3 border-b border-stone-800 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
              <Sparkles className="w-3.5 h-3.5" />
              Memoria Diaria Ligera (Anti-repetición)
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                context.isGentleReturn
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-stone-800 text-stone-300 border-stone-700'
              }`}
            >
              {context.isGentleReturn ? 'Modo retorno amable' : 'Cadencia diaria'}
            </span>
            <span className="text-[10px] text-stone-500">
              {syncedWithServer ? 'Sincronizado con tu perfil' : 'Guardado local en este navegador'}
            </span>
          </div>
          <p className="text-[11px] text-stone-400 mt-1">
            Evita repetir los mismos temas en tus lecturas matutinas durante 14 días y permite fijar o silenciar un único ancla personal.
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar panel de memoria"
          className="p-1.5 rounded-lg text-stone-400 hover:text-stone-100 hover:bg-stone-800 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        {/* Columna 1: Ancla activa y Nota temporal */}
        <div className="space-y-3">
          <div className="p-3 rounded-xl bg-stone-900/80 border border-stone-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-stone-200 flex items-center gap-1.5">
                <Bookmark className="w-3.5 h-3.5 text-amber-400" />
                Ancla personal activa (máx. 1)
              </span>
              {state.pinned_anchor && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => onAction({ action: 'clear_anchor' })}
                  className="text-[10px] text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <PinOff className="w-3 h-3" /> Quitar fijación
                </button>
              )}
            </div>

            {activeAnchor ? (
              <div className="p-2.5 rounded-lg bg-stone-950 border border-emerald-500/30 text-[11px] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-emerald-300">{activeAnchor.title}</strong>
                  <span className="text-[10px] text-stone-500">
                    {activeAnchor.source === 'biografia' ? 'Desde tus septenios' : 'Fijado por ti'}
                  </span>
                </div>
                <p className="text-stone-300 leading-relaxed">{activeAnchor.content}</p>
                {!state.pinned_anchor && biografiaAnchor && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => onAction({ action: 'pin_anchor', anchor: biografiaAnchor })}
                    className="mt-1 inline-flex items-center gap-1 text-[10px] text-amber-300 hover:text-amber-200 cursor-pointer"
                  >
                    <Pin className="w-3 h-3" /> Fijar esta referencia
                  </button>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-stone-500">
                Sin ancla fijada. Puedes guardar una abajo para darle contexto sutil a tu lectura diaria.
              </p>
            )}

            <form onSubmit={handlePinCustomAnchor} className="space-y-1.5 pt-1">
              <input
                type="text"
                maxLength={80}
                placeholder="Título breve (ej. Cambio laboral, Mudanza...)"
                value={anchorTitle}
                onChange={(e) => setAnchorTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-stone-950 border border-stone-800 text-[11px] text-stone-100 placeholder:text-stone-500 focus:outline-none focus:border-amber-500/50"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={180}
                  placeholder="Contexto opcional (1 frase)"
                  value={anchorContent}
                  onChange={(e) => setAnchorContent(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-stone-950 border border-stone-800 text-[11px] text-stone-100 placeholder:text-stone-500 focus:outline-none focus:border-amber-500/50"
                />
                <button
                  type="submit"
                  disabled={saving || !anchorTitle.trim()}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-semibold text-[11px] cursor-pointer disabled:opacity-40 flex items-center gap-1 shrink-0"
                >
                  <Pin className="w-3 h-3" /> Fijar
                </button>
              </div>
            </form>
          </div>

          {/* Nota temporal efímera */}
          <form
            onSubmit={handleSaveNote}
            className="p-3 rounded-xl bg-stone-900/80 border border-stone-800 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-semibold text-stone-200">
                Nota de enfoque semanal (caduca en 7 días)
              </label>
              {state.ephemeral_note && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setNoteDraft('');
                    onAction({ action: 'clear_note' });
                  }}
                  className="text-[10px] text-stone-400 hover:text-rose-300 cursor-pointer"
                >
                  Limpiar
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={240}
                placeholder="Ej. Esta semana priorizo descanso y orden financiero"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-stone-950 border border-stone-800 text-[11px] text-stone-100 placeholder:text-stone-500 focus:outline-none focus:border-amber-500/50"
              />
              <button
                type="submit"
                disabled={saving}
                className="px-3 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-200 font-semibold text-[11px] cursor-pointer disabled:opacity-50 flex items-center gap-1 shrink-0"
              >
                <Save className="w-3 h-3" /> Guardar
              </button>
            </div>
          </form>
        </div>

        {/* Columna 2: Lista anti-repetición y silenciados */}
        <div className="p-3 rounded-xl bg-stone-900/80 border border-stone-800 space-y-2.5 flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-stone-200">
              Motivos recientes / silenciados ({(state.recent_motifs || []).length})
            </span>
            <span className="text-[10px] text-stone-500">Exclusión 14 días</span>
          </div>

          {(state.recent_motifs || []).length === 0 && (state.muted_motifs || []).length === 0 ? (
            <p className="text-[11px] text-stone-500 my-auto py-4 text-center">
              Aún no hay motivos registrados. Se llenará automáticamente tras tus próximas entregas de Faro Diario o al silenciar un tránsito abajo.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-[190px] overflow-y-auto pr-1">
              {(state.recent_motifs || []).map((m) => {
                const isMuted = mutedSet.has(m.key);
                return (
                  <div
                    key={m.key}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-stone-950 border border-stone-800/90 text-[11px]"
                  >
                    <div className="min-w-0">
                      <span className={`block truncate ${isMuted ? 'line-through text-stone-500' : 'text-stone-200'}`}>
                        {m.label}
                      </span>
                      <span className="text-[9px] text-stone-500">{m.date}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          onAction({ action: isMuted ? 'unmute_motif' : 'mute_motif', key: m.key })
                        }
                        title={isMuted ? 'Reactivar motivo' : 'Silenciar motivo'}
                        className="p-1 rounded hover:bg-stone-800 text-stone-400 hover:text-amber-300 cursor-pointer"
                      >
                        {isMuted ? <RotateCcw className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => onAction({ action: 'delete_motif', key: m.key })}
                        title="Eliminar sin rastro"
                        className="p-1 rounded hover:bg-stone-800 text-stone-400 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {(state.muted_motifs || [])
                .filter((key) => !(state.recent_motifs || []).some((m) => m.key === key))
                .map((key) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-stone-950 border border-stone-800/90 text-[11px]"
                  >
                    <span className="line-through text-stone-500 truncate">{key.replace(/_/g, ' ')}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => onAction({ action: 'unmute_motif', key })}
                        className="p-1 rounded hover:bg-stone-800 text-stone-400 hover:text-emerald-300 cursor-pointer"
                        title="Reactivar motivo"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => onAction({ action: 'delete_motif', key })}
                        className="p-1 rounded hover:bg-stone-800 text-stone-400 hover:text-rose-400 cursor-pointer"
                        title="Eliminar sin rastro"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
