import React, { useMemo, useRef, useState } from 'react';
import { Copy, Crosshair, Download, Edit3, Plus, Trash2, Upload } from 'lucide-react';
import { VesselBlueprint, VesselClass } from '../types/naval';
import { computeVesselStats } from '../utils/physics';
import { BlueprintPreview } from './BlueprintPreview';

interface FleetBayProps {
  vessels: VesselBlueprint[];
  onEditVessel: (id: string) => void;
  onCreateNewVessel: (vesselClass: VesselClass) => void;
  onDuplicateVessel: (vessel: VesselBlueprint) => void;
  onDeleteVessel: (id: string) => void;
  onImportVessel: (vessel: VesselBlueprint) => void;
  onUseInScenario: (id: string) => void;
}

const CLASS_FILTERS: { id: VesselClass | 'all'; label: string }[] = [
  { id: 'all', label: 'All Classes' },
  { id: 'patrol', label: 'Patrol Boats' },
  { id: 'warship', label: 'Warships' },
  { id: 'submarine', label: 'Submarines' },
  { id: 'carrier', label: 'Aircraft Carriers' },
];

export const FleetBay: React.FC<FleetBayProps> = ({
  vessels,
  onEditVessel,
  onCreateNewVessel,
  onDuplicateVessel,
  onDeleteVessel,
  onImportVessel,
  onUseInScenario,
}) => {
  const [filter, setFilter] = useState<VesselClass | 'all'>('all');
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    return vessels.filter((v) => (filter === 'all' ? true : v.vesselClass === filter));
  }, [vessels, filter]);

  const handleExport = (vessel: VesselBlueprint) => {
    const blob = new Blob([JSON.stringify(vessel, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${vessel.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as VesselBlueprint;
        if (!parsed.name || !Array.isArray(parsed.parts) || !parsed.vesselClass) {
          setImportError('Invalid vessel blueprint file.');
          return;
        }
        onImportVessel({
          ...parsed,
          id: `custom_${Date.now()}`,
          isStarter: false,
          updatedAt: Date.now(),
        });
      } catch {
        setImportError('Could not parse JSON blueprint.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800 pb-6">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-100">
            Fleet Drydock &amp; Saved Blueprints
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Inspect saved warships, submarines, patrol boats, and carriers, or start a new hull design.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#111C2B] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Import Blueprint
          </button>

          <button
            onClick={() => onCreateNewVessel('patrol')}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#162336] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Patrol
          </button>
          <button
            onClick={() => onCreateNewVessel('warship')}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Warship
          </button>
          <button
            onClick={() => onCreateNewVessel('submarine')}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#162336] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Submarine
          </button>
          <button
            onClick={() => onCreateNewVessel('carrier')}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#162336] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Carrier
          </button>
        </div>
      </div>

      {importError && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/30 px-4 py-2.5 text-xs text-red-200">
          {importError}
        </div>
      )}

      {/* Filter Segmented Control */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0E1726] border border-slate-800">
          {CLASS_FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                filter === f.id
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <span className="text-xs font-mono text-slate-400 tabular-nums">
          Showing {filtered.length} of {vessels.length} vessels
        </span>
      </div>

      {/* Vessels Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {filtered.map((vessel) => {
          const stats = computeVesselStats(vessel);
          return (
            <div
              key={vessel.id}
              className="rounded-xl border border-slate-800 bg-[#0E1726] p-4 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-xl font-semibold text-slate-100">
                      {vessel.name}
                    </h3>
                    <div className="text-xs text-slate-400 flex items-center gap-2 mt-0.5 capitalize">
                      <span>{vessel.vesselClass}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{stats.totalMassTons} t</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{stats.maxSpeedKnots} kts</span>
                    </div>
                  </div>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">
                    {vessel.isStarter ? 'Template' : 'Custom'}
                  </span>
                </div>

                <BlueprintPreview blueprint={vessel} width={360} height={135} />

                <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums pt-1">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Integrity</span>
                    <span className="text-slate-200">{stats.totalHp} HP</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Firepower</span>
                    <span className="text-amber-400">{stats.firepowerRating}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Buoyancy</span>
                    <span className={stats.buoyancyRatio >= 1.05 ? 'text-emerald-400' : 'text-red-400'}>
                      {stats.buoyancyRatio.toFixed(2)}×
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-800/80">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => onEditVessel(vessel.id)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#162336] hover:bg-slate-700 text-xs font-medium text-slate-100 transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit
                  </button>
                  <button
                    onClick={() => onUseInScenario(vessel.id)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/40 text-xs font-medium text-sky-300 transition-colors"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    Scenario
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => onDuplicateVessel(vessel)}
                    title="Duplicate vessel"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleExport(vessel)}
                    title="Export JSON"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                  {vessels.length > 1 && (
                    <button
                      onClick={() => onDeleteVessel(vessel.id)}
                      title="Delete vessel"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
