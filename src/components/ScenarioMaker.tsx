import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CloudRain,
  Compass,
  Copy,
  Eye,
  Play,
  Plus,
  Save,
  Ship,
  Trash2,
  Waves,
  Wind,
  Zap,
} from 'lucide-react';
import {
  CombatScenario,
  EnemyBehavior,
  EnemyPlacement,
  TimeOfDay,
  VesselBlueprint,
  WeatherConfig,
  WeatherPreset,
} from '../types/naval';
import { computeVesselStats, sampleWaveHeightM } from '../utils/physics';
import { BlueprintPreview } from './BlueprintPreview';

interface ScenarioMakerProps {
  vessels: VesselBlueprint[];
  scenarios: CombatScenario[];
  activeScenario: CombatScenario;
  onChangeScenario: (scenario: CombatScenario) => void;
  onSelectScenario: (id: string) => void;
  onSaveScenario: (scenario: CombatScenario, asCopy?: boolean) => void;
  onDeleteScenario: (id: string) => void;
  onLaunchBattle: (scenario: CombatScenario) => void;
  hasUnsavedChanges: boolean;
  justSaved: boolean;
}

const WEATHER_PRESETS: Record<WeatherPreset, { label: string; config: WeatherConfig }> = {
  calm: {
    label: 'Calm Seas',
    config: {
      preset: 'calm',
      seaState: 0.8,
      waveHeightM: 0.6,
      windSpeedKnots: 6,
      windDirection: 1,
      fogDensity: 0.03,
      rainIntensity: 0,
      lightning: false,
      timeOfDay: 'day',
    },
  },
  moderate: {
    label: 'Moderate Swell',
    config: {
      preset: 'moderate',
      seaState: 2.5,
      waveHeightM: 2.2,
      windSpeedKnots: 18,
      windDirection: -1,
      fogDensity: 0.12,
      rainIntensity: 0,
      lightning: false,
      timeOfDay: 'day',
    },
  },
  gale: {
    label: 'Rough Gale',
    config: {
      preset: 'gale',
      seaState: 4.4,
      waveHeightM: 4.8,
      windSpeedKnots: 38,
      windDirection: -1,
      fogDensity: 0.28,
      rainIntensity: 0.65,
      lightning: false,
      timeOfDay: 'dusk',
    },
  },
  typhoon: {
    label: 'Typhoon Storm',
    config: {
      preset: 'typhoon',
      seaState: 6.0,
      waveHeightM: 7.8,
      windSpeedKnots: 58,
      windDirection: -1,
      fogDensity: 0.42,
      rainIntensity: 0.95,
      lightning: true,
      timeOfDay: 'night',
    },
  },
  foggy_squall: {
    label: 'Dense Fog Bank',
    config: {
      preset: 'foggy_squall',
      seaState: 1.8,
      waveHeightM: 1.4,
      windSpeedKnots: 11,
      windDirection: 1,
      fogDensity: 0.78,
      rainIntensity: 0.25,
      lightning: false,
      timeOfDay: 'dusk',
    },
  },
};

const BEHAVIOR_LABELS: Record<EnemyBehavior, { title: string; summary: string }> = {
  aggressive_charge: {
    title: 'Aggressive Charge',
    summary: 'Closes to short range at flank speed and fires relentlessly.',
  },
  broadside_skirmish: {
    title: 'Broadside Skirmish',
    summary: 'Maintains optimal mid-range gunnery distance while maneuvering.',
  },
  standoff_artillery: {
    title: 'Standoff Artillery',
    summary: 'Holds long range, lobbing high-arc salvos and cruise missiles.',
  },
  stealth_ambush: {
    title: 'Stealth Ambush',
    summary: 'Dives below periscope depth and stalks with acoustic torpedoes.',
  },
  carrier_support: {
    title: 'Carrier Stand-Off',
    summary: 'Keeps maximum separation while launching strike air squadrons.',
  },
};

export const ScenarioMaker: React.FC<ScenarioMakerProps> = ({
  vessels,
  scenarios,
  activeScenario,
  onChangeScenario,
  onSelectScenario,
  onSaveScenario,
  onDeleteScenario,
  onLaunchBattle,
  hasUnsavedChanges,
  justSaved,
}) => {
  const [selectedEnemyUid, setSelectedEnemyUid] = useState<string | null>(
    activeScenario.enemies[0]?.uid ?? null,
  );
  const [draggingUid, setDraggingUid] = useState<string | null>(null);
  const theaterCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const playerVessel = useMemo(
    () => vessels.find((v) => v.id === activeScenario.playerBlueprintId) ?? vessels[0],
    [vessels, activeScenario.playerBlueprintId],
  );

  const playerStats = useMemo(() => computeVesselStats(playerVessel), [playerVessel]);

  const selectedEnemy = useMemo(
    () => activeScenario.enemies.find((e) => e.uid === selectedEnemyUid) ?? null,
    [activeScenario.enemies, selectedEnemyUid],
  );

  const updateWeather = (patch: Partial<WeatherConfig>) => {
    onChangeScenario({
      ...activeScenario,
      weather: { ...activeScenario.weather, ...patch },
    });
  };

  const addEnemy = (blueprintId: string) => {
    const bp = vessels.find((v) => v.id === blueprintId) ?? vessels[0];
    const isSub = bp.vesselClass === 'submarine';
    const isCarrier = bp.vesselClass === 'carrier';
    const nextEnemy: EnemyPlacement = {
      uid: `enemy_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      blueprintId: bp.id,
      label: `${bp.name} #${activeScenario.enemies.length + 1}`,
      distanceM: isCarrier ? 4400 : Math.min(5500, 1700 + activeScenario.enemies.length * 750),
      depthM: isSub ? 45 : 0,
      behavior: isSub
        ? 'stealth_ambush'
        : isCarrier
          ? 'carrier_support'
          : bp.vesselClass === 'patrol'
            ? 'aggressive_charge'
            : 'broadside_skirmish',
      skillLevel: 'veteran',
    };
    onChangeScenario({
      ...activeScenario,
      enemies: [...activeScenario.enemies, nextEnemy],
    });
    setSelectedEnemyUid(nextEnemy.uid);
  };

  const updateEnemy = (uid: string, patch: Partial<EnemyPlacement>) => {
    onChangeScenario({
      ...activeScenario,
      enemies: activeScenario.enemies.map((e) => (e.uid === uid ? { ...e, ...patch } : e)),
    });
  };

  const removeEnemy = (uid: string) => {
    const remaining = activeScenario.enemies.filter((e) => e.uid !== uid);
    onChangeScenario({ ...activeScenario, enemies: remaining });
    if (selectedEnemyUid === uid) {
      setSelectedEnemyUid(remaining[0]?.uid ?? null);
    }
  };

  // Interactive Tactical Theater Map (Live Weather Waves + Drag-and-Drop Enemy Placement)
  useEffect(() => {
    let rafId = 0;
    const render = (now: number) => {
      const canvas = theaterCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const t = now * 0.001;
      const w = canvas.width;
      const h = canvas.height;
      const weather = activeScenario.weather;

      // Sky gradient by time of day
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.56);
      if (weather.timeOfDay === 'night') {
        skyGrad.addColorStop(0, '#040914');
        skyGrad.addColorStop(1, '#0F1C2E');
      } else if (weather.timeOfDay === 'dusk') {
        skyGrad.addColorStop(0, '#1B1C32');
        skyGrad.addColorStop(0.6, '#4B2B3A');
        skyGrad.addColorStop(1, '#854D27');
      } else {
        skyGrad.addColorStop(0, '#10253D');
        skyGrad.addColorStop(1, '#264969');
      }
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, h * 0.56);

      // Sea Surface Y
      const surfaceBaseY = h * 0.54;
      const maxRangeM = 6500;
      const minRangeM = 700;
      const xStart = 120;
      const xEnd = w - 45;

      const distToX = (distM: number) =>
        xStart + ((distM - minRangeM) / (maxRangeM - minRangeM)) * (xEnd - xStart);
      const depthToY = (depthM: number) => surfaceBaseY + (depthM / 150) * (h - surfaceBaseY - 24);

      // Draw animated wave surface & ocean body
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let px = 0; px <= w; px += 8) {
        const worldXM = px * 5;
        const wy = surfaceBaseY - sampleWaveHeightM(worldXM, t, weather) * 3.8;
        ctx.lineTo(px, wy);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      const seaGrad = ctx.createLinearGradient(0, surfaceBaseY, 0, h);
      seaGrad.addColorStop(0, 'rgba(14, 116, 144, 0.55)');
      seaGrad.addColorStop(0.35, 'rgba(12, 48, 76, 0.88)');
      seaGrad.addColorStop(1, '#06111D');
      ctx.fillStyle = seaGrad;
      ctx.fill();

      // Wave crest stroke
      ctx.beginPath();
      for (let px = 0; px <= w; px += 8) {
        const wy = surfaceBaseY - sampleWaveHeightM(px * 5, t, weather) * 3.8;
        if (px === 0) ctx.moveTo(px, wy);
        else ctx.lineTo(px, wy);
      }
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.65)';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Range grid lines
      ctx.font = '500 10px "JetBrains Mono", monospace';
      for (let d = 1000; d <= 6000; d += 1000) {
        const gx = distToX(d);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(gx, 18);
        ctx.lineTo(gx, h - 18);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
        ctx.fillText(`${(d / 1000).toFixed(0)}km`, gx - 12, h - 6);
      }

      // Rain overlay
      if (weather.rainIntensity > 0.05) {
        ctx.strokeStyle = `rgba(186, 230, 253, ${weather.rainIntensity * 0.35})`;
        ctx.lineWidth = 1;
        const count = Math.floor(weather.rainIntensity * 90);
        for (let i = 0; i < count; i++) {
          const rx = ((i * 97 + t * (280 + weather.windSpeedKnots * 4) * weather.windDirection) % w + w) % w;
          const ry = ((i * 61 + t * 440) % (h * 0.72));
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx + weather.windDirection * 6, ry + 14);
          ctx.stroke();
        }
      }

      // Fog veil
      if (weather.fogDensity > 0.02) {
        ctx.fillStyle = `rgba(203, 213, 225, ${weather.fogDensity * 0.45})`;
        ctx.fillRect(0, 0, w, surfaceBaseY + 12);
      }

      // Player Flagship Marker (Left)
      const pX = 64;
      const pY =
        activeScenario.playerSpawnDepthM > 0
          ? depthToY(activeScenario.playerSpawnDepthM)
          : surfaceBaseY - sampleWaveHeightM(0, t, weather) * 3.8;

      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.moveTo(pX - 24, pY + 4);
      ctx.lineTo(pX + 26, pY + 4);
      ctx.lineTo(pX + 18, pY - 10);
      ctx.lineTo(pX - 18, pY - 10);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#F8FAFC';
      ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(playerVessel.name, 14, pY - 18);

      // Enemy Markers
      for (const enemy of activeScenario.enemies) {
        const bp = vessels.find((v) => v.id === enemy.blueprintId);
        const ex = distToX(enemy.distanceM);
        const ey =
          enemy.depthM > 0
            ? depthToY(enemy.depthM)
            : surfaceBaseY - sampleWaveHeightM(enemy.distanceM * 0.25, t, weather) * 3.8;

        const isSel = enemy.uid === selectedEnemyUid;

        ctx.save();
        ctx.translate(ex, ey);
        ctx.fillStyle = isSel ? '#F59E0B' : '#EF4444';
        ctx.beginPath();
        ctx.moveTo(-18, 4);
        ctx.lineTo(18, 4);
        ctx.lineTo(12, -8);
        ctx.lineTo(-14, -8);
        ctx.closePath();
        ctx.fill();

        if (isSel) {
          ctx.strokeStyle = '#FDE68A';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(0, -2, 24, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.fillStyle = '#F1F5F9';
        ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(enemy.label, 0, -16);
        ctx.fillStyle = '#94A3B8';
        ctx.font = '400 10px "JetBrains Mono", monospace';
        ctx.fillText(
          `${bp?.vesselClass ?? 'ship'} · ${Math.round(enemy.distanceM)}m${
            enemy.depthM > 0 ? ` · -${Math.round(enemy.depthM)}m` : ''
          }`,
          0,
          18,
        );
        ctx.restore();
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [activeScenario, vessels, playerVessel.name, selectedEnemyUid]);

  const handleTheaterPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = theaterCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const py = ((e.clientY - rect.top) / rect.height) * canvas.height;

    const surfaceBaseY = canvas.height * 0.54;
    const xStart = 120;
    const xEnd = canvas.width - 45;
    const distToX = (distM: number) => xStart + ((distM - 700) / (6500 - 700)) * (xEnd - xStart);
    const depthToY = (depthM: number) =>
      surfaceBaseY + (depthM / 150) * (canvas.height - surfaceBaseY - 24);

    let hitUid: string | null = null;
    let bestDist = 34;
    for (const enemy of activeScenario.enemies) {
      const ex = distToX(enemy.distanceM);
      const ey = enemy.depthM > 0 ? depthToY(enemy.depthM) : surfaceBaseY;
      const d = Math.hypot(px - ex, py - ey);
      if (d < bestDist) {
        bestDist = d;
        hitUid = enemy.uid;
      }
    }
    if (hitUid) {
      setSelectedEnemyUid(hitUid);
      setDraggingUid(hitUid);
      canvas.setPointerCapture(e.pointerId);
    }
  };

  const handleTheaterPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingUid) return;
    const canvas = theaterCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const py = ((e.clientY - rect.top) / rect.height) * canvas.height;

    const xStart = 120;
    const xEnd = canvas.width - 45;
    const ratioX = Math.max(0, Math.min(1, (px - xStart) / (xEnd - xStart)));
    const nextDist = Math.round((700 + ratioX * (6500 - 700)) / 50) * 50;

    const target = activeScenario.enemies.find((en) => en.uid === draggingUid);
    if (!target) return;
    const bp = vessels.find((v) => v.id === target.blueprintId);
    const canSubmerge = bp?.vesselClass === 'submarine';

    let nextDepth = 0;
    if (canSubmerge) {
      const surfaceBaseY = canvas.height * 0.54;
      const ratioY = Math.max(0, Math.min(1, (py - surfaceBaseY) / (canvas.height - surfaceBaseY - 24)));
      nextDepth = Math.round((ratioY * 140) / 5) * 5;
    }

    updateEnemy(draggingUid, { distanceM: nextDist, depthM: nextDepth });
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-6 space-y-6">
      {/* Top Action Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-slate-100">
              Combat Scenario Maker
            </h1>
            <p className="text-sm text-slate-400">
              Choose your custom vessel, position enemy fleets on the engagement theater, and dial in sea conditions.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Load Scenario"
            value={activeScenario.id}
            onChange={(e) => {
              onSelectScenario(e.target.value);
              setSelectedEnemyUid(null);
            }}
            className="bg-[#111C2B] border border-slate-700 rounded-lg px-3 py-2 text-xs font-medium text-slate-100"
          >
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <button
            onClick={() => onSaveScenario(activeScenario, true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#111C2B] hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" />
            Save Copy
          </button>

          <button
            onClick={() => onSaveScenario(activeScenario, false)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              justSaved
                ? 'bg-emerald-600 text-white'
                : 'bg-[#162336] hover:bg-slate-700 border border-slate-600 text-slate-100'
            }`}
          >
            {justSaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
            {justSaved ? 'Saved' : hasUnsavedChanges ? 'Save Scenario*' : 'Save Scenario'}
          </button>

          {scenarios.length > 1 && (
            <button
              onClick={() => onDeleteScenario(activeScenario.id)}
              title="Delete scenario"
              className="p-2 rounded-lg border border-slate-800 text-slate-400 hover:text-red-400 hover:border-red-500/40 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          <button
            onClick={() => onLaunchBattle(activeScenario)}
            disabled={activeScenario.enemies.length === 0}
            className="flex items-center gap-2 px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-bold transition-colors whitespace-nowrap"
          >
            <Play className="w-4 h-4 fill-current" />
            Launch Battle
          </button>
        </div>
      </div>

      {/* Main 3-Column Builder Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Column 1: Scenario Info & Player Flagship Selection (4 cols) */}
        <div className="lg:col-span-4 space-y-5">
          <section className="rounded-xl border border-slate-800 bg-[#0E1726] p-4 space-y-3">
            <h2 className="font-display text-lg font-semibold text-slate-100">
              01. Mission Brief &amp; Flagship
            </h2>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-400">Scenario Name</span>
              <input
                type="text"
                value={activeScenario.name}
                onChange={(e) => onChangeScenario({ ...activeScenario, name: e.target.value })}
                className="w-full bg-[#09111B] border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-400">Your Command Vessel (Any Saved Boat)</span>
              <select
                value={activeScenario.playerBlueprintId}
                onChange={(e) => {
                  const nextBp = vessels.find((v) => v.id === e.target.value);
                  onChangeScenario({
                    ...activeScenario,
                    playerBlueprintId: e.target.value,
                    playerSpawnDepthM: nextBp?.vesselClass === 'submarine' ? 25 : 0,
                  });
                }}
                className="w-full bg-[#09111B] border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-500"
              >
                {vessels.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.vesselClass}) {v.isStarter ? '' : '· Custom'}
                  </option>
                ))}
              </select>
            </label>

            <BlueprintPreview blueprint={playerVessel} width={340} height={115} />

            <div className="flex items-center justify-between text-xs font-mono text-slate-400 tabular-nums">
              <span>{playerStats.totalMassTons} t</span>
              <span aria-hidden="true">·</span>
              <span>{playerStats.maxSpeedKnots} kts</span>
              <span aria-hidden="true">·</span>
              <span>{playerStats.weaponCount} weapons</span>
              <span aria-hidden="true">·</span>
              <span>{playerStats.totalHp} HP</span>
            </div>

            {playerStats.canSubmerge && (
              <label className="block space-y-1 text-xs pt-2 border-t border-slate-800">
                <div className="flex justify-between text-slate-400">
                  <span>Starting Dive Depth</span>
                  <span className="font-mono text-sky-400 tabular-nums">
                    {activeScenario.playerSpawnDepthM} m
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.min(140, playerStats.maxDiveDepthM)}
                  step={5}
                  value={activeScenario.playerSpawnDepthM}
                  onChange={(e) =>
                    onChangeScenario({
                      ...activeScenario,
                      playerSpawnDepthM: Number(e.target.value),
                    })
                  }
                  className="w-full accent-sky-500"
                />
              </label>
            )}

            <label className="block space-y-1 text-xs pt-2 border-t border-slate-800">
              <span className="text-slate-400">Allied Escort Vessel (Optional AI Wingman)</span>
              <select
                value={activeScenario.escortBlueprintId ?? ''}
                onChange={(e) =>
                  onChangeScenario({
                    ...activeScenario,
                    escortBlueprintId: e.target.value || null,
                  })
                }
                className="w-full bg-[#09111B] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
              >
                <option value="">None (Solo Flagship)</option>
                {vessels.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.vesselClass})
                  </option>
                ))}
              </select>
            </label>
          </section>

          {/* Weather & Sea Conditions */}
          <section className="rounded-xl border border-slate-800 bg-[#0E1726] p-4 space-y-3.5">
            <h2 className="font-display text-lg font-semibold text-slate-100 flex items-center gap-2">
              <CloudRain className="w-4 h-4 text-sky-400" />
              02. Weather &amp; Sea State
            </h2>

            {/* Preset Buttons */}
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(WEATHER_PRESETS) as WeatherPreset[]).map((presetKey) => (
                <button
                  key={presetKey}
                  onClick={() => updateWeather(WEATHER_PRESETS[presetKey].config)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    activeScenario.weather.preset === presetKey
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'bg-[#132033] text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {WEATHER_PRESETS[presetKey].label}
                </button>
              ))}
            </div>

            {/* Granular Physics Sliders */}
            <div className="space-y-3 pt-1">
              <label className="block space-y-1 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <Waves className="w-3.5 h-3.5 text-sky-400" /> Wave Height / Sea State
                  </span>
                  <span className="font-mono text-sky-400 tabular-nums">
                    {activeScenario.weather.waveHeightM.toFixed(1)} m (SS {activeScenario.weather.seaState.toFixed(1)})
                  </span>
                </div>
                <input
                  type="range"
                  min={0.3}
                  max={8.5}
                  step={0.1}
                  value={activeScenario.weather.waveHeightM}
                  onChange={(e) => {
                    const wh = Number(e.target.value);
                    updateWeather({
                      waveHeightM: wh,
                      seaState: Math.min(6, Math.round((wh / 1.35) * 10) / 10),
                    });
                  }}
                  className="w-full accent-sky-500"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <Wind className="w-3.5 h-3.5 text-amber-400" /> Wind Speed
                  </span>
                  <span className="font-mono text-amber-400 tabular-nums">
                    {activeScenario.weather.windSpeedKnots} kts{' '}
                    {activeScenario.weather.windDirection === -1 ? '← Headwind' : 'Tailwind →'}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={65}
                  step={1}
                  value={activeScenario.weather.windSpeedKnots}
                  onChange={(e) => updateWeather({ windSpeedKnots: Number(e.target.value) })}
                  className="w-full accent-amber-500"
                />
              </label>

              <div className="flex items-center justify-between text-xs text-slate-300">
                <span className="flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5 text-slate-400" /> Wind Direction
                </span>
                <div className="inline-flex rounded-lg bg-[#09111B] p-0.5 border border-slate-800">
                  <button
                    onClick={() => updateWeather({ windDirection: -1 })}
                    className={`px-2.5 py-1 rounded text-xs ${
                      activeScenario.weather.windDirection === -1
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    Headwind ←
                  </button>
                  <button
                    onClick={() => updateWeather({ windDirection: 1 })}
                    className={`px-2.5 py-1 rounded text-xs ${
                      activeScenario.weather.windDirection === 1
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    Tailwind →
                  </button>
                </div>
              </div>

              <label className="block space-y-1 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-slate-400" /> Fog Density
                  </span>
                  <span className="font-mono text-slate-200 tabular-nums">
                    {Math.round(activeScenario.weather.fogDensity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.85}
                  step={0.05}
                  value={activeScenario.weather.fogDensity}
                  onChange={(e) => updateWeather({ fogDensity: Number(e.target.value) })}
                  className="w-full accent-slate-400"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span>Rain Squall</span>
                  <span className="font-mono text-slate-200 tabular-nums">
                    {Math.round(activeScenario.weather.rainIntensity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={activeScenario.weather.rainIntensity}
                  onChange={(e) => updateWeather({ rainIntensity: Number(e.target.value) })}
                  className="w-full accent-sky-400"
                />
              </label>

              <div className="flex items-center justify-between pt-1">
                <div className="inline-flex rounded-lg bg-[#09111B] p-0.5 border border-slate-800 text-xs">
                  {(['day', 'dusk', 'night'] as TimeOfDay[]).map((tod) => (
                    <button
                      key={tod}
                      onClick={() => updateWeather({ timeOfDay: tod })}
                      className={`px-2.5 py-1 rounded capitalize ${
                        activeScenario.weather.timeOfDay === tod
                          ? 'bg-slate-700 text-white'
                          : 'text-slate-400'
                      }`}
                    >
                      {tod}
                    </button>
                  ))}
                </div>

                <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeScenario.weather.lightning}
                    onChange={(e) => updateWeather({ lightning: e.target.checked })}
                    className="accent-amber-500"
                  />
                  <Zap className="w-3.5 h-3.5 text-amber-400" />
                  Lightning
                </label>
              </div>
            </div>
          </section>
        </div>

        {/* Column 2 & 3: Tactical Theater Placement Map & Enemy Fleet Roster (8 cols) */}
        <div className="lg:col-span-8 space-y-5">
          {/* Interactive Engagement Theater */}
          <section className="rounded-xl border border-slate-800 bg-[#0E1726] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-100">
                  03. Tactical Engagement Theater
                </h2>
                <p className="text-xs text-slate-400">
                  Drag enemy markers horizontally to set combat distance (or vertically into the deep zone for submarines).
                </p>
              </div>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {activeScenario.enemies.length} hostile vessels
              </span>
            </div>

            <canvas
              ref={theaterCanvasRef}
              width={860}
              height={320}
              onPointerDown={handleTheaterPointerDown}
              onPointerMove={handleTheaterPointerMove}
              onPointerUp={() => setDraggingUid(null)}
              onPointerCancel={() => setDraggingUid(null)}
              className="w-full h-auto rounded-lg border border-slate-800 cursor-grab active:cursor-grabbing block"
            />
          </section>

          {/* Add Enemy Fleet Buttons + Roster & Behavior Config */}
          <section className="rounded-xl border border-slate-800 bg-[#0E1726] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-lg font-semibold text-slate-100 flex items-center gap-2">
                <Ship className="w-4 h-4 text-red-400" />
                04. Enemy Fleet Composition &amp; AI Behaviors
              </h2>

              <div className="flex flex-wrap items-center gap-1.5">
                {vessels.slice(0, 4).map((v) => (
                  <button
                    key={v.id}
                    onClick={() => addEnemy(v.id)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#162336] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3 text-amber-400" />
                    {v.name}
                  </button>
                ))}
                <select
                  aria-label="Add any vessel to enemy fleet"
                  value=""
                  onChange={(e) => {
                    if (e.target.value) addEnemy(e.target.value);
                  }}
                  className="bg-[#09111B] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <option value="">+ Add Any Vessel...</option>
                  {vessels.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.vesselClass})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {activeScenario.enemies.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-700 p-6 text-center text-sm text-slate-400">
                No enemy ships added yet. Use the buttons above to deploy hostile vessels into the theater.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {activeScenario.enemies.map((enemy) => {
                  const bp = vessels.find((v) => v.id === enemy.blueprintId) ?? vessels[0];
                  const isSelected = enemy.uid === selectedEnemy?.uid;
                  return (
                    <div
                      key={enemy.uid}
                      onClick={() => setSelectedEnemyUid(enemy.uid)}
                      className={`rounded-xl border p-3.5 space-y-3 cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-[#142238] border-amber-500/60'
                          : 'bg-[#111B2B] border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="text"
                          value={enemy.label}
                          onChange={(e) => updateEnemy(enemy.uid, { label: e.target.value })}
                          onClick={(e) => e.stopPropagation()}
                          className="bg-transparent border-b border-transparent focus:border-amber-500 text-sm font-semibold text-slate-100 focus:outline-none min-w-0 flex-1"
                        />
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            removeEnemy(enemy.uid);
                          }}
                          title="Remove enemy ship"
                          className="p-1 rounded text-slate-400 hover:text-red-400"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <label className="space-y-1">
                          <span className="text-slate-400 block">Hull Blueprint</span>
                          <select
                            value={enemy.blueprintId}
                            onChange={(e) => {
                              const nextBp = vessels.find((v) => v.id === e.target.value);
                              updateEnemy(enemy.uid, {
                                blueprintId: e.target.value,
                                depthM: nextBp?.vesselClass === 'submarine' ? 45 : 0,
                              });
                            }}
                            className="w-full bg-[#09111B] border border-slate-700 rounded-md px-2 py-1 text-slate-100"
                          >
                            {vessels.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.name} ({v.vesselClass})
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="space-y-1">
                          <span className="text-slate-400 block">AI Behavior</span>
                          <select
                            value={enemy.behavior}
                            onChange={(e) =>
                              updateEnemy(enemy.uid, { behavior: e.target.value as EnemyBehavior })
                            }
                            className="w-full bg-[#09111B] border border-slate-700 rounded-md px-2 py-1 text-slate-100"
                          >
                            {(Object.keys(BEHAVIOR_LABELS) as EnemyBehavior[]).map((b) => (
                              <option key={b} value={b}>
                                {BEHAVIOR_LABELS[b].title}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                        <label className="space-y-1">
                          <div className="flex justify-between text-slate-400">
                            <span>Range</span>
                            <span className="text-slate-200">{enemy.distanceM} m</span>
                          </div>
                          <input
                            type="range"
                            min={750}
                            max={6400}
                            step={50}
                            value={enemy.distanceM}
                            onChange={(e) =>
                              updateEnemy(enemy.uid, { distanceM: Number(e.target.value) })
                            }
                            className="w-full accent-amber-500"
                          />
                        </label>

                        <label className="space-y-1">
                          <div className="flex justify-between text-slate-400">
                            <span>Skill</span>
                            <span className="text-slate-200 capitalize">{enemy.skillLevel}</span>
                          </div>
                          <select
                            value={enemy.skillLevel}
                            onChange={(e) =>
                              updateEnemy(enemy.uid, {
                                skillLevel: e.target.value as EnemyPlacement['skillLevel'],
                              })
                            }
                            className="w-full bg-[#09111B] border border-slate-700 rounded-md px-2 py-1 text-slate-100 font-sans"
                          >
                            <option value="rookie">Rookie Crew</option>
                            <option value="veteran">Veteran Crew</option>
                            <option value="ace">Ace Crew</option>
                          </select>
                        </label>
                      </div>

                      {bp.vesselClass === 'submarine' && (
                        <label className="block space-y-1 text-xs font-mono tabular-nums">
                          <div className="flex justify-between text-slate-400">
                            <span>Submerged Depth</span>
                            <span className="text-sky-400">{enemy.depthM} m</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={135}
                            step={5}
                            value={enemy.depthM}
                            onChange={(e) =>
                              updateEnemy(enemy.uid, { depthM: Number(e.target.value) })
                            }
                            className="w-full accent-sky-500"
                          />
                        </label>
                      )}

                      <p className="text-[11px] text-slate-400">
                        {BEHAVIOR_LABELS[enemy.behavior].summary}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
