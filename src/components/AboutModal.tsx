import React, { useEffect } from 'react';
import { X, Compass, Mail, ShieldCheck, BookOpen } from 'lucide-react';

interface AboutModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenLegal?: (tab: 'terms' | 'refund' | 'privacy' | 'compliance') => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ isOpen, onClose, onOpenLegal }) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl max-h-[90vh] bg-stone-900 border border-stone-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-stone-200"
      >
        <div className="flex items-center justify-between p-5 border-b border-stone-800 bg-stone-950/70">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400">
              <Compass className="w-5 h-5" />
            </div>
            <div>
              <h2 id="about-modal-title" className="font-serif text-lg sm:text-xl font-bold text-stone-100">
                Acerca de Faro Biográfico
              </h2>
              <p className="text-xs text-stone-400">Autoría, propósito y fuentes del proyecto</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana Acerca de"
            className="p-2 rounded-lg text-stone-400 hover:text-stone-100 hover:bg-stone-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto text-sm leading-relaxed">
          <div className="p-4 rounded-xl bg-stone-950/80 border border-stone-800 space-y-2">
            <h3 className="text-xs uppercase tracking-wider font-semibold text-amber-400">
              Quién está detrás
            </h3>
            <p className="text-stone-200 text-sm leading-relaxed">
              Faro Biográfico es un proyecto creado por <strong>José Luis Rodríguez</strong>, Ing. Electrónico, Maestro Waldorf, Estudiante de Astrosofía y Antroposofía con más de 10 años de estudios astrológicos. Miembro fundador de la <strong>Fundación Educativa LunaSol</strong> en Ecuador.
            </p>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs uppercase tracking-wider font-semibold text-stone-300 flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-amber-400" />
              Fuentes y metodología
            </h3>
            <p className="text-xs sm:text-sm text-stone-300">
              El cálculo astronómico de posiciones planetarias, nodos lunares y casas utiliza las <strong>Efemérides Suizas</strong> (Swiss Ephemeris) y el sistema de <strong>casas Plácidus</strong>. La lectura biográfica de los ciclos de siete años se apoya en los marcos desarrollados por <strong>Rudolf Steiner</strong> y <strong>Bernard Lievegoed</strong>.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-stone-950/60 border border-stone-800 space-y-1.5">
            <h3 className="text-xs font-semibold text-stone-200 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              Encuadre de uso
            </h3>
            <p className="text-xs text-stone-400 leading-relaxed">
              Faro Biográfico es una herramienta de reflexión personal y exploración biográfica. No realiza predicciones, diagnósticos ni tratamientos, y no sustituye el acompañamiento médico, psicológico ni terapéutico. Si atraviesas un momento difícil, te invitamos a buscar apoyo profesional cualificado.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-stone-400">
            <a
              href="mailto:joseluis@farobiografico.com?subject=Consulta%20-%20Faro%20Biogr%C3%A1fico"
              className="inline-flex items-center gap-1.5 text-amber-300 hover:text-amber-200 transition-colors"
            >
              <Mail className="w-3.5 h-3.5" />
              joseluis@farobiografico.com
            </a>

            {onOpenLegal && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenLegal('privacy');
                }}
                className="text-stone-300 hover:text-amber-300 underline underline-offset-4 cursor-pointer"
              >
                Ver política de privacidad
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
