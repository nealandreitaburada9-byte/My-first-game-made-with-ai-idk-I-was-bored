import React, { useEffect, useRef, useState } from 'react';
import { Check, Download, FolderOpen, Save, Trash2, Upload, X } from 'lucide-react';
import { STARTER_SCENARIOS, STARTER_VESSELS } from './data/presets';
import { BlueprintPreview } from './components/BlueprintPreview';
import { CombatArena } from './components/CombatArena';
import { FleetBay } from './components/FleetBay';
import { ScenarioMaker } from './components/ScenarioMaker';
import { ShipyardEditor } from './components/ShipyardEditor';
import { CombatScenario, VesselBlueprint, VesselClass } from './types/naval';
import { computeVesselStats } from './utils/physics';
import {
  loadLastScenarioId,
  loadLastVesselId,
  loadScenarios,
  loadVessels,
  saveLastScenarioId,
  saveLastVesselId,
  saveScenariosList,
  saveVesselsList,
} from './utils/storage';

type AppTab = 'shipyard' | 'fleet' | 'scenario' | 'combat';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('shipyard');
  const [vessels, setVessels] = useState<VesselBlueprint[]>(() => loadVessels());
  const [scenarios, setScenarios] = useState<CombatScenario[]>(() => loadScenarios());

  const [editingVessel, setEditingVessel] = useState<VesselBlueprint>(() => {
    const lastId = loadLastVesselId();
    if (lastId) {
      const matched = vessels.find((v) => v.id === lastId);
      if (matched) return matched;
    }
    const latestCustom = vessels.find((v) => !v.isStarter);
    return latestCustom ?? vessels[1] ?? vessels[0];
  });
  const [vesselDirty, setVesselDirty] = useState(false);
  const [vesselSavedFlash, setVesselSavedFlash] = useState(false);

  const [editingScenario, setEditingScenario] = useState<CombatScenario>(() => {
    const lastId = loadLastScenarioId();
    if (lastId) {
      const matched = scenarios.find((s) => s.id === lastId);
      if (matched) return matched;
    }
    return scenarios[0];
  });
  const [scenarioDirty, setScenarioDirty] = useState(false);
  const [scenarioSavedFlash, setScenarioSavedFlash] = useState(false);

  const [loadModalOpen, setLoadModalOpen] = useState(false);
  const [loadModalTab, setLoadModalTab] = useState<'vessels' | 'scenarios'>('vessels');
  const [importError, setImportError] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    saveVesselsList(vessels);
  }, [vessels]);

  useEffect(() => {
    saveScenariosList(scenarios);
  }, [scenarios]);

  useEffect(() => {
    if (editingVessel?.id) {
      saveLastVesselId(editingVessel.id);
    }
  }, [editingVessel?.id]);

  useEffect(() => {
    if (editingScenario?.id) {
      saveLastScenarioId(editingScenario.id);
    }
  }, [editingScenario?.id]);

  const handleSaveVessel = (bp: VesselBlueprint, asCopy = false) => {
    const now = Date.now();
    let savedBp: VesselBlueprint;
    if (asCopy || bp.isStarter) {
      savedBp = {
        ...bp,
        id: `custom_${now}`,
        name: asCopy ? `${bp.name} Mk II` : bp.name,
        isStarter: false,
        updatedAt: now,
      };
      setVessels((prev) => [savedBp, ...prev]);
    } else {
      savedBp = { ...bp, updatedAt: now };
      setVessels((prev) => {
        const exists = prev.some((v) => v.id === savedBp.id);
        return exists ? prev.map((v) => (v.id === savedBp.id ? savedBp : v)) : [savedBp, ...prev];
      });
    }
    setEditingVessel(savedBp);
    saveLastVesselId(savedBp.id);
    setVesselDirty(false);
    setVesselSavedFlash(true);
    setTimeout(() => setVesselSavedFlash(false), 1800);
  };

  const handleSaveScenario = (sc: CombatScenario, asCopy = false) => {
    const now = Date.now();
    let savedSc: CombatScenario;
    if (asCopy || sc.isStarter) {
      savedSc = {
        ...sc,
        id: `scen_${now}`,
        name: asCopy ? `${sc.name} (Custom)` : sc.name,
        isStarter: false,
        updatedAt: now,
      };
      setScenarios((prev) => [savedSc, ...prev]);
    } else {
      savedSc = { ...sc, updatedAt: now };
      setScenarios((prev) => {
        const exists = prev.some((s) => s.id === savedSc.id);
        return exists ? prev.map((s) => (s.id === savedSc.id ? savedSc : s)) : [savedSc, ...prev];
      });
    }
    setEditingScenario(savedSc);
    saveLastScenarioId(savedSc.id);
    setScenarioDirty(false);
    setScenarioSavedFlash(true);
    setTimeout(() => setScenarioSavedFlash(false), 1800);
  };

  const handleCreateNewVessel = (vesselClass: VesselClass) => {
    const starter = STARTER_VESSELS.find((v) => v.vesselClass === vesselClass) ?? STARTER_VESSELS[0];
    const now = Date.now();
    const fresh: VesselBlueprint = {
      ...starter,
      id: `custom_${now}`,
      name: `Custom ${vesselClass.charAt(0).toUpperCase() + vesselClass.slice(1)}`,
      isStarter: false,
      updatedAt: now,
      parts: starter.parts.map((p) => ({
        ...p,
        uid: `${p.uid}_${now}`,
        custom: { ...p.custom },
      })),
    };
    setVessels((prev) => [fresh, ...prev]);
    setEditingVessel(fresh);
    setVesselDirty(false);
    setActiveTab('shipyard');
  };

  const handleSelectVesselForEdit = (id: string) => {
    const found = vessels.find((v) => v.id === id);
    if (found) {
      setEditingVessel({
        ...found,
        parts: found.parts.map((p) => ({ ...p, custom: { ...p.custom } })),
      });
      saveLastVesselId(found.id);
      setVesselDirty(false);
      setActiveTab('shipyard');
      setLoadModalOpen(false);
    }
  };

  const handleSelectScenarioForEdit = (id: string) => {
    const found = scenarios.find((s) => s.id === id);
    if (found) {
      setEditingScenario(found);
      saveLastScenarioId(found.id);
      setScenarioDirty(false);
      setActiveTab('scenario');
      setLoadModalOpen(false);
    }
  };

  const handleSendVesselToScenario = (bp: VesselBlueprint) => {
    // Auto-save custom edits first so the scenario uses the exact modified boat
    let targetBp = bp;
    if (vesselDirty || bp.isStarter) {
      const now = Date.now();
      targetBp = {
        ...bp,
        id: bp.isStarter ? `custom_${now}` : bp.id,
        isStarter: false,
        updatedAt: now,
      };
      setVessels((prev) => {
        const exists = prev.some((v) => v.id === targetBp.id);
        return exists ? prev.map((v) => (v.id === targetBp.id ? targetBp : v)) : [targetBp, ...prev];
      });
      setEditingVessel(targetBp);
      setVesselDirty(false);
    }

    setEditingScenario((prev) => ({
      ...prev,
      playerBlueprintId: targetBp.id,
      playerSpawnDepthM: targetBp.vesselClass === 'submarine' ? 25 : 0,
    }));
    setScenarioDirty(true);
    setActiveTab('scenario');
  };

  const handleHeaderPrimarySave = () => {
    if (activeTab === 'scenario') {
      handleSaveScenario(editingScenario, false);
    } else {
      handleSaveVessel(editingVessel, false);
    }
  };

  const handleExportVesselJson = (bp: VesselBlueprint) => {
    const blob = new Blob([JSON.stringify(bp, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${bp.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSaveFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.parts) && parsed.vesselClass) {
          const imported: VesselBlueprint = {
            ...(parsed as VesselBlueprint),
            id: `custom_${Date.now()}`,
            isStarter: false,
            updatedAt: Date.now(),
          };
          setVessels((prev) => [imported, ...prev]);
          setEditingVessel(imported);
          saveLastVesselId(imported.id);
          setVesselDirty(false);
          setActiveTab('shipyard');
          setLoadModalOpen(false);
          return;
        }
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.enemies) && parsed.weather) {
          const importedSc: CombatScenario = {
            ...(parsed as CombatScenario),
            id: `scen_${Date.now()}`,
            isStarter: false,
            updatedAt: Date.now(),
          };
          setScenarios((prev) => [importedSc, ...prev]);
          setEditingScenario(importedSc);
          saveLastScenarioId(importedSc.id);
          setScenarioDirty(false);
          setActiveTab('scenario');
          setLoadModalOpen(false);
          return;
        }
        setImportError('Unrecognized save file format.');
      } catch {
        setImportError('Could not read JSON save file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const isSavedFlash = activeTab === 'scenario' ? scenarioSavedFlash : vesselSavedFlash;
  const savedCustomVessels = vessels.filter((v) => !v.isStarter);
  const starterVessels = vessels.filter((v) => v.isStarter);

  return (
    <div className="min-h-screen bg-[#09111B] text-slate-100 flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="h-[65px] shrink-0 px-6 border-b border-slate-800 bg-[#0B1422] flex items-center justify-between gap-6">
        <a
          href="#shipyard"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('shipyard');
          }}
          className="font-display text-2xl font-bold tracking-wide text-slate-100 whitespace-nowrap shrink-0"
        >
          Ironclad Dockyard
        </a>

        <nav className="flex items-center gap-6 text-sm font-medium">
          {(
            [
              { id: 'shipyard', label: 'Shipyard' },
              { id: 'fleet', label: 'Fleet Bay' },
              { id: 'scenario', label: 'Scenario Maker' },
              { id: 'combat', label: 'Combat Trials' },
            ] as { id: AppTab; label: string }[]
          ).map((link) => (
            <button
              key={link.id}
              onClick={() => setActiveTab(link.id)}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === link.id
                  ? 'border-amber-500 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              {link.label}
            </button>
          ))}
        </nav>

        <div className="shrink-0 flex items-center gap-2">
          <button
            onClick={() => {
              setImportError(null);
              setLoadModalTab(activeTab === 'scenario' ? 'scenarios' : 'vessels');
              setLoadModalOpen(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 bg-[#142030] hover:bg-slate-800 text-xs font-semibold text-slate-200 transition-colors whitespace-nowrap shrink-0"
            title="Load a saved ship or scenario"
          >
            <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
            Load
          </button>

          <button
            onClick={handleHeaderPrimarySave}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              isSavedFlash
                ? 'bg-emerald-600 text-white'
                : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
            }`}
          >
            {isSavedFlash ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
            {isSavedFlash ? 'Saved' : activeTab === 'scenario' ? 'Save Scenario' : 'Save'}
          </button>
        </div>
      </header>

      {/* Active View */}
      <div className="flex-1 min-h-0">
        {activeTab === 'shipyard' && (
          <ShipyardEditor
            blueprint={editingVessel}
            allVessels={vessels}
            onChangeBlueprint={(next) => {
              setEditingVessel(next);
              setVesselDirty(true);
            }}
            onSaveBlueprint={handleSaveVessel}
            onOpenLoadModal={() => {
              setImportError(null);
              setLoadModalTab('vessels');
              setLoadModalOpen(true);
            }}
            onSelectBlueprint={handleSelectVesselForEdit}
            onSendToCombat={handleSendVesselToScenario}
            hasUnsavedChanges={vesselDirty}
            justSaved={vesselSavedFlash}
          />
        )}

        {activeTab === 'fleet' && (
          <FleetBay
            vessels={vessels}
            onEditVessel={handleSelectVesselForEdit}
            onCreateNewVessel={handleCreateNewVessel}
            onDuplicateVessel={(v) => handleSaveVessel(v, true)}
            onDeleteVessel={(id) => {
              setVessels((prev) => {
                const next = prev.filter((v) => v.id !== id);
                if (editingVessel.id === id && next[0]) {
                  setEditingVessel(next[0]);
                }
                return next.length > 0 ? next : STARTER_VESSELS;
              });
            }}
            onImportVessel={(imported) => {
              setVessels((prev) => [imported, ...prev]);
              setEditingVessel(imported);
              setActiveTab('shipyard');
            }}
            onUseInScenario={(id) => {
              setEditingScenario((prev) => ({
                ...prev,
                playerBlueprintId: id,
                playerSpawnDepthM:
                  vessels.find((v) => v.id === id)?.vesselClass === 'submarine' ? 25 : 0,
              }));
              setScenarioDirty(true);
              setActiveTab('scenario');
            }}
          />
        )}

        {activeTab === 'scenario' && (
          <ScenarioMaker
            vessels={vessels}
            scenarios={scenarios}
            activeScenario={editingScenario}
            onChangeScenario={(next) => {
              setEditingScenario(next);
              setScenarioDirty(true);
            }}
            onSelectScenario={(id) => {
              const found = scenarios.find((s) => s.id === id);
              if (found) {
                setEditingScenario(found);
                setScenarioDirty(false);
              }
            }}
            onSaveScenario={handleSaveScenario}
            onDeleteScenario={(id) => {
              setScenarios((prev) => {
                const next = prev.filter((s) => s.id !== id);
                if (editingScenario.id === id && next[0]) {
                  setEditingScenario(next[0]);
                }
                return next.length > 0 ? next : STARTER_SCENARIOS;
              });
            }}
            onLaunchBattle={(sc) => {
              setEditingScenario(sc);
              setActiveTab('combat');
            }}
            hasUnsavedChanges={scenarioDirty}
            justSaved={scenarioSavedFlash}
          />
        )}

        {activeTab === 'combat' && (
          <CombatArena
            scenario={editingScenario}
            vessels={vessels}
            onExitToScenario={() => setActiveTab('scenario')}
            onExitToShipyard={() => setActiveTab('shipyard')}
          />
        )}
      </div>

      {/* LOAD SAVED SHIPS / SCENARIOS MODAL */}
      {loadModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[84vh] rounded-xl border border-slate-700 bg-[#0D1622] shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800 bg-[#0E1826] flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-bold text-slate-100">
                  Load Saved Design
                </h2>
                <p className="text-xs text-slate-400">
                  Pick a saved custom ship, starter hull, or saved combat scenario.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={importInputRef}
                  type="file"
                  accept=".json"
                  onChange={handleImportSaveFile}
                  className="hidden"
                />
                <button
                  onClick={() => importInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#142030] hover:bg-slate-800 text-xs font-medium text-slate-200"
                >
                  <Upload className="w-3.5 h-3.5 text-sky-400" />
                  Import .json
                </button>
                <button
                  onClick={() => setLoadModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                  aria-label="Close Load Dialog"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="px-5 pt-3 border-b border-slate-800 flex items-center gap-2 bg-[#0B131E]">
              <button
                onClick={() => setLoadModalTab('vessels')}
                className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors ${
                  loadModalTab === 'vessels'
                    ? 'border-amber-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                Ships ({vessels.length})
              </button>
              <button
                onClick={() => setLoadModalTab('scenarios')}
                className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors ${
                  loadModalTab === 'scenarios'
                    ? 'border-amber-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                Scenarios ({scenarios.length})
              </button>
            </div>

            {importError && (
              <div className="mx-5 mt-3 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                {importError}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {loadModalTab === 'vessels' ? (
                <>
                  <div className="space-y-2.5">
                    <div className="text-xs font-mono uppercase tracking-wider text-amber-400">
                      Your Saved Ships ({savedCustomVessels.length})
                    </div>
                    {savedCustomVessels.length === 0 ? (
                      <div className="rounded-lg border border-slate-800 bg-[#0A111A] p-4 text-xs text-slate-400">
                        No custom ships saved yet. Modify any ship and click Save to store it here.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {savedCustomVessels.map((v) => {
                          const st = computeVesselStats(v);
                          const isCurrent = v.id === editingVessel.id;
                          return (
                            <div
                              key={v.id}
                              className={`rounded-lg border p-3 space-y-2.5 ${
                                isCurrent
                                  ? 'border-amber-500/70 bg-[#142234]'
                                  : 'border-slate-800 bg-[#0E1724]'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-semibold text-sm text-slate-100 truncate">
                                    {v.name}
                                  </div>
                                  <div className="text-[11px] text-slate-400 font-mono tabular-nums capitalize">
                                    {v.vesselClass} · {v.parts.length} parts · {st.totalMassTons}t
                                  </div>
                                </div>
                                <span className="text-[10px] font-mono text-slate-400 shrink-0">
                                  {new Date(v.updatedAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>

                              <BlueprintPreview blueprint={v} width={300} height={92} />

                              <div className="flex items-center justify-between gap-2">
                                <button
                                  onClick={() => handleSelectVesselForEdit(v.id)}
                                  className="flex-1 py-1.5 px-3 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition-colors"
                                >
                                  {isCurrent ? 'Reload Save' : 'Load Ship'}
                                </button>
                                <button
                                  onClick={() => handleExportVesselJson(v)}
                                  title="Download JSON backup"
                                  className="p-1.5 rounded-md border border-slate-700 bg-[#142030] hover:bg-slate-800 text-slate-300"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => {
                                    setVessels((prev) => {
                                      const next = prev.filter((item) => item.id !== v.id);
                                      if (editingVessel.id === v.id && next[0]) {
                                        setEditingVessel(next[0]);
                                      }
                                      return next.length > 0 ? next : STARTER_VESSELS;
                                    });
                                  }}
                                  title="Delete saved ship"
                                  className="p-1.5 rounded-md border border-slate-700 bg-[#142030] hover:bg-red-500/20 text-slate-300 hover:text-red-400"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    <div className="text-xs font-mono uppercase tracking-wider text-slate-400">
                      Starter Templates ({starterVessels.length})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {starterVessels.map((v) => {
                        const st = computeVesselStats(v);
                        return (
                          <div
                            key={v.id}
                            className="rounded-lg border border-slate-800 bg-[#0E1724] p-3 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="font-semibold text-sm text-slate-100">{v.name}</div>
                              <span className="text-[11px] font-mono text-slate-400 capitalize">
                                {v.vesselClass} · {st.totalMassTons}t
                              </span>
                            </div>
                            <BlueprintPreview blueprint={v} width={300} height={84} />
                            <button
                              onClick={() => handleSelectVesselForEdit(v.id)}
                              className="w-full py-1.5 px-3 rounded-md bg-[#162336] hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors"
                            >
                              Load Template
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {scenarios.map((sc) => {
                    const isCurrent = sc.id === editingScenario.id;
                    return (
                      <div
                        key={sc.id}
                        className={`rounded-lg border p-3.5 flex flex-col justify-between gap-3 ${
                          isCurrent
                            ? 'border-amber-500/70 bg-[#142234]'
                            : 'border-slate-800 bg-[#0E1724]'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm text-slate-100">{sc.name}</span>
                            <span className="text-[10px] font-mono text-slate-400">
                              {sc.isStarter ? 'Preset' : 'Saved'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 mt-1 line-clamp-2">
                            {sc.description}
                          </p>
                          <div className="text-[11px] font-mono text-slate-400 mt-2">
                            {sc.enemies.length} enemies · {sc.weather.preset}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleSelectScenarioForEdit(sc.id)}
                            className="flex-1 py-1.5 px-3 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition-colors"
                          >
                            Load Scenario
                          </button>
                          <button
                            onClick={() => {
                              setEditingScenario(sc);
                              saveLastScenarioId(sc.id);
                              setLoadModalOpen(false);
                              setActiveTab('combat');
                            }}
                            className="py-1.5 px-3 rounded-md bg-[#B7CA79] hover:bg-[#C6D889] text-slate-950 text-xs font-bold transition-colors"
                          >
                            Battle
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
