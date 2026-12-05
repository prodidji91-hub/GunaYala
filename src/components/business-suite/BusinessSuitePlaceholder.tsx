import React from 'react';
import { Layers, ArrowLeft, Sparkles, ShieldCheck } from 'lucide-react';

interface BusinessSuitePlaceholderProps {
  moduleName: string;
  category: string;
  onReturnToOverview: () => void;
  lang?: 'en' | 'es';
}

export const BusinessSuitePlaceholder: React.FC<BusinessSuitePlaceholderProps> = ({
  moduleName,
  category,
  onReturnToOverview,
  lang = 'en',
}) => {
  const isEs = lang === 'es';
  const tr = (en: string, es: string) => (isEs ? es : en);

  return (
    <div className="space-y-6 max-w-5xl mx-auto py-8">
      {/* Top Banner */}
      <div className="bg-white rounded-2xl p-8 border border-slate-200/80 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono uppercase px-2.5 py-1 rounded-md bg-[#009DAA]/10 text-[#006D77] font-semibold tracking-wider">
              {category}
            </span>
            <span className="text-xs text-slate-400 font-medium">
              Professional Business Suite (Phase {category === 'BUSINESS' ? '2-3' : category === 'OPERATIONS' ? '4' : category === 'BUSINESS INTELLIGENCE' ? '5' : '6'})
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-serif font-bold text-[#102B3D]">
            {moduleName}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 max-w-2xl leading-relaxed">
            {tr(
              `This module is part of the approved Professional Business Suite roadmap. The live database and operational logic for ${moduleName} are isolated in this demonstration preview.`,
              `Este módulo forma parte de la hoja de ruta del Business Suite Profesional. Los datos y la lógica operativa de ${moduleName} están aislados en esta vista previa de demostración.`
            )}
          </p>
        </div>

        <button
          onClick={onReturnToOverview}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#FF6655] hover:bg-[#e05544] text-white font-medium text-xs rounded-xl transition-all shadow-md shadow-[#FF6655]/20 shrink-0 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{tr('Return to Overview', 'Volver al Panel General')}</span>
        </button>
      </div>

      {/* Placeholder Workspace Card */}
      <div className="bg-white rounded-2xl p-12 border border-slate-200/80 shadow-sm text-center space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-[#009DAA]/10 text-[#006D77] flex items-center justify-center mx-auto shadow-inner">
          <Layers className="w-8 h-8" />
        </div>

        <div className="space-y-2 max-w-md mx-auto">
          <h3 className="text-lg font-serif font-bold text-[#102B3D]">
            {tr(`${moduleName} Module Workspace`, `Área de Trabajo: ${moduleName}`)}
          </h3>
          <p className="text-xs text-slate-500 leading-relaxed">
            {tr(
              'Designed according to approved Design Option 3 layout standards. Interactive tables, filters, and workflow actions will be connected in subsequent development phases.',
              'Diseñado de acuerdo con los estándares visuales de la Opción de Diseño 3 aprobada. Las tablas interactivas, filtros y acciones de flujo se conectarán en fases posteriores.'
            )}
          </p>
        </div>

        <div className="pt-4 flex items-center justify-center gap-2 text-xs font-mono text-slate-400">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <span>{tr('Isolated Demonstration Environment • Production Data Protected', 'Entorno Aislado • Datos de Producción Protegidos')}</span>
        </div>
      </div>
    </div>
  );
};
