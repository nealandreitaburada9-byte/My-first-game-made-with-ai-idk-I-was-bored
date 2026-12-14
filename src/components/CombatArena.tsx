import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  Focus,
  Pause,
  Plane,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Waves,
  Wrench,
} from 'lucide-react';
import { ARMOR_MATERIAL_MULTIPLIERS, PARTS_BY_ID } from '../data/partsCatalog';
import {
  AmmoType,
  CombatScenario,
  EnemyBehavior,
  PlacedPart,
  VesselBlueprint,
  VesselPhysicsStats,
  WeatherConfig,
  WeaponKind,
} from '../types/naval';
import { drawMoldedHull, getHullGridBounds } from '../utils/hullGeometry';
import { computeVesselStats, sampleWaveHeightM, sampleWaveSlopeRad } from '../utils/physics';
import { navalAudio } from '../utils/sound';
import { drawPlacedPart } from '../utils/vesselRenderer';

interface CombatArenaProps {
  scenario: CombatScenario;
  vessels: VesselBlueprint[];
  onExitToScenario: () => void;
  onExitToShipyard: () => void;
}

interface RuntimePartState {
  placed: PlacedPart;
  hp: number;
  maxHp: number;
  armorMm: number;
  cooldownSec: number;
  aimAngleRad: number;
  offline: boolean;
  wasDamagedAlerted?: boolean;
  ammoCookedOff?: boolean;
}

interface HullBreach {
  relX: number;
  relY: number;
  radius: number;
  jaggedPts: { ang: number; rMult: number }[];
  patched: boolean;
  leakingWater: boolean;
}

interface RuntimeShip {
  uid: string;
  team: 'player' | 'enemy';
  isPlayerControlled: boolean;
  label: string;
  blueprint: VesselBlueprint;
  stats: VesselPhysicsStats;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pitchRad: number;
  facing: 1 | -1;
  throttle: number;
  targetDepthM: number;
  flooding: number;
  sinking: boolean;
  sunk: boolean;
  sinkTimer: number;
  behavior: EnemyBehavior;
  skillLevel: 'rookie' | 'veteran' | 'ace';
  parts: RuntimePartState[];
  totalHp: number;
  maxTotalHp: number;
  breachHoles: HullBreach[];
  airLaunchCooldownSec: number;
  repairKitsRemaining: number;
  repairActiveSec: number;
}

interface Projectile {
  id: number;
  team: 'player' | 'enemy';
  kind: WeaponKind;
  ammo: AmmoType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  splashRadius: number;
  caliberMm: number;
  ageSec: number;
  maxAgeSec: number;
  targetUid?: string;
  detonationDepthM?: number;
  trail: { x: number; y: number }[];
}

interface StrikeAircraft {
  id: number;
  team: 'player' | 'enemy';
  carrierUid: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  ammoLeft: number;
  state: 'takeoff' | 'climb' | 'attack' | 'rtb';
  ageSec: number;
  targetUid?: string;
  cooldownSec: number;
  trail: { x: number; y: number }[];
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: 'splash' | 'droplet' | 'mist' | 'foam' | 'smoke' | 'fire' | 'bubble' | 'muzzle' | 'ring';
}

interface WaterPlume {
  x: number;
  baseY: number;
  maxHeightM: number;
  widthM: number;
  life: number;
  maxLife: number;
  driftVx: number;
  seed: number;
  subsurface?: boolean;
}

const WORLD_MIN_X = -600;
const WORLD_MAX_X = 7400;
const PX_PER_METER = 1.65;
const GRAVITY = 28;

type WeaponGroup = 'all' | 'guns' | 'missiles' | 'torpedoes' | 'depth' | 'aircraft';
type CameraMode = 'ship' | 'target' | 'aircraft' | 'free';

const TELEGRAPH_STOPS = [
  { id: 'astern2', label: 'ASTERN 2/2', val: -0.7, tone: 'red' as const },
  { id: 'astern1', label: 'ASTERN 1/2', val: -0.35, tone: 'red' as const },
  { id: 'stop', label: 'STOP', val: 0, tone: 'amber' as const },
  { id: 'ahead1', label: 'AHEAD 1/3', val: 0.35, tone: 'green' as const },
  { id: 'ahead2', label: 'AHEAD 2/3', val: 0.68, tone: 'green' as const },
  { id: 'ahead3', label: 'AHEAD 3/3', val: 1.0, tone: 'green' as const },
];

function solveIdealElevationDeg(distM: number, muzzleVelocity: number, windDriftFactor = 0): number {
  const safeV = Math.max(40, muzzleVelocity + windDriftFactor);
  const ratio = (GRAVITY * Math.max(25, distM)) / (safeV * safeV);
  if (ratio >= 0.995) return 45;
  const rad = 0.5 * Math.asin(Math.max(0.01, ratio));
  return Math.max(1, Math.min(72, Math.round((rad * 180) / Math.PI)));
}

type SubsystemStatus = 'ok' | 'dmg' | 'off' | 'none';

function summarizeGroupStatus(parts: RuntimePartState[]): SubsystemStatus {
  if (parts.length === 0) return 'none';
  const onlineCount = parts.filter((p) => !p.offline && p.hp > 0).length;
  if (onlineCount === 0) return 'off';
  const anyDamagedOrOffline = parts.some((p) => p.offline || p.hp / p.maxHp < 0.65);
  return anyDamagedOrOffline ? 'dmg' : 'ok';
}

function computeShipSubsystems(ship: RuntimeShip) {
  const engParts: RuntimePartState[] = [];
  const wpnParts: RuntimePartState[] = [];
  const radarParts: RuntimePartState[] = [];
  const sonarParts: RuntimePartState[] = [];
  const ammoParts: RuntimePartState[] = [];

  let maxThrust = 0;
  let activeThrust = 0;
  let powerGen = 0;
  let powerCons = 0;
  let onlineAmmoRacks = 0;
  let radarRangeM = 2800; // visual lookout fallback when radar offline
  let sonarRangeM = 1200; // passive hydrophone fallback when sonar offline

  for (const ps of ship.parts) {
    const def = PARTS_BY_ID[ps.placed.partId];
    if (!def) continue;
    const isOnline = !ps.offline && ps.hp > 0;
    const hpFrac = ps.maxHp > 0 ? ps.hp / ps.maxHp : 0;
    const perfScale = !isOnline ? 0 : hpFrac < 0.65 ? 0.45 + 0.55 * (hpFrac / 0.65) : 1;

    if (def.thrustKn > 0) {
      engParts.push(ps);
      const oc = (ps.placed.custom.overclockPercent || 100) / 100;
      maxThrust += def.thrustKn * oc;
      if (isOnline) {
        activeThrust += def.thrustKn * oc * perfScale;
      }
    }

    if (def.powerDelta > 0) {
      if (isOnline) {
        const oc = def.thrustKn > 0 ? (ps.placed.custom.overclockPercent || 100) / 100 : 1;
        powerGen += def.powerDelta * oc * perfScale;
      }
    } else if (def.powerDelta < 0 && isOnline) {
      powerCons += Math.abs(def.powerDelta);
    }

    if (def.weapon) wpnParts.push(ps);
    if (def.radarRangeKm) {
      radarParts.push(ps);
      if (isOnline) {
        radarRangeM = Math.max(radarRangeM, (def.radarRangeKm + 3) * 1000 * (0.55 + 0.45 * perfScale));
      }
    }
    if (def.sonarRangeKm) {
      sonarParts.push(ps);
      if (isOnline) {
        sonarRangeM = Math.max(sonarRangeM, (def.sonarRangeKm + 2) * 1000 * (0.55 + 0.45 * perfScale));
      }
    }
    if (def.shape === 'ammo_rack') {
      ammoParts.push(ps);
      if (isOnline) onlineAmmoRacks += 1;
    }
  }

  const propFactor = maxThrust > 0 ? activeThrust / maxThrust : 0.45;
  const powerEfficiency = powerCons <= 0 || powerGen >= powerCons ? 1 : Math.max(0.28, powerGen / powerCons);
  const engStatus = summarizeGroupStatus(engParts);
  const wpnStatus = summarizeGroupStatus(wpnParts);
  const radarStatus = summarizeGroupStatus(radarParts);
  const sonarStatus = summarizeGroupStatus(sonarParts);
  const ammoStatus = summarizeGroupStatus(ammoParts);

  const radarOnline = radarParts.length === 0 || radarStatus !== 'off';
  const sonarOnline = sonarParts.length === 0 || sonarStatus !== 'off';
  const ammoReloadMult =
    ammoParts.length === 0
      ? 1
      : onlineAmmoRacks > 0
        ? 1 + Math.min(0.35, onlineAmmoRacks * 0.14)
        : 0.45;

  const offlineCount = ship.parts.filter((p) => p.offline || p.hp <= 0).length;
  const damagedCount = ship.parts.filter((p) => !p.offline && p.hp > 0 && p.hp / p.maxHp < 0.65).length;

  return {
    propFactor,
    powerEfficiency,
    engStatus,
    wpnStatus,
    radarStatus,
    sonarStatus,
    ammoStatus,
    radarOnline,
    sonarOnline,
    radarRangeM,
    sonarRangeM,
    ammoReloadMult,
    offlineCount,
    damagedCount,
  };
}

export const CombatArena: React.FC<CombatArenaProps> = ({
  scenario,
  vessels,
  onExitToScenario,
  onExitToShipyard,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const elevTrackRef = useRef<HTMLDivElement | null>(null);

  const [canvasSize, setCanvasSize] = useState({ width: 1280, height: 640 });
  const [paused, setPaused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [timeScale, setTimeScale] = useState<1 | 2>(1);
  const [muted, setMuted] = useState(navalAudio.muted);
  const [vibrateEnabled, setVibrateEnabled] = useState(true);
  const [aimAuto, setAimAuto] = useState(false);
  const [manualElevDeg, setManualElevDeg] = useState(18);
  const [activeWeaponGroup, setActiveWeaponGroup] = useState<WeaponGroup>('all');
  const [cameraMode, setCameraMode] = useState<CameraMode>('ship');
  const [targetEnemyIdx, setTargetEnemyIdx] = useState(0);
  const [battleOutcome, setBattleOutcome] = useState<'active' | 'victory' | 'defeat'>('active');

  const [hud, setHud] = useState({
    playerHp: 100,
    playerMaxHp: 100,
    playerWounded: 0,
    speedKnots: 0,
    throttle: 1.0,
    depthM: 0,
    targetDepthM: 0,
    floodingPct: 0,
    canSubmerge: false,
    maxDiveM: 0,
    hasCarrierAir: false,
    airborneCount: 0,
    airCapacity: 0,
    airCooldownSec: 0,
    hasMissiles: false,
    hasTorpedoes: false,
    hasDepth: false,
    targetLabel: 'ENEMY',
    targetHp: 100,
    targetMaxHp: 100,
    targetWounded: 0,
    targetFloodingPct: 0,
    targetDistanceM: 1200,
    idealElevDeg: 14,
    primaryCaliberMm: 127,
    enemiesRemaining: scenario.enemies.length,
    enemiesTotal: scenario.enemies.length,
    shotsFired: 0,
    hitsLanded: 0,
    damageDealt: 0,
    repairKitsRemaining: 1,
    repairActiveSec: 0,
    needsRepair: false,
    activeBreaches: 0,
    engStatus: 'ok' as 'ok' | 'dmg' | 'off' | 'none',
    wpnStatus: 'ok' as 'ok' | 'dmg' | 'off' | 'none',
    radarStatus: 'ok' as 'ok' | 'dmg' | 'off' | 'none',
    ammoStatus: 'ok' as 'ok' | 'dmg' | 'off' | 'none',
    radarOnline: true,
    offlineCount: 0,
    damagedCount: 0,
    alertBanner: null as { text: string; kind: 'warning' | 'critical' | 'repair' } | null,
  });

  const simRef = useRef<{
    ships: RuntimeShip[];
    projectiles: Projectile[];
    aircraft: StrikeAircraft[];
    particles: Particle[];
    plumes: WaterPlume[];
    cameraX: number;
    cameraY: number;
    shakeIntensity: number;
    shakeX: number;
    shakeY: number;
    lastVibrateMs: number;
    mouseWorldX: number;
    mouseWorldY: number;
    mouseDown: boolean;
    fireButtonDown: boolean;
    launchAirQueued: number;
    keys: Record<string, boolean>;
    timeSec: number;
    nextId: number;
    shotsFired: number;
    hitsLanded: number;
    damageDealt: number;
    lightningAlpha: number;
    sonarTimer: number;
    alertBanner: { text: string; kind: 'warning' | 'critical' | 'repair'; timer: number } | null;
  } | null>(null);

  const playerBlueprint = useMemo(
    () => vessels.find((v) => v.id === scenario.playerBlueprintId) ?? vessels[0],
    [vessels, scenario.playerBlueprintId],
  );

  // Measure live canvas container so rendering & pointer coordinates are 1:1
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.floor(entry.contentRect.width));
        const h = Math.max(260, Math.floor(entry.contentRect.height));
        setCanvasSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const initSimulation = () => {
    const buildShip = (
      uid: string,
      team: 'player' | 'enemy',
      isPlayerControlled: boolean,
      label: string,
      bp: VesselBlueprint,
      x: number,
      depthM: number,
      facing: 1 | -1,
      behavior: EnemyBehavior,
      skillLevel: 'rookie' | 'veteran' | 'ace',
    ): RuntimeShip => {
      const stats = computeVesselStats(bp);
      const parts: RuntimePartState[] = bp.parts.map((placed) => {
        const def = PARTS_BY_ID[placed.partId];
        const mat = ARMOR_MATERIAL_MULTIPLIERS[placed.custom.armorMaterial];
        const maxHp = def ? Math.round(def.hp * mat.hpMult + placed.custom.armorBoostMm * 1.6) : 100;
        const armorMm = def ? Math.round(def.armorBase * mat.armorMult + placed.custom.armorBoostMm) : 30;
        return {
          placed,
          hp: maxHp,
          maxHp,
          armorMm,
          cooldownSec: Math.random() * 0.45,
          aimAngleRad: -0.25,
          offline: false,
        };
      });
      // Include molded hull structural HP so hull shots still reflect accurate ship integrity
      const partsHp = parts.reduce((acc, p) => acc + p.maxHp, 0);
      const maxTotalHp = Math.max(partsHp, stats.totalHp);
      return {
        uid,
        team,
        isPlayerControlled,
        label,
        blueprint: bp,
        stats,
        x,
        y: -depthM,
        vx: 0,
        vy: 0,
        pitchRad: 0,
        facing,
        throttle: isPlayerControlled ? 0.68 : 0.35,
        targetDepthM: depthM,
        flooding: 0,
        sinking: stats.buoyancyRatio < 0.98,
        sunk: false,
        sinkTimer: 0,
        behavior,
        skillLevel,
        parts,
        totalHp: maxTotalHp,
        maxTotalHp,
        breachHoles: [],
        airLaunchCooldownSec: 0,
        repairKitsRemaining: stats.repairKits,
        repairActiveSec: 0,
      };
    };

    const ships: RuntimeShip[] = [];
    ships.push(
      buildShip(
        'player_flagship',
        'player',
        true,
        playerBlueprint.name,
        playerBlueprint,
        120,
        scenario.playerSpawnDepthM,
        1,
        'broadside_skirmish',
        'ace',
      ),
    );

    if (scenario.escortBlueprintId) {
      const escortBp = vessels.find((v) => v.id === scenario.escortBlueprintId);
      if (escortBp) {
        ships.push(
          buildShip(
            'player_escort',
            'player',
            false,
            `${escortBp.name} (Escort)`,
            escortBp,
            -90,
            escortBp.vesselClass === 'submarine' ? 20 : 0,
            1,
            'broadside_skirmish',
            'veteran',
          ),
        );
      }
    }

    for (const enemy of scenario.enemies) {
      const bp = vessels.find((v) => v.id === enemy.blueprintId) ?? vessels[0];
      ships.push(
        buildShip(
          enemy.uid,
          'enemy',
          false,
          enemy.label,
          bp,
          120 + enemy.distanceM,
          enemy.depthM,
          -1,
          enemy.behavior,
          enemy.skillLevel,
        ),
      );
    }

    simRef.current = {
      ships,
      projectiles: [],
      aircraft: [],
      particles: [],
      plumes: [],
      cameraX: 120,
      cameraY: -scenario.playerSpawnDepthM * 0.85,
      shakeIntensity: 0,
      shakeX: 0,
      shakeY: 0,
      lastVibrateMs: 0,
      mouseWorldX: 1600,
      mouseWorldY: 40,
      mouseDown: false,
      fireButtonDown: false,
      launchAirQueued: 0,
      keys: {},
      timeSec: 0,
      nextId: 1,
      shotsFired: 0,
      hitsLanded: 0,
      damageDealt: 0,
      lightningAlpha: 0,
      sonarTimer: 0,
      alertBanner: null,
    };
    setMenuOpen(false);
    setPaused(false);
    setBattleOutcome('active');
  };

  const triggerRepairKit = () => {
    const sim = simRef.current;
    if (!sim) return;
    const ship = sim.ships[0];
    if (!ship || ship.sunk || ship.sinking) return;
    const enemyAlive = sim.ships.some((s) => s.team === 'enemy' && !s.sunk);
    if (!enemyAlive) return;
    if (ship.repairKitsRemaining <= 0 || ship.repairActiveSec > 0) return;

    const needsFix =
      ship.parts.some((ps) => ps.offline || ps.hp < ps.maxHp * 0.98) ||
      ship.breachHoles.some((h) => !h.patched) ||
      ship.flooding > 0.01;
    if (!needsFix) {
      sim.alertBanner = {
        text: 'ALL SYSTEMS & HULL INTACT — NO REPAIR NEEDED',
        kind: 'repair',
        timer: 2.2,
      };
      return;
    }

    ship.repairKitsRemaining -= 1;
    ship.repairActiveSec = 3.0;
    navalAudio.playRepair();
    sim.alertBanner = {
      text: `REPAIR KIT ACTIVE — WELDING HULL & RESTORING SYSTEMS (${ship.repairKitsRemaining} KITS LEFT)`,
      kind: 'repair',
      timer: 3.2,
    };
  };

  useEffect(() => {
    initSimulation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenario, playerBlueprint]);

  // Keyboard Listeners
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!simRef.current) return;
      const k = e.key.toLowerCase();
      simRef.current.keys[k] = true;
      if (k === '1') setActiveWeaponGroup('all');
      if (k === '2') setActiveWeaponGroup('guns');
      if (k === '3') setActiveWeaponGroup('missiles');
      if (k === '4') setActiveWeaponGroup('torpedoes');
      if (k === '5') setActiveWeaponGroup('depth');
      if (k === '6') setActiveWeaponGroup('aircraft');
      if (k === 'l') {
        simRef.current.launchAirQueued += 1;
      }
      if (k === 'r') {
        triggerRepairKit();
      }
      if (k === 'c') {
        setCameraMode((m) => (m === 'ship' ? 'free' : 'ship'));
      }
      if (k === ' ') {
        e.preventDefault();
        simRef.current.fireButtonDown = true;
      }
      if (k === 'escape') {
        setMenuOpen((m) => !m);
      }
      if (k === 'p') {
        setPaused((p) => !p);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!simRef.current) return;
      const k = e.key.toLowerCase();
      simRef.current.keys[k] = false;
      if (k === ' ') {
        simRef.current.fireButtonDown = false;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Main 60fps Physics, AI, Ballistics & Render Loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let hudTimer = 0;

    const triggerFireVibration = (kind: WeaponKind, caliberMm: number) => {
      const sim = simRef.current;
      if (!sim || !vibrateEnabled) return;

      const shakeAdd =
        kind === 'heavy_turret' || caliberMm >= 200
          ? 7.5
          : kind === 'deck_gun' || kind === 'depth_charge'
            ? 4.4
            : kind === 'missile_vls' || kind === 'hangar_bay'
              ? 5.0
              : kind === 'torpedo_tube'
                ? 2.8
                : 1.9;
      sim.shakeIntensity = Math.min(18, sim.shakeIntensity + shakeAdd);

      const now = performance.now();
      if (now - sim.lastVibrateMs < 55) return;
      sim.lastVibrateMs = now;

      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          if (kind === 'heavy_turret' || caliberMm >= 200) {
            navigator.vibrate([38, 18, 24]);
          } else if (kind === 'missile_vls' || kind === 'hangar_bay') {
            navigator.vibrate([24, 14, 30]);
          } else if (kind === 'deck_gun' || kind === 'depth_charge') {
            navigator.vibrate(26);
          } else if (kind === 'torpedo_tube') {
            navigator.vibrate([16, 10, 16]);
          } else {
            navigator.vibrate(14);
          }
        }
      } catch {
        // Ignore haptic API restrictions on unsupported browsers
      }
    };

    const spawnParticles = (
      x: number,
      y: number,
      count: number,
      kind: Particle['kind'],
      speed = 25,
    ) => {
      const sim = simRef.current;
      if (!sim) return;
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = (0.35 + Math.random() * 0.85) * speed;
        sim.particles.push({
          x,
          y,
          vx:
            kind === 'ring' || kind === 'foam'
              ? (Math.random() - 0.5) * 6
              : kind === 'splash' || kind === 'droplet'
                ? (Math.random() - 0.5) * speed * 0.9
                : Math.cos(ang) * spd,
          vy:
            kind === 'ring' || kind === 'foam'
              ? 0
              : kind === 'splash' || kind === 'droplet'
                ? Math.abs(Math.sin(ang) * spd) + 14
                : kind === 'mist'
                  ? 5 + Math.random() * 10
                  : kind === 'bubble'
                    ? Math.random() * 14 + 4
                    : Math.sin(ang) * spd,
          life: 0,
          maxLife:
            kind === 'muzzle'
              ? 0.24 + Math.random() * 0.14
              : kind === 'ring'
                ? 0.85
                : kind === 'mist'
                  ? 1.15 + Math.random() * 0.5
                  : kind === 'foam'
                    ? 1.45 + Math.random() * 0.65
                    : kind === 'smoke'
                      ? 1.9
                      : 0.75 + Math.random() * 0.45,
          size:
            kind === 'muzzle'
              ? 6 + Math.random() * 6
              : kind === 'ring'
                ? 10
                : kind === 'mist'
                  ? 7 + Math.random() * 8
                  : kind === 'foam'
                    ? 4 + Math.random() * 5
                    : kind === 'droplet'
                      ? 1.8 + Math.random() * 2.2
                      : kind === 'splash'
                        ? 4.5 + Math.random() * 5.5
                        : kind === 'smoke'
                          ? 6 + Math.random() * 7
                          : 2.5 + Math.random() * 3.5,
          color:
            kind === 'splash' || kind === 'droplet'
              ? '#F8FAFC'
              : kind === 'mist'
                ? '#E0F2FE'
                : kind === 'foam'
                  ? '#F1F5F9'
                  : kind === 'ring'
                    ? '#E2E8F0'
                    : kind === 'muzzle'
                      ? '#FDE047'
                      : kind === 'fire'
                        ? '#FACC15'
                        : kind === 'bubble'
                          ? '#7DD3FC'
                          : '#334155',
          kind,
        });
      }
    };

    const spawnWaterSplash = (
      x: number,
      waveY: number,
      caliberMm: number,
      isSubsurface = false,
    ) => {
      const sim = simRef.current;
      if (!sim) return;
      const scale = Math.max(0.55, Math.min(2.45, caliberMm / 135));
      const windDrift =
        scenario.weather.windDirection * scenario.weather.windSpeedKnots * 0.16;

      // Central ballistic geyser column
      sim.plumes.push({
        x,
        baseY: waveY,
        maxHeightM: (isSubsurface ? 22 : 16 + Math.random() * 6) * scale,
        widthM: (isSubsurface ? 9.5 : 4.2 + Math.random() * 1.8) * scale,
        life: 0,
        maxLife: (isSubsurface ? 1.25 : 0.85) + scale * 0.28,
        driftVx: windDrift,
        seed: Math.random() * 10,
        subsurface: isSubsurface,
      });

      // High-velocity V-crown droplets arcing outward
      const dropCount = Math.round(12 + scale * 11);
      for (let i = 0; i < dropCount; i++) {
        const spreadFrac = (Math.random() - 0.5) * 2;
        const speedUp = (19 + Math.random() * 24) * Math.sqrt(scale);
        sim.particles.push({
          x: x + spreadFrac * 2.5 * scale,
          y: waveY + 0.5,
          vx: spreadFrac * (11 + Math.random() * 14) * scale + windDrift * 0.6,
          vy: speedUp,
          life: 0,
          maxLife: 0.65 + Math.random() * 0.55,
          size: (1.8 + Math.random() * 2.1) * Math.min(1.5, scale),
          color: Math.random() > 0.35 ? '#F8FAFC' : '#BAE6FD',
          kind: 'droplet',
        });
      }

      // Wind-drifted sea spray mist puffs
      const mistCount = Math.round(4 + scale * 3);
      for (let i = 0; i < mistCount; i++) {
        sim.particles.push({
          x: x + (Math.random() - 0.5) * 6 * scale,
          y: waveY + (1.5 + Math.random() * 6) * scale,
          vx: (Math.random() - 0.5) * 7 + windDrift,
          vy: (4 + Math.random() * 7) * Math.sqrt(scale),
          life: 0,
          maxLife: 0.9 + Math.random() * 0.5,
          size: (6 + Math.random() * 7) * scale,
          color: '#E0F2FE',
          kind: 'mist',
        });
      }

      // Surface churning foam + dual concentric water ripples
      spawnParticles(x, waveY, Math.round(5 + scale * 3), 'foam', 8);
      sim.particles.push(
        {
          x,
          y: waveY,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 0.8 + scale * 0.2,
          size: 8 * scale,
          color: '#F1F5F9',
          kind: 'ring',
        },
        {
          x,
          y: waveY,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 1.15 + scale * 0.25,
          size: 13 * scale,
          color: '#BAE6FD',
          kind: 'ring',
        },
      );
    };

    const partMatchesWeaponGroup = (kind: WeaponKind, group: WeaponGroup): boolean => {
      if (group === 'all') return true;
      if (group === 'guns')
        return kind === 'autocannon' || kind === 'deck_gun' || kind === 'heavy_turret' || kind === 'ciws';
      if (group === 'missiles') return kind === 'missile_vls';
      if (group === 'torpedoes') return kind === 'torpedo_tube';
      if (group === 'depth') return kind === 'depth_charge';
      if (group === 'aircraft') return kind === 'hangar_bay';
      return true;
    };

    const getPrimaryMainBattery = (ship: RuntimeShip) => {
      let bestCaliber = 127;
      let bestVelocity = 230;
      for (const ps of ship.parts) {
        if (ps.offline || ps.hp <= 0) continue;
        const w = PARTS_BY_ID[ps.placed.partId]?.weapon;
        if (w && (w.kind === 'heavy_turret' || w.kind === 'deck_gun' || w.kind === 'autocannon')) {
          if (w.caliberMm >= bestCaliber) {
            bestCaliber = w.caliberMm;
            bestVelocity = w.muzzleVelocity;
          }
        }
      }
      return { caliberMm: bestCaliber, muzzleVelocity: bestVelocity };
    };

    const getCarrierCapacity = (ship: RuntimeShip): number => {
      if (ship.stats.aircraftCapacity > 0) return ship.stats.aircraftCapacity;
      return ship.blueprint.vesselClass === 'carrier' ? 3 : 0;
    };

    const launchAircraftFromCarrier = (ship: RuntimeShip, targetUid?: string): boolean => {
      const sim = simRef.current;
      if (!sim || ship.sunk || ship.sinking || ship.y < -5) return false;
      const capacity = getCarrierCapacity(ship);
      if (capacity <= 0) return false;
      if (ship.airLaunchCooldownSec > 0) return false;

      const activePlanes = sim.aircraft.filter((a) => a.carrierUid === ship.uid).length;
      if (activePlanes >= capacity) return false;

      // Require catapult, flight deck, or hangar to be online to launch aircraft
      const hasOnlineAviation = ship.parts.some(
        (p) =>
          !p.offline &&
          p.hp > 0 &&
          (p.placed.partId === 'hangar_bay' ||
            p.placed.partId === 'steam_catapult' ||
            p.placed.partId === 'flight_deck_runway'),
      );
      if (!hasOnlineAviation) return false;

      // Prefer catapult or flight deck position on deck for launch origin
      const launchPart =
        ship.parts.find((p) => !p.offline && p.hp > 0 && p.placed.partId === 'steam_catapult') ??
        ship.parts.find((p) => !p.offline && p.hp > 0 && p.placed.partId === 'flight_deck_runway') ??
        ship.parts.find((p) => !p.offline && p.hp > 0 && p.placed.partId === 'hangar_bay');

      const cellM = 6;
      const centerGx = ship.blueprint.gridCols * 0.5;
      const launchGx = launchPart
        ? launchPart.placed.gx + (PARTS_BY_ID[launchPart.placed.partId]?.width ?? 2) * 0.5
        : centerGx;
      const launchGy = launchPart ? launchPart.placed.gy : Math.max(1, ship.stats.waterlineRow - 2);

      const deckX = ship.x + (launchGx - centerGx) * cellM * ship.facing;
      const deckY = ship.y + (ship.stats.waterlineRow - launchGy) * cellM + 4;

      sim.aircraft.push({
        id: sim.nextId++,
        team: ship.team,
        carrierUid: ship.uid,
        x: deckX - ship.facing * 18,
        y: deckY,
        vx: ship.facing * 125,
        vy: 14,
        hp: 110,
        maxHp: 110,
        ammoLeft: 3,
        state: 'takeoff',
        ageSec: 0,
        targetUid,
        cooldownSec: 0.7,
        trail: [{ x: deckX - ship.facing * 18, y: deckY }],
      });

      ship.airLaunchCooldownSec = 1.25;
      if (ship.isPlayerControlled) {
        sim.shotsFired += 1;
        triggerFireVibration('hangar_bay', 180);
      }
      // Catapult launch steam & afterburner flash along flight deck
      spawnParticles(deckX, deckY, 6, 'mist', 10);
      spawnParticles(deckX - ship.facing * 10, deckY, 3, 'muzzle', 10);
      navalAudio.playMissile();
      return true;
    };

    const fireWeaponPart = (
      ship: RuntimeShip,
      partState: RuntimePartState,
      targetX: number,
      targetY: number,
      targetUid?: string,
      overrideElevDeg?: number,
    ) => {
      const sim = simRef.current;
      const def = PARTS_BY_ID[partState.placed.partId];
      if (!sim || !def || !def.weapon || partState.offline || partState.hp <= 0) return;
      const w = def.weapon;

      if (w.requiresSurface && ship.y < -6) return;

      const cellM = 6;
      const centerGx = ship.blueprint.gridCols * 0.5;
      const relX = (partState.placed.gx + def.width * 0.5 - centerGx) * cellM * ship.facing;
      const originX = ship.x + relX;
      const originY = ship.y + (ship.stats.waterlineRow - partState.placed.gy) * cellM;

      // Aircraft Hangar Launch
      if (w.kind === 'hangar_bay') {
        if (launchAircraftFromCarrier(ship, targetUid)) {
          partState.cooldownSec = 2.4;
        }
        return;
      }

      const ammo = partState.placed.custom.ammoType;
      const dmgMult =
        ammo === 'high_explosive' ? 1.1 : ammo === 'incendiary' ? 1.05 : ammo === 'standard_ap' ? 1.15 : 1.0;

      const dx = targetX - originX;
      const dy = targetY - originY;
      let vx = 0;
      let vy = 0;
      let muzzleTipX = originX;
      let muzzleTipY = originY + 2;

      if (w.kind === 'torpedo_tube') {
        const dir = dx >= 0 ? 1 : -1;
        vx = dir * w.muzzleVelocity;
        vy = Math.max(-18, Math.min(18, dy * 0.2));
        navalAudio.playSonarPing();
      } else if (w.kind === 'missile_vls') {
        vx = (dx >= 0 ? 1 : -1) * 45;
        vy = w.muzzleVelocity * 0.72;
        navalAudio.playMissile();
      } else if (w.kind === 'depth_charge') {
        const dir = dx >= 0 ? 1 : -1;
        const speed = w.muzzleVelocity;
        vx = dir * Math.min(speed * 0.78, Math.abs(dx) * 0.25 + 40);
        vy = speed * 0.62;
        navalAudio.playCannon(false);
      } else {
        const v0 = w.muzzleVelocity;
        const dist = Math.max(40, Math.abs(dx));
        let elevRad: number;

        if (overrideElevDeg !== undefined) {
          elevRad = (overrideElevDeg * Math.PI) / 180;
        } else {
          const sin2Theta = Math.min(0.95, (GRAVITY * dist) / (v0 * v0));
          elevRad = 0.5 * Math.asin(sin2Theta);
          if (dy > 18 && w.canTargetAir) {
            elevRad = Math.atan2(dy, dist);
          }
          elevRad += (partState.placed.custom.elevationBiasDeg * Math.PI) / 180;
          elevRad += ship.pitchRad * 0.35 * ship.facing;
        }

        const clampedElev = Math.max(
          (w.minElevDeg * Math.PI) / 180,
          Math.min((w.maxElevDeg * Math.PI) / 180, elevRad),
        );

        const dir = dx >= 0 ? 1 : -1;
        vx = dir * Math.cos(clampedElev) * v0;
        vy = Math.sin(clampedElev) * v0;
        partState.aimAngleRad = -clampedElev;
        muzzleTipX = originX + dir * Math.cos(clampedElev) * (def.width * 4.2);
        muzzleTipY = originY + Math.sin(clampedElev) * (def.width * 4.2) + 2;
        navalAudio.playCannon(w.kind === 'heavy_turret');
      }

      for (let b = 0; b < w.burstCount; b++) {
        const spread = (b - (w.burstCount - 1) * 0.5) * 0.025 + (Math.random() - 0.5) * 0.02;
        const cosS = Math.cos(spread);
        const sinS = Math.sin(spread);
        const startX = muzzleTipX + b * 3 * (vx >= 0 ? 1 : -1);
        const startY = muzzleTipY;
        sim.projectiles.push({
          id: sim.nextId++,
          team: ship.team,
          kind: w.kind,
          ammo,
          x: startX,
          y: startY,
          vx: vx * cosS - vy * sinS,
          vy: vx * sinS + vy * cosS,
          damage: w.damage * dmgMult,
          splashRadius: w.splashRadius * (ammo === 'high_explosive' ? 1.35 : 1),
          caliberMm: w.caliberMm,
          ageSec: 0,
          maxAgeSec: w.kind === 'torpedo_tube' ? 32 : w.kind === 'missile_vls' ? 24 : 20,
          targetUid,
          detonationDepthM: Math.max(25, Math.abs(targetY)),
          trail: [{ x: startX, y: startY }],
        });
      }

      if (ship.isPlayerControlled) {
        sim.shotsFired += w.burstCount;
        triggerFireVibration(w.kind, w.caliberMm);
        if (w.kind === 'heavy_turret' || w.kind === 'deck_gun') {
          ship.pitchRad -= ship.facing * (w.kind === 'heavy_turret' ? 0.016 : 0.008);
        }
      }

      const sys = computeShipSubsystems(ship);
      const partHealthScale =
        partState.hp / partState.maxHp < 0.65
          ? 0.48 + 0.52 * ((partState.hp / partState.maxHp) / 0.65)
          : 1;
      partState.cooldownSec =
        w.reloadSec / Math.max(0.25, sys.powerEfficiency * sys.ammoReloadMult * partHealthScale);
      if (w.kind !== 'torpedo_tube') {
        spawnParticles(muzzleTipX, muzzleTipY, w.kind === 'heavy_turret' ? 5 : 2, 'muzzle', 16);
        spawnParticles(muzzleTipX, muzzleTipY, w.kind === 'heavy_turret' ? 6 : 3, 'smoke', 20);
        if (w.kind === 'heavy_turret' || w.kind === 'deck_gun') {
          spawnParticles(muzzleTipX, muzzleTipY, 2, 'mist', 12);
        }
      }
    };

    const makeJaggedVertices = (radius: number) => {
      const pts: { ang: number; rMult: number }[] = [];
      const count = 9;
      for (let i = 0; i < count; i++) {
        pts.push({
          ang: (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.25,
          rMult: 0.65 + Math.random() * 0.6,
        });
      }
      void radius;
      return pts;
    };

    const applyDamageToShip = (
      ship: RuntimeShip,
      hitX: number,
      hitY: number,
      rawDamage: number,
      caliberMm: number,
      ammo: AmmoType,
      splashRadius: number,
      attackerTeam: 'player' | 'enemy',
    ) => {
      const sim = simRef.current;
      if (!sim || ship.sunk) return;

      const cellM = 6;
      const centerGx = ship.blueprint.gridCols * 0.5;
      const hullBounds = getHullGridBounds(ship.blueprint);
      let dealtTotal = 0;
      let hitPartPy: number | null = null;

      for (const ps of ship.parts) {
        if (ps.offline || ps.hp <= 0) continue;
        const def = PARTS_BY_ID[ps.placed.partId];
        if (!def) continue;

        const px = ship.x + (ps.placed.gx + def.width * 0.5 - centerGx) * cellM * ship.facing;
        const py = ship.y + (ship.stats.waterlineRow - (ps.placed.gy + def.height * 0.5)) * cellM;
        const dist = Math.hypot(px - hitX, py - hitY);

        if (dist <= splashRadius + def.width * 4.8) {
          const falloff = Math.max(0.32, 1 - dist / (splashRadius + 30));
          const effectiveArmor = ammo === 'standard_ap' ? ps.armorMm * 0.65 : ps.armorMm;
          const penRatio = Math.max(0.32, Math.min(1.3, (caliberMm * 1.18) / Math.max(20, effectiveArmor)));
          const dmg = rawDamage * falloff * penRatio;
          const prevHp = ps.hp;
          ps.hp = Math.max(0, ps.hp - dmg);
          dealtTotal += dmg;
          if (hitPartPy === null) hitPartPy = py;

          if (ps.hp <= 0 && !ps.offline) {
            ps.offline = true;
            ps.hp = 0;
            spawnParticles(px, py, 8, 'fire', 26);
            spawnParticles(px, py, 6, 'smoke', 18);

            // Ammo rack cook-off secondary blast!
            if (def.shape === 'ammo_rack' && !ps.ammoCookedOff) {
              ps.ammoCookedOff = true;
              const cookDmg = 180;
              dealtTotal += cookDmg;
              spawnParticles(px, py + 4, 18, 'fire', 42);
              spawnParticles(px, py + 4, 12, 'muzzle', 36);
              spawnParticles(px, py + 6, 14, 'smoke', 24);
              navalAudio.playHit(true);
              if (ship.isPlayerControlled) {
                sim.shakeIntensity = Math.min(20, sim.shakeIntensity + 11);
                sim.alertBanner = {
                  text: 'AMMO RACK DETONATED & OFFLINE — RELOADS CRIPPLED!',
                  kind: 'critical',
                  timer: 4.0,
                };
              }
            } else if (ship.isPlayerControlled) {
              sim.alertBanner = {
                text: `${def.name.toUpperCase()} KNOCKED OFFLINE — USE REPAIR KIT [R]`,
                kind: 'critical',
                timer: 3.6,
              };
            }
          } else if (
            ship.isPlayerControlled &&
            prevHp / ps.maxHp >= 0.6 &&
            ps.hp / ps.maxHp < 0.6 &&
            !ps.wasDamagedAlerted
          ) {
            ps.wasDamagedAlerted = true;
            if (!sim.alertBanner || sim.alertBanner.kind !== 'critical') {
              sim.alertBanner = {
                text: `${def.name.toUpperCase()} DAMAGED — PERFORMANCE REDUCED`,
                kind: 'warning',
                timer: 2.8,
              };
            }
          }

          if (ammo === 'incendiary' && Math.random() < 0.4) {
            ship.flooding = Math.min(1, ship.flooding + 0.015);
          }
        }
      }

      // Direct hull-shell impact damage if shell hits molded hull between parts
      if (dealtTotal < rawDamage * 0.35) {
        const hullDmg = rawDamage * 0.65;
        dealtTotal += hullDmg;
      }

      ship.totalHp = Math.max(0, ship.totalHp - dealtTotal);

      // Anchor visible hull breach hole squarely onto the hull / hit superstructure
      const maxRelX = Math.max(8, (hullBounds.endCol - hullBounds.startCol) * cellM * 0.47);
      const rawRelX = (hitX - ship.x) * ship.facing;
      const clampedRelX = Math.max(-maxRelX, Math.min(maxRelX, rawRelX));
      const hullMinRelY = (ship.stats.waterlineRow - hullBounds.keelRow) * cellM + 1.4;
      const hullMaxRelY =
        hitPartPy !== null
          ? (hitPartPy - ship.y) + 2.5
          : (ship.stats.waterlineRow - hullBounds.deckRow) * cellM - 1.0;
      const clampedRelY = Math.max(hullMinRelY, Math.min(hullMaxRelY, hitY - ship.y));
      const holeRadius = Math.min(13, Math.max(4.5, caliberMm * 0.028));

      ship.breachHoles.push({
        relX: clampedRelX,
        relY: clampedRelY,
        radius: holeRadius,
        jaggedPts: makeJaggedVertices(holeRadius),
        patched: false,
        leakingWater: clampedRelY <= 2.4,
      });
      if (ship.breachHoles.length > 26) ship.breachHoles.shift();

      if (ship.isPlayerControlled && !sim.alertBanner) {
        sim.alertBanner = {
          text:
            clampedRelY <= 2.4
              ? 'WATERLINE HULL BREACH — TAKING ON WATER!'
              : 'HULL PLATING BREACHED',
          kind: 'warning',
          timer: 2.4,
        };
      }

      const hpRatio = ship.totalHp / ship.maxTotalHp;
      if (hpRatio < 0.78 || clampedRelY <= 2.4) {
        ship.flooding = Math.min(1, ship.flooding + (dealtTotal / ship.maxTotalHp) * 0.55);
      }
      if (hpRatio <= 0.04 || ship.flooding >= 0.92) {
        ship.sinking = true;
      }

      if (attackerTeam === 'player' && dealtTotal > 0) {
        sim.hitsLanded += 1;
        sim.damageDealt += Math.round(dealtTotal);
      }
      if (ship.isPlayerControlled) {
        sim.shakeIntensity = Math.min(18, sim.shakeIntensity + Math.min(7, caliberMm * 0.025));
      }

      navalAudio.playHit(dealtTotal > 120);
      spawnParticles(hitX, hitY, dealtTotal > 100 ? 8 : 4, 'muzzle', 24);
      spawnParticles(hitX, hitY, dealtTotal > 100 ? 10 : 5, 'fire', 30);
      spawnParticles(hitX, hitY, 7, 'smoke', 20);
    };

    const stepSimulation = (dt: number) => {
      const sim = simRef.current;
      if (!sim) return;

      const weather = scenario.weather;
      sim.timeSec += dt;

      if (weather.lightning && Math.random() < dt * 0.16) {
        sim.lightningAlpha = 0.75;
      }
      sim.lightningAlpha = Math.max(0, sim.lightningAlpha - dt * 2.2);

      sim.sonarTimer += dt;
      if (sim.sonarTimer > 5.5) {
        sim.sonarTimer = 0;
        const player = sim.ships[0];
        if (player && !player.sunk && player.y < -5) {
          navalAudio.playSonarPing();
        }
      }

      if (sim.alertBanner) {
        sim.alertBanner.timer -= dt;
        if (sim.alertBanner.timer <= 0) {
          sim.alertBanner = null;
        }
      }

      const aliveEnemies = sim.ships.filter((s) => s.team === 'enemy' && !s.sunk);
      const selectedTarget = aliveEnemies[targetEnemyIdx % Math.max(1, aliveEnemies.length)] ?? aliveEnemies[0];

      // 1. Update Ships
      for (const ship of sim.ships) {
        if (ship.sunk) continue;
        ship.airLaunchCooldownSec = Math.max(0, ship.airLaunchCooldownSec - dt);

        // Active Repair Kit Damage Control Cycle
        if (ship.repairActiveSec > 0 && !ship.sinking) {
          ship.repairActiveSec = Math.max(0, ship.repairActiveSec - dt);
          ship.flooding = Math.max(0, ship.flooding - dt * 0.24);

          if (Math.random() < dt * 16) {
            const sparkX = ship.x + (Math.random() - 0.5) * ship.blueprint.gridCols * 4.2;
            const sparkY = ship.y + 1 + Math.random() * 7;
            sim.particles.push({
              x: sparkX,
              y: sparkY,
              vx: (Math.random() - 0.5) * 14,
              vy: 6 + Math.random() * 14,
              life: 0,
              maxLife: 0.25 + Math.random() * 0.15,
              size: 2.8,
              color: Math.random() > 0.4 ? '#38BDF8' : '#FACC15',
              kind: 'muzzle',
            });
          }

          if (ship.repairActiveSec <= 0) {
            for (const ps of ship.parts) {
              if (ps.offline || ps.hp <= 0) {
                ps.offline = false;
                ps.ammoCookedOff = false;
                ps.wasDamagedAlerted = false;
                ps.hp = Math.round(ps.maxHp * 0.72);
              } else if (ps.hp < ps.maxHp) {
                ps.hp = Math.min(ps.maxHp, ps.hp + Math.round(ps.maxHp * 0.4));
                if (ps.hp / ps.maxHp >= 0.65) ps.wasDamagedAlerted = false;
              }
            }
            for (const hole of ship.breachHoles) {
              hole.patched = true;
              hole.leakingWater = false;
            }
            const restoredHp = ship.parts.reduce((acc, p) => acc + p.hp, 0);
            ship.totalHp = Math.min(
              ship.maxTotalHp,
              Math.max(ship.totalHp + ship.maxTotalHp * 0.24, restoredHp),
            );
            if (ship.isPlayerControlled) {
              sim.alertBanner = {
                text: 'SYSTEMS RESTORED ONLINE & HULL BREACHES SEALED',
                kind: 'repair',
                timer: 3.0,
              };
            }
          }
        }

        // Unpatched hull breach progressive flooding & smoke/water leaks
        if (!ship.sinking) {
          let activeLeaks = 0;
          for (const hole of ship.breachHoles) {
            if (hole.patched) continue;
            const hx = ship.x + hole.relX * ship.facing;
            const hy = ship.y + hole.relY;
            if (hole.leakingWater) {
              activeLeaks += 1;
              if (Math.random() < dt * 3.5) {
                spawnParticles(hx, hy, 1, 'bubble', 6);
              }
            } else if (Math.random() < dt * 2.2) {
              sim.particles.push({
                x: hx,
                y: hy,
                vx: weather.windDirection * weather.windSpeedKnots * 0.3,
                vy: 5 + Math.random() * 5,
                life: 0,
                maxLife: 1.2,
                size: 3.2 + Math.random() * 2.5,
                color: '#1E293B',
                kind: 'smoke',
              });
            }
          }
          if (activeLeaks > 0 && ship.repairActiveSec <= 0) {
            ship.flooding = Math.min(1, ship.flooding + activeLeaks * 0.0028 * dt);
          }

          // Sparking offline parts on deck/hull
          for (const ps of ship.parts) {
            if (ps.offline && Math.random() < dt * 2.4) {
              const def = PARTS_BY_ID[ps.placed.partId];
              const px =
                ship.x +
                (ps.placed.gx + (def?.width ?? 1) * 0.5 - ship.blueprint.gridCols * 0.5) * 6 * ship.facing;
              const py = ship.y + (ship.stats.waterlineRow - ps.placed.gy) * 6;
              sim.particles.push({
                x: px,
                y: py + 1,
                vx: (Math.random() - 0.5) * 8,
                vy: 4 + Math.random() * 8,
                life: 0,
                maxLife: 0.35,
                size: 2.5,
                color: '#F97316',
                kind: 'fire',
              });
            }
          }
        }

        // Handle direct Launch Plane queue for player carrier
        if (ship.isPlayerControlled && sim.launchAirQueued > 0 && ship.airLaunchCooldownSec <= 0) {
          if (launchAircraftFromCarrier(ship, selectedTarget?.uid)) {
            sim.launchAirQueued -= 1;
          } else {
            sim.launchAirQueued = 0;
          }
        }

        const shipSys = computeShipSubsystems(ship);
        const propFactor = shipSys.propFactor;

        if (ship.isPlayerControlled && !ship.sinking) {
          if (sim.keys['a'] || sim.keys['arrowleft']) {
            ship.throttle = Math.max(-0.7, ship.throttle - dt * 0.9);
          } else if (sim.keys['d'] || sim.keys['arrowright']) {
            ship.throttle = Math.min(1, ship.throttle + dt * 0.9);
          }

          if (ship.stats.canSubmerge) {
            if (sim.keys['s'] || sim.keys['arrowdown']) {
              ship.targetDepthM = Math.min(ship.stats.maxDiveDepthM, ship.targetDepthM + dt * 22);
            } else if (sim.keys['w'] || sim.keys['arrowup']) {
              ship.targetDepthM = Math.max(0, ship.targetDepthM - dt * 22);
            }
          }
        } else if (!ship.sinking) {
          const opponents = sim.ships.filter((o) => o.team !== ship.team && !o.sunk);
          const nearest = opponents.sort((a, b) => Math.abs(a.x - ship.x) - Math.abs(b.x - ship.x))[0];

          if (nearest) {
            const dx = nearest.x - ship.x;
            const dist = Math.abs(dx);
            ship.facing = dx >= 0 ? 1 : -1;

            let desiredRange = 2200;
            if (ship.behavior === 'aggressive_charge') desiredRange = 950;
            if (ship.behavior === 'broadside_skirmish') desiredRange = 1900;
            if (ship.behavior === 'standoff_artillery') desiredRange = 3400;
            if (ship.behavior === 'stealth_ambush') desiredRange = 1350;
            if (ship.behavior === 'carrier_support') desiredRange = 4000;

            if (dist > desiredRange + 240) {
              ship.throttle = ship.behavior === 'aggressive_charge' ? 1.0 : 0.72;
            } else if (dist < desiredRange - 240) {
              ship.throttle = -0.45;
            } else {
              ship.throttle = 0.15 * Math.sin(sim.timeSec * 0.4);
            }

            if (ship.stats.canSubmerge && ship.behavior === 'stealth_ambush') {
              ship.targetDepthM = ship.totalHp < ship.maxTotalHp * 0.5 ? 85 : 42;
            }
          }
        }

        const maxSpeedMs = ship.stats.maxSpeedKnots * 0.514 * propFactor * 2.2;
        const targetVx = ship.sinking ? 0 : ship.facing * ship.throttle * maxSpeedMs;
        ship.vx += (targetVx - ship.vx) * Math.min(1, dt * 1.4);
        ship.x = Math.max(WORLD_MIN_X, Math.min(WORLD_MAX_X, ship.x + ship.vx * dt));

        const waveH = sampleWaveHeightM(ship.x, sim.timeSec, weather);
        const waveSlope = sampleWaveSlopeRad(ship.x, sim.timeSec, weather);

        if (ship.sinking) {
          ship.sinkTimer += dt;
          ship.y -= (8 + ship.flooding * 14) * dt;
          ship.pitchRad += (ship.facing * 0.22 - ship.pitchRad) * dt * 0.8;
          if (Math.random() < dt * 8) {
            spawnParticles(ship.x + (Math.random() - 0.5) * 40, ship.y, 2, 'bubble', 8);
          }
          if (ship.y < -170 || ship.sinkTimer > 9) {
            ship.sunk = true;
          }
        } else if (ship.targetDepthM > 2 && ship.stats.canSubmerge) {
          const targetY = -ship.targetDepthM;
          ship.vy += (targetY - ship.y) * 2.2 * dt;
          ship.vy *= Math.exp(-dt * 2.8);
          ship.y += ship.vy * dt;
          const divePitch = Math.max(-0.25, Math.min(0.25, (targetY - ship.y) * 0.015));
          ship.pitchRad += (divePitch - ship.pitchRad) * dt * 3;
        } else {
          const floodSinkM = ship.flooding * 10;
          const targetY = waveH - floodSinkM;
          ship.vy += (targetY - ship.y) * 14 * dt;
          ship.vy *= Math.exp(-dt * 4.5);
          ship.y += ship.vy * dt;
          const staticTrimRad = ((-ship.stats.trimDeg * Math.PI) / 180) * 0.35;
          const targetPitch = waveSlope * 0.65 + staticTrimRad;
          ship.pitchRad += (targetPitch - ship.pitchRad) * Math.min(1, dt * 5);
        }

        // Bow / stern water splash spray & wake foam while steaming or slamming waves
        if (!ship.sinking && ship.y > -4) {
          const speedAbs = Math.abs(ship.vx);
          const bowX = ship.x + ship.facing * ship.blueprint.gridCols * 2.55;
          const sternX = ship.x - ship.facing * ship.blueprint.gridCols * 2.45;
          const bowWaveH = sampleWaveHeightM(bowX, sim.timeSec, weather);

          if (speedAbs > 5 && Math.random() < dt * (10 + speedAbs * 0.55)) {
            sim.particles.push({
              x: bowX,
              y: bowWaveH + 0.4,
              vx: -ship.facing * (4 + speedAbs * 0.25) + (Math.random() - 0.5) * 5,
              vy: 6 + Math.random() * (6 + speedAbs * 0.25),
              life: 0,
              maxLife: 0.45 + Math.random() * 0.3,
              size: 1.6 + Math.random() * 1.4,
              color: '#F1F5F9',
              kind: 'droplet',
            });
            if (Math.random() < 0.45) {
              spawnParticles(sternX, bowWaveH, 1, 'foam', 4);
            }
          }
          if (weather.waveHeightM > 2.2 && bowWaveH > ship.y + 1.1 && Math.random() < dt * 8) {
            spawnParticles(bowX, bowWaveH + 0.5, 2, 'mist', 7);
          }

          // Funnel diesel/turbine exhaust smoke drifting with wind
          if (speedAbs > 2.5 && Math.random() < dt * (3 + speedAbs * 0.2)) {
            const funnelPart = ship.parts.find(
              (ps) => ps.hp > 0 && PARTS_BY_ID[ps.placed.partId]?.shape === 'funnel',
            );
            if (funnelPart) {
              const fx =
                ship.x +
                (funnelPart.placed.gx + 0.5 - ship.blueprint.gridCols * 0.5) * 6 * ship.facing;
              const fy = ship.y + (ship.stats.waterlineRow - funnelPart.placed.gy) * 6 + 3;
              sim.particles.push({
                x: fx,
                y: fy,
                vx: weather.windDirection * weather.windSpeedKnots * 0.35 - ship.vx * 0.15,
                vy: 5 + Math.random() * 4,
                life: 0,
                maxLife: 1.6 + Math.random() * 0.6,
                size: 3.5 + Math.random() * 3,
                color: '#475569',
                kind: 'smoke',
              });
            }
          }

          // Damaged ship oily smoke & fire embers
          const hpRatio = ship.totalHp / ship.maxTotalHp;
          if (hpRatio < 0.72 && Math.random() < dt * ((1 - hpRatio) * 14)) {
            const dmgX = ship.x + (Math.random() - 0.5) * ship.blueprint.gridCols * 3.5;
            const dmgY = ship.y + 3 + Math.random() * 6;
            sim.particles.push({
              x: dmgX,
              y: dmgY,
              vx: weather.windDirection * weather.windSpeedKnots * 0.4 + (Math.random() - 0.5) * 4,
              vy: 7 + Math.random() * 8,
              life: 0,
              maxLife: 1.8 + Math.random() * 0.8,
              size: 5 + Math.random() * 6,
              color: '#1E293B',
              kind: 'smoke',
            });
            if (hpRatio < 0.52 && Math.random() < 0.45) {
              sim.particles.push({
                x: dmgX,
                y: dmgY,
                vx: (Math.random() - 0.5) * 5,
                vy: 5 + Math.random() * 6,
                life: 0,
                maxLife: 0.45 + Math.random() * 0.25,
                size: 3.5 + Math.random() * 3.5,
                color: '#F97316',
                kind: 'fire',
              });
            }
          }
        }

        // Weapon Cooldowns & Firing
        if (!ship.sinking) {
          const opponents = sim.ships.filter((o) => o.team !== ship.team && !o.sunk);
          const nearestOpponent = opponents.sort(
            (a, b) => Math.abs(a.x - ship.x) - Math.abs(b.x - ship.x),
          )[0];

          for (const ps of ship.parts) {
            if (ps.offline || ps.hp <= 0) continue;
            const def = PARTS_BY_ID[ps.placed.partId];
            if (!def || !def.weapon) continue;

            ps.cooldownSec = Math.max(0, ps.cooldownSec - dt);
            const w = def.weapon;

            // Update turret barrel visually for player ship
            if (ship.isPlayerControlled) {
              const targetRef = selectedTarget ?? nearestOpponent;
              const aimElev =
                aimAuto && shipSys.radarOnline && targetRef
                  ? solveIdealElevationDeg(Math.abs(targetRef.x - ship.x), w.muzzleVelocity)
                  : manualElevDeg;
              if (
                w.kind === 'heavy_turret' ||
                w.kind === 'deck_gun' ||
                w.kind === 'autocannon' ||
                w.kind === 'ciws'
              ) {
                ps.aimAngleRad = -(aimElev * Math.PI) / 180;
              }
            }

            if (ps.cooldownSec > 0) continue;

            if (ship.isPlayerControlled) {
              if (!partMatchesWeaponGroup(w.kind, activeWeaponGroup)) continue;

              const activeTarget = selectedTarget ?? nearestOpponent;
              const fireNow = sim.fireButtonDown || sim.mouseDown;

              if (fireNow) {
                const aimX = sim.mouseDown
                  ? sim.mouseWorldX
                  : activeTarget
                    ? activeTarget.x
                    : ship.x + ship.facing * 1800;
                const aimY = sim.mouseDown
                  ? sim.mouseWorldY
                  : activeTarget
                    ? activeTarget.y
                    : 0;
                const overrideElev =
                  aimAuto && shipSys.radarOnline
                    ? undefined
                    : sim.mouseDown
                      ? undefined
                      : manualElevDeg;
                fireWeaponPart(ship, ps, aimX, aimY, activeTarget?.uid, overrideElev);
              } else if (aimAuto && shipSys.radarOnline && ps.placed.custom.autoFire && activeTarget) {
                const dist = Math.abs(activeTarget.x - ship.x);
                const isSubTarget = activeTarget.y < -10;
                if (dist <= w.rangeM && (!isSubTarget || (w.canTargetSub && shipSys.sonarOnline))) {
                  fireWeaponPart(ship, ps, activeTarget.x, activeTarget.y, activeTarget.uid);
                }
              }
            } else if (nearestOpponent) {
              const dist = Math.abs(nearestOpponent.x - ship.x);
              const detectionRange = Math.max(
                shipSys.radarRangeM * (1 - weather.fogDensity * 0.35),
                1800,
              );
              const isSub = nearestOpponent.y < -10;
              if (isSub && (!w.canTargetSub || !shipSys.sonarOnline) && dist > shipSys.sonarRangeM) continue;
              if (isSub && !w.canTargetSub) continue;

              if (dist <= Math.min(w.rangeM, detectionRange)) {
                const radarPenaltyJitter = shipSys.radarOnline ? 0 : 180;
                const skillJitter =
                  (ship.skillLevel === 'rookie' ? 165 : ship.skillLevel === 'veteran' ? 75 : 28) +
                  radarPenaltyJitter;
                const aimX = nearestOpponent.x + (Math.random() - 0.5) * skillJitter;
                const aimY = nearestOpponent.y + (Math.random() - 0.5) * 14;
                fireWeaponPart(ship, ps, aimX, aimY, nearestOpponent.uid);
              }
            }
          }
        }
      }

      // 2. Strike Aircraft
      for (let i = sim.aircraft.length - 1; i >= 0; i--) {
        const plane = sim.aircraft[i];
        plane.ageSec += dt;
        plane.cooldownSec = Math.max(0, plane.cooldownSec - dt);

        const carrier = sim.ships.find((s) => s.uid === plane.carrierUid);
        const enemies = sim.ships.filter((s) => s.team !== plane.team && !s.sunk);
        const target =
          enemies.find((e) => e.uid === plane.targetUid) ??
          enemies.sort((a, b) => Math.abs(a.x - plane.x) - Math.abs(b.x - plane.x))[0];

        if (!target || plane.ammoLeft <= 0) {
          plane.state = 'rtb';
        } else if (plane.state === 'takeoff' && plane.ageSec > 0.45) {
          plane.state = 'climb';
        } else if (plane.state === 'climb' && plane.y > 135) {
          plane.state = 'attack';
        }

        if (plane.state === 'takeoff') {
          const dir = carrier ? carrier.facing : Math.sign(plane.vx || 1);
          plane.vx += (dir * 165 - plane.vx) * dt * 5;
          plane.vy = 26;
          if (Math.random() < dt * 28) {
            spawnParticles(plane.x, plane.y - 2, 1, 'splash', 8);
          }
        } else if (plane.state === 'climb') {
          const dir = target ? Math.sign(target.x - plane.x || 1) : Math.sign(plane.vx || 1);
          plane.vy += (62 - plane.vy) * dt * 3.5;
          plane.vx += (dir * 165 - plane.vx) * dt * 2.2;
        } else if (plane.state === 'attack' && target) {
          const dx = target.x - plane.x;
          const desiredAlt = 112 + Math.sin(sim.timeSec * 2.2 + plane.id) * 16;
          const desiredVx = Math.sign(dx || 1) * 175;
          plane.vx += (desiredVx - plane.vx) * dt * 2.4;
          plane.vy += ((desiredAlt - plane.y) * 1.6 - plane.vy) * dt * 2.6;

          // Attack pass: drop guided bomb or aerial homing torpedo
          if (Math.abs(dx) < 240 && plane.cooldownSec <= 0 && plane.ammoLeft > 0) {
            const isSub = target.y < -8;
            sim.projectiles.push({
              id: sim.nextId++,
              team: plane.team,
              kind: isSub ? 'depth_charge' : 'deck_gun',
              ammo: isSub ? 'homing' : 'high_explosive',
              x: plane.x,
              y: plane.y - 5,
              vx: plane.vx * 0.72 + Math.sign(dx || 1) * 35,
              vy: -28,
              damage: 115,
              splashRadius: 34,
              caliberMm: 250,
              ageSec: 0,
              maxAgeSec: 12,
              targetUid: target.uid,
              detonationDepthM: Math.max(20, Math.abs(target.y)),
              trail: [{ x: plane.x, y: plane.y - 5 }],
            });
            plane.ammoLeft -= 1;
            plane.cooldownSec = 1.9;
            spawnParticles(plane.x, plane.y - 4, 2, 'muzzle', 10);
            navalAudio.playMissile();
          }

          // Air-to-air defense against opposing aircraft
          if (plane.cooldownSec <= 0) {
            const hostilePlane = sim.aircraft.find(
              (other) => other.team !== plane.team && Math.hypot(other.x - plane.x, other.y - plane.y) < 160,
            );
            if (hostilePlane) {
              hostilePlane.hp -= 28;
              plane.cooldownSec = 0.8;
              spawnParticles(hostilePlane.x, hostilePlane.y, 2, 'muzzle', 12);
            }
          }
        } else if (plane.state === 'rtb') {
          if (!carrier || carrier.sunk) {
            sim.aircraft.splice(i, 1);
            continue;
          }
          const dx = carrier.x - plane.x;
          const dy = carrier.y + 14 - plane.y;
          plane.vx += (Math.sign(dx || 1) * 155 - plane.vx) * dt * 2.6;
          plane.vy += (dy * 0.9 - plane.vy) * dt * 2.2;
          if (Math.hypot(dx, dy) < 42) {
            sim.aircraft.splice(i, 1);
            continue;
          }
        }

        plane.x += (plane.vx + weather.windDirection * weather.windSpeedKnots * 0.35) * dt;
        plane.y += plane.vy * dt;
        plane.trail.push({ x: plane.x, y: plane.y });
        if (plane.trail.length > 14) plane.trail.shift();

        if (plane.hp <= 0) {
          spawnParticles(plane.x, plane.y, 12, 'fire', 30);
          spawnParticles(plane.x, plane.y, 6, 'smoke', 20);
          sim.aircraft.splice(i, 1);
        }
      }

      // 3. Projectiles & Tracer Trails
      for (let i = sim.projectiles.length - 1; i >= 0; i--) {
        const p = sim.projectiles[i];
        p.ageSec += dt;
        if (p.ageSec >= p.maxAgeSec) {
          sim.projectiles.splice(i, 1);
          continue;
        }

        const waveH = sampleWaveHeightM(p.x, sim.timeSec, weather);

        if (p.kind === 'torpedo_tube') {
          if (p.y > waveH - 2) {
            p.vy = -12;
          } else if (p.ammo === 'homing' || p.ageSec > 0.5) {
            const target = sim.ships.find(
              (s) => s.team !== p.team && !s.sunk && Math.abs(s.x - p.x) < 1600,
            );
            if (target) {
              const desiredVy = Math.max(-18, Math.min(18, (target.y - p.y) * 1.4));
              p.vy += (desiredVy - p.vy) * dt * 3;
            }
          }
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (Math.random() < dt * 15) {
            spawnParticles(p.x, p.y, 1, 'bubble', 4);
          }
        } else if (p.kind === 'missile_vls') {
          const target = sim.ships.find((s) => s.team !== p.team && !s.sunk);
          if (p.ageSec < 0.7) {
            p.vy -= GRAVITY * 0.3 * dt;
          } else if (target) {
            const dx = target.x - p.x;
            const cruiseY = Math.abs(dx) > 420 ? 110 : target.y + 6;
            const dy = cruiseY - p.y;
            const spd = 340;
            const ang = Math.atan2(dy, dx);
            p.vx += (Math.cos(ang) * spd - p.vx) * dt * 4;
            p.vy += (Math.sin(ang) * spd - p.vy) * dt * 4;
          }
          p.vx += weather.windDirection * weather.windSpeedKnots * 0.12 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (Math.random() < dt * 24) {
            spawnParticles(p.x, p.y, 1, 'smoke', 5);
          }
        } else if (p.kind === 'depth_charge') {
          if (p.y > waveH) {
            p.vy -= GRAVITY * dt;
            p.vx += weather.windDirection * weather.windSpeedKnots * 0.2 * dt;
          } else {
            p.vx *= Math.exp(-dt * 3.5);
            p.vy = -22;
            if (Math.random() < dt * 10) spawnParticles(p.x, p.y, 1, 'bubble', 4);
            if (Math.abs(p.y - waveH) >= (p.detonationDepthM ?? 45)) {
              for (const s of sim.ships) {
                if (s.team !== p.team && !s.sunk && Math.hypot(s.x - p.x, s.y - p.y) < p.splashRadius * 1.7) {
                  applyDamageToShip(s, p.x, p.y, p.damage, p.caliberMm, p.ammo, p.splashRadius * 1.5, p.team);
                }
              }
              spawnParticles(p.x, p.y, 12, 'bubble', 35);
              if (Math.abs(p.y - waveH) < 42) {
                spawnWaterSplash(p.x, waveH, Math.max(220, p.caliberMm), true);
              }
              navalAudio.playHit(true);
              sim.projectiles.splice(i, 1);
              continue;
            }
          }
          p.x += p.vx * dt;
          p.y += p.vy * dt;
        } else {
          p.vx += weather.windDirection * weather.windSpeedKnots * 0.28 * dt;
          p.vy -= GRAVITY * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;

          if (p.y <= waveH) {
            spawnWaterSplash(p.x, waveH, p.caliberMm, false);
            navalAudio.playSplash();
            sim.projectiles.splice(i, 1);
            continue;
          }
        }

        // Record long tracer trail points
        p.trail.push({ x: p.x, y: p.y });
        if (p.trail.length > 18) p.trail.shift();

        // Ship Collision
        let hitSomething = false;
        for (const s of sim.ships) {
          if (s.team === p.team || s.sunk) continue;
          const halfLenM = s.blueprint.gridCols * 3.0;
          const hullTopM = s.y + 18;
          const hullBotM = s.y - 14;
          if (Math.abs(p.x - s.x) <= halfLenM && p.y <= hullTopM && p.y >= hullBotM) {
            applyDamageToShip(s, p.x, p.y, p.damage, p.caliberMm, p.ammo, p.splashRadius, p.team);
            hitSomething = true;
            break;
          }
        }
        if (hitSomething) {
          sim.projectiles.splice(i, 1);
          continue;
        }

        if (p.kind === 'ciws' || p.kind === 'autocannon') {
          for (const plane of sim.aircraft) {
            if (plane.team !== p.team && Math.hypot(plane.x - p.x, plane.y - p.y) < 26) {
              plane.hp -= p.damage;
              hitSomething = true;
              break;
            }
          }
          if (hitSomething) {
            sim.projectiles.splice(i, 1);
          }
        }
      }

      // 4. Particles & Water Splash Plumes
      for (let i = sim.plumes.length - 1; i >= 0; i--) {
        const pl = sim.plumes[i];
        pl.life += dt;
        if (pl.life >= pl.maxLife) {
          sim.plumes.splice(i, 1);
          continue;
        }
        pl.x += pl.driftVx * dt;
        pl.baseY = sampleWaveHeightM(pl.x, sim.timeSec, weather);
      }

      for (let i = sim.particles.length - 1; i >= 0; i--) {
        const pt = sim.particles[i];
        pt.life += dt;
        if (pt.life >= pt.maxLife) {
          sim.particles.splice(i, 1);
          continue;
        }
        if (pt.kind === 'splash' || pt.kind === 'droplet') {
          pt.vy -= GRAVITY * (pt.kind === 'droplet' ? 0.92 : 0.72) * dt;
          pt.vx *= Math.exp(-dt * 0.45);
        } else if (pt.kind === 'mist') {
          pt.vy *= Math.exp(-dt * 2.4);
          pt.size += 8 * dt;
        } else if (pt.kind === 'foam') {
          pt.size += 3.5 * dt;
          pt.y = sampleWaveHeightM(pt.x, sim.timeSec, weather);
        }
        pt.x += pt.vx * dt;
        if (pt.kind !== 'foam') {
          pt.y += pt.vy * dt;
        }
        if (pt.kind === 'droplet' && pt.life > 0.18 && pt.y < sampleWaveHeightM(pt.x, sim.timeSec, weather) - 1.2) {
          sim.particles.splice(i, 1);
        }
      }

      // Decay camera shake smoothly
      if (sim.shakeIntensity > 0.05) {
        sim.shakeX = (Math.random() - 0.5) * 2 * sim.shakeIntensity;
        sim.shakeY = (Math.random() - 0.5) * 1.6 * sim.shakeIntensity;
        sim.shakeIntensity *= Math.exp(-dt * 14);
      } else {
        sim.shakeIntensity = 0;
        sim.shakeX = 0;
        sim.shakeY = 0;
      }

      // 5. Camera Modes (centered directly on active vessel)
      const playerShip = sim.ships[0];
      const leadFriendlyPlane = sim.aircraft.find((a) => a.team === 'player');
      if (cameraMode === 'ship' && playerShip) {
        sim.cameraX += (playerShip.x - sim.cameraX) * Math.min(1, dt * 6);
        sim.cameraY += (playerShip.y * 0.85 - sim.cameraY) * Math.min(1, dt * 4);
      } else if (cameraMode === 'target' && selectedTarget) {
        sim.cameraX += (selectedTarget.x - sim.cameraX) * Math.min(1, dt * 5);
        sim.cameraY += (selectedTarget.y * 0.85 - sim.cameraY) * Math.min(1, dt * 4);
      } else if (cameraMode === 'aircraft') {
        if (leadFriendlyPlane) {
          sim.cameraX += (leadFriendlyPlane.x - sim.cameraX) * Math.min(1, dt * 5);
          sim.cameraY += (leadFriendlyPlane.y * 0.55 - sim.cameraY) * Math.min(1, dt * 4);
        } else if (playerShip) {
          sim.cameraX += (playerShip.x - sim.cameraX) * Math.min(1, dt * 6);
          sim.cameraY += (playerShip.y * 0.85 - sim.cameraY) * Math.min(1, dt * 4);
        }
      } else {
        if (sim.keys['q']) sim.cameraX -= 460 * dt;
        if (sim.keys['e']) sim.cameraX += 460 * dt;
      }

      // 6. Victory / Defeat Check
      const remaining = sim.ships.filter((s) => s.team === 'enemy' && !s.sunk).length;
      if (remaining === 0 && battleOutcome === 'active') {
        setBattleOutcome('victory');
      } else if (playerShip && playerShip.sunk && battleOutcome === 'active') {
        setBattleOutcome('defeat');
      }
    };

    const drawScene = () => {
      const canvas = canvasRef.current;
      const sim = simRef.current;
      if (!canvas || !sim) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      const weather = scenario.weather;
      const seaLevelScreenY = h * 0.62 + sim.cameraY * PX_PER_METER;

      const worldToScreenX = (wx: number) => w * 0.5 + (wx - sim.cameraX) * PX_PER_METER + sim.shakeX;
      const worldToScreenY = (wy: number) => seaLevelScreenY - wy * PX_PER_METER + sim.shakeY;

      // 1. Moody Atmospheric Sky + Horizon Haze + Storm Clouds
      const skyGrad = ctx.createLinearGradient(0, 0, 0, Math.max(120, seaLevelScreenY));
      if (weather.timeOfDay === 'night') {
        skyGrad.addColorStop(0, '#040910');
        skyGrad.addColorStop(0.7, '#0B1522');
        skyGrad.addColorStop(1, '#162433');
      } else if (weather.timeOfDay === 'dusk') {
        skyGrad.addColorStop(0, '#121826');
        skyGrad.addColorStop(0.55, '#33283B');
        skyGrad.addColorStop(0.88, '#6D4437');
        skyGrad.addColorStop(1, '#8C5B44');
      } else {
        skyGrad.addColorStop(0, '#09131E');
        skyGrad.addColorStop(0.6, '#162739');
        skyGrad.addColorStop(1, '#263C50');
      }
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, h);

      // Subtle horizon atmospheric scattering glow
      const horizGlow = ctx.createLinearGradient(0, seaLevelScreenY - 70, 0, seaLevelScreenY + 12);
      horizGlow.addColorStop(0, 'rgba(148, 163, 184, 0)');
      horizGlow.addColorStop(
        0.75,
        weather.timeOfDay === 'dusk' ? 'rgba(251, 146, 60, 0.14)' : 'rgba(148, 197, 224, 0.1)',
      );
      horizGlow.addColorStop(1, 'rgba(15, 23, 42, 0)');
      ctx.fillStyle = horizGlow;
      ctx.fillRect(0, seaLevelScreenY - 70, w, 82);

      if (sim.lightningAlpha > 0.01) {
        ctx.fillStyle = `rgba(224, 242, 254, ${sim.lightningAlpha * 0.42})`;
        ctx.fillRect(0, 0, w, h);
      }

      // Volumetric multi-layered storm cloud banks with parallax
      for (let i = 0; i < 8; i++) {
        const cx = ((i * 290 - sim.cameraX * 0.06 + sim.timeSec * weather.windDirection * 4) % (w + 480) + (w + 480)) % (w + 480) - 240;
        const cy = seaLevelScreenY - 55 - (i % 4) * 44;
        const cw = 180 + (i % 3) * 55;
        const ch = 26 + (i % 2) * 12;
        const cGrad = ctx.createRadialGradient(cx, cy - 6, 12, cx, cy, cw);
        const lit = sim.lightningAlpha > 0.1 ? 0.14 : 0.045;
        cGrad.addColorStop(0, `rgba(226, 232, 240, ${lit})`);
        cGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
        ctx.fillStyle = cGrad;
        ctx.beginPath();
        ctx.ellipse(cx, cy, cw, ch, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Deep Underwater Zone behind submerged hulls + subtle caustic shafts
      const seaGrad = ctx.createLinearGradient(0, seaLevelScreenY, 0, h);
      seaGrad.addColorStop(0, '#0C1E30');
      seaGrad.addColorStop(0.35, '#071320');
      seaGrad.addColorStop(1, '#030910');
      ctx.fillStyle = seaGrad;
      ctx.fillRect(0, seaLevelScreenY, w, h - seaLevelScreenY);

      ctx.save();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.032)';
      for (let i = 0; i < 7; i++) {
        const rayX = ((i * 260 - sim.cameraX * 0.4 + sim.timeSec * 12) % (w + 200) + (w + 200)) % (w + 200) - 100;
        ctx.beginPath();
        ctx.moveTo(rayX, seaLevelScreenY);
        ctx.lineTo(rayX + 55, seaLevelScreenY);
        ctx.lineTo(rayX - 35, h);
        ctx.lineTo(rayX - 95, h);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // Depth ticks for submarine context
      if (sim.ships[0]?.stats.canSubmerge) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.font = '500 10px "JetBrains Mono", monospace';
        for (let d = 25; d <= 150; d += 25) {
          const dy = worldToScreenY(-d);
          if (dy > seaLevelScreenY + 14 && dy < h - 10) {
            ctx.fillText(`-${d}m`, 14, dy);
          }
        }
      }

      // 3. Draw Ships (Molded Continuous Hull + Placed Superstructure/Weapons + Damage Markers)
      for (const ship of sim.ships) {
        if (ship.sunk) continue;
        const sx = worldToScreenX(ship.x);
        const sy = worldToScreenY(ship.y);
        if (sx < -450 || sx > w + 450) continue;

        const cellPx = 6 * PX_PER_METER;
        const totalW = ship.blueprint.gridCols * cellPx;
        const wlY = ship.stats.waterlineRow * cellPx;
        const hpRatio = ship.totalHp / ship.maxTotalHp;

        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(-ship.pitchRad);
        if (ship.facing === -1) {
          ctx.scale(-1, 1);
        }

        // Continuous molded steel-gray + crimson anti-fouling hull
        drawMoldedHull(ctx, ship.blueprint, -totalW * 0.5, -wlY, cellPx, hpRatio);

        // Placed flight decks first, then bridges, turrets, funnels, radars, VLS, engines
        const orderedParts = [...ship.parts].sort((a, b) => {
          const sa = PARTS_BY_ID[a.placed.partId]?.shape;
          const sb = PARTS_BY_ID[b.placed.partId]?.shape;
          const ra = sa === 'flight_deck' || sa === 'catapult' ? 0 : 1;
          const rb = sb === 'flight_deck' || sb === 'catapult' ? 0 : 1;
          return ra - rb;
        });

        for (const ps of orderedParts) {
          const pShape = PARTS_BY_ID[ps.placed.partId]?.shape;
          if (pShape === 'ammo_rack') continue;
          drawPlacedPart(ctx, ps.placed, -totalW * 0.5, -wlY, {
            cellPx,
            hullColor: ship.blueprint.hullColor,
            accentColor: ship.blueprint.accentColor,
            hpRatio: ps.hp / ps.maxHp,
            aimAngleRad: ps.aimAngleRad,
            timeSec: sim.timeSec,
            offline: ps.offline || ps.hp <= 0,
          });
        }

        // Hull Breach Holes (jagged open hull tears) or Welded Steel Repair Patches
        for (const hole of ship.breachHoles) {
          const hxLocal = hole.relX * PX_PER_METER;
          const hyLocal = -hole.relY * PX_PER_METER;

          if (hole.patched) {
            // Riveted welded steel repair plate over former breach
            const pw = hole.radius * 2.1;
            const ph = hole.radius * 1.65;
            ctx.fillStyle = '#334155';
            ctx.fillRect(hxLocal - pw * 0.5, hyLocal - ph * 0.5, pw, ph);
            ctx.strokeStyle = '#94A3B8';
            ctx.lineWidth = 1;
            ctx.strokeRect(hxLocal - pw * 0.5, hyLocal - ph * 0.5, pw, ph);
            ctx.fillStyle = '#CBD5E1';
            ctx.fillRect(hxLocal - pw * 0.4, hyLocal - ph * 0.35, 1.4, 1.4);
            ctx.fillRect(hxLocal + pw * 0.4 - 1.4, hyLocal - ph * 0.35, 1.4, 1.4);
            ctx.fillRect(hxLocal - pw * 0.4, hyLocal + ph * 0.35 - 1.4, 1.4, 1.4);
            ctx.fillRect(hxLocal + pw * 0.4 - 1.4, hyLocal + ph * 0.35 - 1.4, 1.4, 1.4);
            continue;
          }

          // Blast soot halo around tear
          const sootGrad = ctx.createRadialGradient(
            hxLocal,
            hyLocal,
            hole.radius * 0.35,
            hxLocal,
            hyLocal,
            hole.radius * 2.1,
          );
          sootGrad.addColorStop(0, 'rgba(10, 12, 16, 0.85)');
          sootGrad.addColorStop(0.55, 'rgba(24, 24, 27, 0.55)');
          sootGrad.addColorStop(1, 'rgba(10, 12, 16, 0)');
          ctx.fillStyle = sootGrad;
          ctx.beginPath();
          ctx.arc(hxLocal, hyLocal, hole.radius * 2.1, 0, Math.PI * 2);
          ctx.fill();

          // Jagged torn steel rim + pitch-black hull breach cavity
          ctx.beginPath();
          hole.jaggedPts.forEach((pt, idx) => {
            const vx = hxLocal + Math.cos(pt.ang) * hole.radius * pt.rMult * 1.18;
            const vy = hyLocal + Math.sin(pt.ang) * hole.radius * pt.rMult * 0.92;
            if (idx === 0) ctx.moveTo(vx, vy);
            else ctx.lineTo(vx, vy);
          });
          ctx.closePath();
          ctx.fillStyle = '#030508';
          ctx.fill();
          ctx.strokeStyle = hole.leakingWater ? '#64748B' : '#94A3B8';
          ctx.lineWidth = 1.4;
          ctx.stroke();

          // Subtle internal structural rib / ember glint inside deep breach
          ctx.strokeStyle = hole.leakingWater ? 'rgba(56, 189, 248, 0.5)' : 'rgba(249, 115, 22, 0.45)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(hxLocal - hole.radius * 0.45, hyLocal - hole.radius * 0.35);
          ctx.lineTo(hxLocal + hole.radius * 0.45, hyLocal + hole.radius * 0.35);
          ctx.stroke();
        }

        // Subtle OFF badge above offline key subsystems on player vessel
        if (ship.isPlayerControlled) {
          for (const ps of orderedParts) {
            if (!ps.offline && ps.hp > 0) continue;
            const def = PARTS_BY_ID[ps.placed.partId];
            if (!def || def.shape === 'ammo_rack') continue;
            const px = -totalW * 0.5 + (ps.placed.gx + def.width * 0.5) * cellPx;
            const py = -wlY + ps.placed.gy * cellPx - 4;
            ctx.save();
            ctx.translate(px, py);
            if (ship.facing === -1) ctx.scale(-1, 1);
            ctx.fillStyle = 'rgba(127, 29, 29, 0.9)';
            ctx.fillRect(-11, -9, 22, 9);
            ctx.fillStyle = '#FCA5A5';
            ctx.font = 'bold 7px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('OFF', 0, -2);
            ctx.restore();
          }
        }

        // Compartment Tactical Damage Markers (+ medical/repair, flame, flooding droplet) on damaged ships
        if (hpRatio < 0.98 || ship.flooding > 0.02) {
          const bridgePart =
            ship.parts.find((p) => p.placed.partId.includes('bridge') || p.placed.partId.includes('conning')) ??
            ship.parts[0];
          if (bridgePart) {
            const bx = -totalW * 0.5 + (bridgePart.placed.gx + 0.5) * cellPx;
            const by = -wlY + (bridgePart.placed.gy + 0.5) * cellPx;

            // Undo horizontal flip so icons aren't mirrored
            ctx.save();
            ctx.translate(bx, by);
            if (ship.facing === -1) ctx.scale(-1, 1);

            // Green repair cross
            ctx.fillStyle = '#4ADE80';
            ctx.fillRect(-5, -12, 10, 3);
            ctx.fillRect(-1.5, -15.5, 3, 10);

            if (hpRatio < 0.78) {
              // Red fire marker
              ctx.fillStyle = '#EF4444';
              ctx.beginPath();
              ctx.moveTo(8, -6);
              ctx.lineTo(13, 3);
              ctx.lineTo(3, 3);
              ctx.closePath();
              ctx.fill();
            }

            if (ship.flooding > 0.02) {
              // Blue flooding droplet
              ctx.fillStyle = '#38BDF8';
              ctx.beginPath();
              ctx.arc(-6, 6, 3.5, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }
        }

        ctx.restore();
      }

      // 4. Translucent Layered Ocean Surface + Specular Crest Sheen + Crisp Foam Crest
      ctx.beginPath();
      for (let px = 0; px <= w; px += 10) {
        const wx = sim.cameraX + (px - w * 0.5) / PX_PER_METER;
        const wy = worldToScreenY(sampleWaveHeightM(wx + 45, sim.timeSec * 0.85, weather) * 0.75) - 3;
        if (px === 0) ctx.moveTo(px, wy);
        else ctx.lineTo(px, wy);
      }
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.26)';
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let px = 0; px <= w; px += 8) {
        const wx = sim.cameraX + (px - w * 0.5) / PX_PER_METER;
        const wy = worldToScreenY(sampleWaveHeightM(wx, sim.timeSec, weather));
        ctx.lineTo(px, wy);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      const fgWaterGrad = ctx.createLinearGradient(0, seaLevelScreenY - 12, 0, h);
      fgWaterGrad.addColorStop(0, 'rgba(16, 42, 66, 0.46)');
      fgWaterGrad.addColorStop(0.25, 'rgba(8, 24, 42, 0.62)');
      fgWaterGrad.addColorStop(1, 'rgba(3, 10, 18, 0.78)');
      ctx.fillStyle = fgWaterGrad;
      ctx.fill();

      // Subtle sky specular crest ribbon + whitewater wave highlight
      ctx.beginPath();
      for (let px = 0; px <= w; px += 8) {
        const wx = sim.cameraX + (px - w * 0.5) / PX_PER_METER;
        const wy = worldToScreenY(sampleWaveHeightM(wx, sim.timeSec, weather));
        if (px === 0) ctx.moveTo(px, wy);
        else ctx.lineTo(px, wy);
      }
      ctx.strokeStyle =
        weather.timeOfDay === 'dusk' ? 'rgba(253, 224, 171, 0.72)' : 'rgba(226, 232, 240, 0.88)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // 5. Strike Aircraft (Detailed Naval Fighters + Jet Contrails + Ordnance Pips)
      for (const plane of sim.aircraft) {
        const px = worldToScreenX(plane.x);
        const py = worldToScreenY(plane.y);

        // Jet contrail ribbon
        if (plane.trail.length > 1) {
          ctx.beginPath();
          for (let t = 0; t < plane.trail.length; t++) {
            const tx = worldToScreenX(plane.trail[t].x);
            const ty = worldToScreenY(plane.trail[t].y);
            if (t === 0) ctx.moveTo(tx, ty);
            else ctx.lineTo(tx, ty);
          }
          ctx.strokeStyle =
            plane.team === 'player' ? 'rgba(226, 232, 240, 0.35)' : 'rgba(252, 165, 165, 0.35)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        if (px < -60 || px > w + 60) continue;

        ctx.save();
        ctx.translate(px, py);
        const pitchAng = Math.atan2(-plane.vy, Math.abs(plane.vx) + 1);
        if (plane.vx < 0) ctx.scale(-1, 1);
        ctx.rotate(pitchAng);

        // Afterburner flame
        const flameLen = 6 + Math.sin(sim.timeSec * 36 + plane.id) * 3;
        ctx.fillStyle = '#F97316';
        ctx.beginPath();
        ctx.moveTo(-13, 0);
        ctx.lineTo(-13 - flameLen, -2.5);
        ctx.lineTo(-13 - flameLen, 2.5);
        ctx.closePath();
        ctx.fill();

        // Fuselage & swept carrier wing
        ctx.fillStyle = plane.team === 'player' ? '#CBD5E1' : '#FCA5A5';
        ctx.beginPath();
        ctx.moveTo(-14, 2);
        ctx.lineTo(16, 1.5);
        ctx.lineTo(11, -1.5);
        ctx.lineTo(-3, -2.5);
        ctx.lineTo(-10, -8); // vertical tail fin
        ctx.lineTo(-14, -8);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Swept main wing
        ctx.fillStyle = plane.team === 'player' ? '#94A3B8' : '#F87171';
        ctx.beginPath();
        ctx.moveTo(4, 1);
        ctx.lineTo(-8, 6);
        ctx.lineTo(-11, 5);
        ctx.lineTo(-2, 0.5);
        ctx.closePath();
        ctx.fill();

        // Cockpit canopy
        ctx.fillStyle = plane.team === 'player' ? '#38BDF8' : '#FBBF24';
        ctx.beginPath();
        ctx.ellipse(5, -2, 4, 1.8, 0.1, Math.PI, 0);
        ctx.fill();

        // Underwing bombs remaining pips
        for (let a = 0; a < plane.ammoLeft; a++) {
          ctx.fillStyle = '#FACC15';
          ctx.fillRect(-4 + a * 4, 3.5, 2.5, 2);
        }

        ctx.restore();
      }

      // 6. Projectiles + Long Golden Tracer Lines (matches screenshots!)
      for (const p of sim.projectiles) {
        const px = worldToScreenX(p.x);
        const py = worldToScreenY(p.y);

        // Tapered incandescent tracer streak (fades smoothly toward tail)
        if (p.trail.length > 1 && p.kind !== 'torpedo_tube' && p.kind !== 'depth_charge') {
          const tLen = p.trail.length;
          ctx.lineWidth = p.caliberMm >= 200 ? 2.0 : 1.3;
          for (let t = 1; t < tLen; t++) {
            const frac = t / tLen;
            ctx.beginPath();
            ctx.moveTo(worldToScreenX(p.trail[t - 1].x), worldToScreenY(p.trail[t - 1].y));
            ctx.lineTo(worldToScreenX(p.trail[t].x), worldToScreenY(p.trail[t].y));
            ctx.strokeStyle =
              p.kind === 'missile_vls'
                ? `rgba(248, 250, 252, ${frac * 0.65})`
                : `rgba(253, 224, 71, ${frac * 0.78})`;
            ctx.stroke();
          }
        }

        if (px < -60 || px > w + 60) continue;

        ctx.save();
        ctx.translate(px, py);
        const ang = Math.atan2(-p.vy, p.vx);
        ctx.rotate(ang);

        if (p.kind === 'torpedo_tube') {
          ctx.fillStyle = '#F59E0B';
          ctx.fillRect(-7, -2, 14, 4);
        } else if (p.kind === 'missile_vls') {
          ctx.fillStyle = '#F8FAFC';
          ctx.fillRect(-8, -2, 16, 4);
          ctx.fillStyle = '#F97316';
          ctx.fillRect(-13, -1.5, 5, 3);
        } else if (p.kind === 'depth_charge') {
          ctx.fillStyle = '#94A3B8';
          ctx.beginPath();
          ctx.arc(0, 0, 4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const r = p.caliberMm >= 200 ? 4.2 : p.caliberMm >= 100 ? 3.2 : 2.3;
          ctx.fillStyle = p.ammo === 'incendiary' ? '#FB923C' : '#FDE047';
          ctx.fillRect(-r * 2.8, -r * 0.55, r * 4.2, r * 1.1);
        }
        ctx.restore();
      }

      // 7. Realistic Water Plumes + Spray Droplets, Sea Mist, Foam, Muzzle Flashes & Smoke
      for (const pl of sim.plumes) {
        const px = worldToScreenX(pl.x);
        const py = worldToScreenY(pl.baseY);
        if (px < -120 || px > w + 120) continue;

        const prog = pl.life / pl.maxLife;
        // Fast ballistic rise then gentle gravity collapse
        const riseCurve = prog < 0.28 ? Math.sin((prog / 0.28) * Math.PI * 0.5) : Math.cos(((prog - 0.28) / 0.72) * Math.PI * 0.5);
        const curH = Math.max(2, pl.maxHeightM * PX_PER_METER * riseCurve);
        const curW = pl.widthM * PX_PER_METER * (0.75 + prog * 0.85);
        const alpha = Math.max(0, 1 - Math.pow(prog, 1.55));

        ctx.save();
        ctx.globalAlpha = alpha;

        // Main turbulent water column
        const colGrad = ctx.createLinearGradient(px, py - curH, px, py + 4);
        colGrad.addColorStop(0, 'rgba(248, 250, 252, 0.94)');
        colGrad.addColorStop(0.45, 'rgba(224, 242, 254, 0.78)');
        colGrad.addColorStop(0.85, 'rgba(148, 197, 224, 0.45)');
        colGrad.addColorStop(1, 'rgba(56, 120, 160, 0.18)');
        ctx.fillStyle = colGrad;

        ctx.beginPath();
        ctx.moveTo(px - curW * 0.72, py + 3);
        ctx.quadraticCurveTo(px - curW * 0.48, py - curH * 0.52, px - curW * 0.14, py - curH);
        ctx.quadraticCurveTo(px, py - curH - 5, px + curW * 0.14, py - curH);
        ctx.quadraticCurveTo(px + curW * 0.48, py - curH * 0.52, px + curW * 0.72, py + 3);
        ctx.closePath();
        ctx.fill();

        // Secondary flanking water jets
        const sideOffset = curW * 0.46;
        const sideH = curH * 0.62;
        ctx.fillStyle = 'rgba(241, 245, 249, 0.52)';
        for (const dir of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(px + dir * sideOffset * 0.25, py + 2);
          ctx.quadraticCurveTo(px + dir * sideOffset * 1.15, py - sideH * 0.65, px + dir * sideOffset * 1.35, py - sideH);
          ctx.quadraticCurveTo(px + dir * sideOffset * 0.75, py - sideH * 0.3, px + dir * sideOffset * 0.95, py + 2);
          ctx.closePath();
          ctx.fill();
        }

        // Bright sunlit foam crown at plume tip
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.beginPath();
        ctx.ellipse(px, py - curH * 0.92, curW * 0.22, Math.max(2, curH * 0.12), 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }

      for (const pt of sim.particles) {
        const px = worldToScreenX(pt.x);
        const py = worldToScreenY(pt.y);
        const progress = pt.life / pt.maxLife;
        const alpha = Math.max(0, 1 - progress);

        if (pt.kind === 'ring') {
          ctx.save();
          ctx.strokeStyle = `rgba(241, 245, 249, ${alpha * 0.72})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.ellipse(px, py, pt.size + progress * 44, 2.5 + progress * 6, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          continue;
        }

        if (pt.kind === 'droplet') {
          ctx.save();
          ctx.translate(px, py);
          const ang = Math.atan2(-pt.vy, pt.vx);
          ctx.rotate(ang);
          ctx.globalAlpha = alpha * 0.9;
          ctx.fillStyle = pt.color;
          const speedLen = Math.min(11, Math.max(3, Math.hypot(pt.vx, pt.vy) * 0.22));
          ctx.beginPath();
          ctx.ellipse(0, 0, speedLen, pt.size * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }

        if (pt.kind === 'mist') {
          ctx.save();
          const grad = ctx.createRadialGradient(px, py, 1, px, py, pt.size);
          grad.addColorStop(0, `rgba(241, 245, 249, ${alpha * 0.42})`);
          grad.addColorStop(0.55, `rgba(224, 242, 254, ${alpha * 0.22})`);
          grad.addColorStop(1, 'rgba(224, 242, 254, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(px, py, pt.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }

        if (pt.kind === 'foam') {
          ctx.save();
          ctx.globalAlpha = alpha * 0.65;
          ctx.fillStyle = pt.color;
          ctx.beginPath();
          ctx.ellipse(px, py + 1, pt.size * 1.8, pt.size * 0.45, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }

        if (pt.kind === 'muzzle' || pt.kind === 'fire') {
          ctx.save();
          const rad = pt.kind === 'muzzle' ? pt.size * (0.8 + progress * 1.1) : pt.size * (1 + progress * 0.5);
          const fGrad = ctx.createRadialGradient(px, py, 0, px, py, rad);
          fGrad.addColorStop(0, `rgba(255, 255, 240, ${alpha})`);
          fGrad.addColorStop(0.45, pt.kind === 'muzzle' ? `rgba(253, 224, 71, ${alpha * 0.85})` : `rgba(249, 115, 22, ${alpha * 0.8})`);
          fGrad.addColorStop(1, 'rgba(234, 88, 12, 0)');
          ctx.fillStyle = fGrad;
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }

        if (pt.kind === 'smoke') {
          ctx.save();
          const rad = pt.size * (1 + progress * 1.4);
          const sGrad = ctx.createRadialGradient(px, py, 1, px, py, rad);
          sGrad.addColorStop(0, `rgba(30, 41, 59, ${alpha * 0.55})`);
          sGrad.addColorStop(0.6, `rgba(51, 65, 85, ${alpha * 0.3})`);
          sGrad.addColorStop(1, 'rgba(51, 65, 85, 0)');
          ctx.fillStyle = sGrad;
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(px, py, pt.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 8. Rain & Fog Atmospheric Overlays
      if (weather.rainIntensity > 0.05) {
        ctx.strokeStyle = `rgba(203, 213, 225, ${Math.min(0.42, weather.rainIntensity * 0.34)})`;
        ctx.lineWidth = 1;
        const count = Math.floor(weather.rainIntensity * 170);
        for (let i = 0; i < count; i++) {
          const rx =
            (((i * 113 + sim.timeSec * (340 + weather.windSpeedKnots * 5) * weather.windDirection) % w) +
              w) %
            w;
          const ry = (i * 71 + sim.timeSec * 540) % h;
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx + weather.windDirection * 9, ry + 19);
          ctx.stroke();
        }
      }

      if (weather.fogDensity > 0.02) {
        ctx.fillStyle = `rgba(148, 163, 184, ${weather.fogDensity * 0.28})`;
        ctx.fillRect(0, 0, w, seaLevelScreenY + 25);
      }

      // 9. Optional Cursor Reticle when holding pointer on canvas
      if (sim.mouseDown) {
        const mx = worldToScreenX(sim.mouseWorldX);
        const my = worldToScreenY(sim.mouseWorldY);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(mx, my, 11, 0, Math.PI * 2);
        ctx.moveTo(mx - 17, my);
        ctx.lineTo(mx - 7, my);
        ctx.moveTo(mx + 7, my);
        ctx.lineTo(mx + 17, my);
        ctx.stroke();
      }
    };

    const loop = (now: number) => {
      const rawDt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (!paused && !menuOpen && battleOutcome === 'active') {
        stepSimulation(rawDt * timeScale);
      }
      drawScene();

      hudTimer += rawDt;
      if (hudTimer > 0.08 && simRef.current) {
        hudTimer = 0;
        const sim = simRef.current;
        const p = sim.ships[0];
        const enemies = sim.ships.filter((s) => s.team === 'enemy' && !s.sunk);
        const target = enemies[targetEnemyIdx % Math.max(1, enemies.length)] ?? sim.ships.find((s) => s.team === 'enemy');

        if (p) {
          const primary = getPrimaryMainBattery(p);
          const distM = target ? Math.round(Math.abs(target.x - p.x)) : 0;
          const windDriftHint =
            scenario.weather.windDirection * scenario.weather.windSpeedKnots * 0.25 * (target && target.x >= p.x ? 1 : -1);
          const idealDeg = solveIdealElevationDeg(distM, primary.muzzleVelocity, windDriftHint);

          const hasWeapon = (kind: WeaponKind) =>
            p.parts.some((ps) => !ps.offline && ps.hp > 0 && PARTS_BY_ID[ps.placed.partId]?.weapon?.kind === kind);

          const pSys = computeShipSubsystems(p);
          const activeBreaches = p.breachHoles.filter((h) => !h.patched).length;
          const needsRepair =
            pSys.offlineCount > 0 ||
            pSys.damagedCount > 0 ||
            activeBreaches > 0 ||
            p.flooding > 0.01;

          const playerDmgRatio = Math.max(0, 1 - p.totalHp / p.maxTotalHp);
          const targetDmgRatio = target ? Math.max(0, 1 - target.totalHp / target.maxTotalHp) : 0;

          const airbornePlayerPlanes = sim.aircraft.filter((a) => a.carrierUid === p.uid).length;
          const airCapacity = getCarrierCapacity(p);

          setHud({
            playerHp: Math.round(p.totalHp),
            playerMaxHp: p.maxTotalHp,
            playerWounded: Math.round(playerDmgRatio * 48),
            speedKnots: Math.round((Math.abs(p.vx) / 1.13) * 10) / 10,
            throttle: p.throttle,
            depthM: Math.max(0, Math.round(-p.y)),
            targetDepthM: Math.round(p.targetDepthM),
            floodingPct: Math.round(p.flooding * 100),
            canSubmerge: p.stats.canSubmerge,
            maxDiveM: p.stats.maxDiveDepthM,
            hasCarrierAir: airCapacity > 0,
            airborneCount: airbornePlayerPlanes,
            airCapacity,
            airCooldownSec: Math.round(p.airLaunchCooldownSec * 10) / 10,
            hasMissiles: hasWeapon('missile_vls'),
            hasTorpedoes: hasWeapon('torpedo_tube'),
            hasDepth: hasWeapon('depth_charge'),
            targetLabel: target ? target.label.toUpperCase() : 'ENEMY',
            targetHp: target ? Math.round(target.totalHp) : 0,
            targetMaxHp: target ? target.maxTotalHp : 100,
            targetWounded: Math.round(targetDmgRatio * 48),
            targetFloodingPct: target ? Math.round(target.flooding * 100) : 0,
            targetDistanceM: distM,
            idealElevDeg: idealDeg,
            primaryCaliberMm: primary.caliberMm,
            enemiesRemaining: enemies.length,
            enemiesTotal: scenario.enemies.length,
            shotsFired: sim.shotsFired,
            hitsLanded: sim.hitsLanded,
            damageDealt: sim.damageDealt,
            repairKitsRemaining: p.repairKitsRemaining,
            repairActiveSec: Math.round(p.repairActiveSec * 10) / 10,
            needsRepair,
            activeBreaches,
            engStatus: pSys.engStatus,
            wpnStatus: pSys.wpnStatus,
            radarStatus: pSys.radarStatus,
            ammoStatus: pSys.ammoStatus,
            radarOnline: pSys.radarOnline,
            offlineCount: pSys.offlineCount,
            damagedCount: pSys.damagedCount,
            alertBanner: sim.alertBanner
              ? { text: sim.alertBanner.text, kind: sim.alertBanner.kind }
              : null,
          });
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [
    paused,
    menuOpen,
    timeScale,
    battleOutcome,
    scenario,
    activeWeaponGroup,
    aimAuto,
    manualElevDeg,
    cameraMode,
    targetEnemyIdx,
    vibrateEnabled,
  ]);

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const sim = simRef.current;
    if (!canvas || !sim) return;
    const rect = canvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const py = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const seaLevelScreenY = canvas.height * 0.62 + sim.cameraY * PX_PER_METER;
    sim.mouseWorldX = sim.cameraX + (px - canvas.width * 0.5) / PX_PER_METER;
    sim.mouseWorldY = (seaLevelScreenY - py) / PX_PER_METER;
  };

  const setThrottleDirect = (val: number) => {
    if (simRef.current && simRef.current.ships[0]) {
      simRef.current.ships[0].throttle = val;
    }
  };

  const setDepthDirect = (depthM: number) => {
    if (simRef.current && simRef.current.ships[0]) {
      simRef.current.ships[0].targetDepthM = depthM;
    }
  };

  const updateElevationFromPointer = (clientY: number) => {
    const track = elevTrackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const ratio = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    setManualElevDeg(Math.round(ratio * 75));
  };

  const activeTelegraphStop = TELEGRAPH_STOPS.reduce((best, cur) =>
    Math.abs(cur.val - hud.throttle) < Math.abs(best.val - hud.throttle) ? cur : best,
  );

  const displayedElevation = aimAuto ? hud.idealElevDeg : manualElevDeg;
  const scaleBarPx = Math.round(100 * PX_PER_METER);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-[calc(100vh-65px)] bg-[#060C14] overflow-hidden select-none"
    >
      {/* Full-Viewport Live Battle Canvas */}
      <canvas
        ref={canvasRef}
        width={canvasSize.width}
        height={canvasSize.height}
        onPointerMove={handleCanvasPointerMove}
        onPointerDown={() => {
          if (simRef.current) simRef.current.mouseDown = true;
        }}
        onPointerUp={() => {
          if (simRef.current) simRef.current.mouseDown = false;
        }}
        onPointerLeave={() => {
          if (simRef.current) simRef.current.mouseDown = false;
        }}
        className="w-full h-full block cursor-crosshair"
      />

      {/* TOP-LEFT HUD: CREW + RANGEFINDER + CAMERA ICON STRIP */}
      <div className="absolute top-3 left-3 z-20 flex flex-col gap-1.5 pointer-events-auto">
        <div className="w-[218px] bg-[#0B1119]/85 border border-slate-500/60 backdrop-blur-xs">
          {/* CREW / HULL */}
          <div className="p-2 border-b border-slate-600/50">
            <div className="flex items-center justify-between text-[11px] font-bold tracking-wide text-slate-100 font-mono tabular-nums">
              <span>CREW</span>
              <span>
                {hud.playerHp}/{hud.playerMaxHp}
              </span>
            </div>
            <div className="mt-1 h-1.5 w-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all ${
                  hud.playerHp / hud.playerMaxHp < 0.35 ? 'bg-red-500' : 'bg-[#A3B86C]'
                }`}
                style={{ width: `${Math.max(0, (hud.playerHp / hud.playerMaxHp) * 100)}%` }}
              />
            </div>
            <div className="mt-1 text-[10px] text-slate-300 font-mono tabular-nums">
              Wounded {hud.playerWounded} · Flooding {hud.floodingPct}%
            </div>
          </div>

          {/* RANGEFINDER */}
          <div className="p-2 border-b border-slate-600/50">
            <div className="text-[11px] font-bold tracking-wider text-slate-100 font-mono mb-1">
              RANGEFINDER
            </div>
            <div className="space-y-0.5 text-[11px] font-mono tabular-nums text-slate-200">
              <div className="flex justify-between">
                <span className="text-slate-300">Distance</span>
                <span>{hud.radarOnline ? `${hud.targetDistanceM} m` : 'NO LOCK'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">Elevation</span>
                <span>{displayedElevation}°</span>
              </div>
              <div className={`flex justify-between ${hud.radarOnline ? 'text-amber-300' : 'text-red-400'}`}>
                <span>{hud.radarOnline ? `Ideal ${hud.primaryCaliberMm}MM` : 'Radar Offline'}</span>
                <span>{hud.radarOnline ? `${hud.idealElevDeg}°` : '---°'}</span>
              </div>
            </div>
          </div>

          {/* SUBSYSTEMS & REPAIR KIT */}
          <div className="p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-300">
              <span className="font-bold tracking-wider text-slate-100">SYSTEMS</span>
              {hud.activeBreaches > 0 && (
                <span className="text-red-400">{hud.activeBreaches} Breach</span>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1 text-[9px] font-mono text-center">
              {(
                [
                  { label: 'ENG', st: hud.engStatus },
                  { label: 'WPN', st: hud.wpnStatus },
                  { label: 'RAD', st: hud.radarStatus },
                  { label: 'AMO', st: hud.ammoStatus },
                ] as { label: string; st: SubsystemStatus }[]
              ).map((item) => {
                const cls =
                  item.st === 'off'
                    ? 'bg-red-950/90 border-red-500 text-red-300 font-bold'
                    : item.st === 'dmg'
                      ? 'bg-amber-950/75 border-amber-500/80 text-amber-300'
                      : item.st === 'none'
                        ? 'bg-slate-900/70 border-slate-700 text-slate-500'
                        : 'bg-emerald-950/50 border-emerald-600/60 text-emerald-300';
                return (
                  <div key={item.label} className={`border py-0.5 leading-tight ${cls}`}>
                    <div>{item.label}</div>
                    <div>
                      {item.st === 'off'
                        ? 'OFF'
                        : item.st === 'dmg'
                          ? 'DMG'
                          : item.st === 'none'
                            ? '---'
                            : 'OK'}
                    </div>
                  </div>
                );
              })}
            </div>

            <button
              onClick={triggerRepairKit}
              disabled={hud.repairKitsRemaining <= 0 || hud.repairActiveSec > 0 || !hud.needsRepair}
              title="Use Repair Kit to restore offline parts & seal hull breaches (R)"
              className={`w-full py-1.5 px-2 border text-[10px] font-mono font-bold flex items-center justify-between transition-colors ${
                hud.repairActiveSec > 0
                  ? 'bg-sky-900/70 border-sky-400 text-sky-200'
                  : hud.repairKitsRemaining > 0 && hud.offlineCount > 0
                    ? 'bg-amber-500 hover:bg-amber-400 border-amber-300 text-slate-950 animate-pulse'
                    : hud.repairKitsRemaining > 0 && hud.needsRepair
                      ? 'bg-[#A3B86C] hover:bg-[#B2C67C] border-[#D4E09B] text-slate-950'
                      : 'bg-[#121A26] border-slate-700 text-slate-500 cursor-not-allowed'
              }`}
            >
              <span className="flex items-center gap-1">
                <Wrench className="w-3 h-3" />
                {hud.repairActiveSec > 0
                  ? `REPAIRING ${hud.repairActiveSec.toFixed(1)}s`
                  : hud.repairKitsRemaining > 0
                    ? 'REPAIR KIT [R]'
                    : 'NO REPAIR KITS'}
              </span>
              <span>×{hud.repairKitsRemaining}</span>
            </button>
          </div>
        </div>

        {/* Left Camera & Target Focus Icon Strip */}
        <div className="flex flex-col gap-1.5">
          <button
            onClick={() => setCameraMode('ship')}
            title="Follow My Ship (C)"
            className={`h-9 px-2 flex items-center gap-1.5 border transition-colors ${
              cameraMode === 'ship'
                ? 'bg-[#A3B86C] border-[#D4E09B] text-slate-950 font-bold'
                : 'bg-[#0B1119]/85 border-slate-500/60 text-slate-300 hover:text-white'
            }`}
          >
            <Focus className="w-4 h-4 shrink-0" />
            <span className="text-[10px] font-mono">Follow Ship</span>
          </button>

          <div className="flex flex-col gap-1.5 w-9">
            <button
              onClick={() => setCameraMode((m) => (m === 'free' ? 'ship' : 'free'))}
              title={cameraMode === 'free' ? 'Return Camera to Ship' : 'Free Camera Pan (Q/E)'}
              className={`w-9 h-9 flex items-center justify-center border transition-colors ${
                cameraMode === 'free'
                  ? 'bg-[#1D2B3A] border-slate-300 text-white'
                  : 'bg-[#0B1119]/85 border-slate-500/60 text-slate-300 hover:text-white'
              }`}
            >
              <Eye className="w-4 h-4" />
            </button>

            <button
              onClick={() => {
                setTargetEnemyIdx((idx) => idx + 1);
                setCameraMode('target');
              }}
              title="Focus & Cycle Enemy Target"
              className={`w-9 h-9 flex items-center justify-center border transition-colors ${
                cameraMode === 'target'
                  ? 'bg-[#1D2B3A] border-amber-300 text-amber-300'
                  : 'bg-[#0B1119]/85 border-slate-500/60 text-slate-200 hover:bg-[#1D2B3A]'
              }`}
            >
              <Crosshair className="w-4 h-4" />
            </button>

            {hud.hasCarrierAir && hud.airborneCount > 0 && (
              <button
                onClick={() => setCameraMode('aircraft')}
                title="Follow Airborne Strike Aircraft"
                className={`w-9 h-9 flex items-center justify-center border transition-colors ${
                  cameraMode === 'aircraft'
                    ? 'bg-[#1D2B3A] border-amber-300 text-amber-300'
                    : 'bg-[#0B1119]/85 border-slate-500/60 text-amber-300 hover:bg-[#1D2B3A]'
                }`}
              >
                <Plane className="w-4 h-4" />
              </button>
            )}
          </div>

          {hud.canSubmerge && (
            <div className="mt-1 bg-[#0B1119]/85 border border-slate-500/60 p-1.5 flex flex-col items-center gap-1 w-12">
              <Waves className="w-3.5 h-3.5 text-sky-400" />
              <span className="text-[9px] font-mono text-sky-300 tabular-nums">{hud.depthM}m</span>
              <input
                type="range"
                min={0}
                max={hud.maxDiveM}
                step={5}
                value={hud.targetDepthM}
                onChange={(e) => setDepthDirect(Number(e.target.value))}
                className="w-10 accent-sky-400 cursor-pointer"
                title="Dive Depth (W/S)"
              />
            </div>
          )}
        </div>
      </div>

      {/* TOP-CENTER: 100 m SCALE BAR + TIME/AUDIO CONTROLS */}
      <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5 pointer-events-auto">
        <div
          style={{ width: `${scaleBarPx}px` }}
          className="h-3 border-t border-x border-slate-200/80 flex items-center justify-center relative"
        >
          <span className="bg-[#0B1119]/80 px-1.5 text-[10px] font-mono text-slate-200 tabular-nums -mt-0.5">
            100 m
          </span>
        </div>

        <div className="flex items-center gap-1 bg-[#0B1119]/85 border border-slate-600/60 px-1.5 py-0.5">
          <button
            onClick={() => setCameraMode((m) => (m === 'ship' ? 'free' : 'ship'))}
            className={`px-2 py-0.5 text-[11px] font-mono transition-colors ${
              cameraMode === 'ship'
                ? 'bg-[#A3B86C] text-slate-950 font-bold'
                : 'text-slate-300 hover:text-white'
            }`}
            title="Toggle Camera Follow Ship (C) or Q/E Free Pan"
          >
            {cameraMode === 'ship' ? 'Follow Ship: On' : 'Follow Ship: Off'}
          </button>
          <span className="w-px h-3.5 bg-slate-700" />
          <button
            onClick={() => setPaused((p) => !p)}
            className="p-1 text-slate-200 hover:text-amber-300"
            title="Pause / Resume (P)"
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={() => setTimeScale((ts) => (ts === 1 ? 2 : 1))}
            className="px-1.5 py-0.5 text-[11px] font-mono text-slate-200 hover:text-amber-300"
            title="Simulation Speed"
          >
            {timeScale}×
          </button>
          <button
            onClick={() => {
              navalAudio.muted = !muted;
              setMuted(navalAudio.muted);
            }}
            className="p-1 text-slate-200 hover:text-amber-300"
            title="Mute / Unmute"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
        </div>

        {hud.alertBanner && (
          <div
            className={`px-3 py-1 border text-[11px] font-mono font-bold tracking-wide flex items-center gap-1.5 shadow-lg backdrop-blur-xs ${
              hud.alertBanner.kind === 'critical'
                ? 'bg-red-950/90 border-red-400 text-red-200'
                : hud.alertBanner.kind === 'repair'
                  ? 'bg-sky-950/90 border-sky-400 text-sky-200'
                  : 'bg-amber-950/90 border-amber-400 text-amber-200'
            }`}
          >
            {hud.alertBanner.kind === 'repair' ? (
              <Wrench className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{hud.alertBanner.text}</span>
          </div>
        )}
      </div>

      {/* TOP-RIGHT HUD: ENEMY STATUS + MENU BUTTON */}
      <div className="absolute top-3 right-3 z-20 flex items-start gap-2 pointer-events-auto">
        <div className="w-[215px] bg-[#0B1119]/85 border border-slate-500/60 backdrop-blur-xs p-2">
          <div className="flex items-center justify-between gap-2 text-[11px] font-bold tracking-wide text-slate-100 font-mono tabular-nums">
            <span className="truncate">{hud.enemiesRemaining > 1 ? `ENEMY (${hud.enemiesRemaining})` : hud.targetLabel}</span>
            <span>
              {hud.targetHp}/{hud.targetMaxHp}
            </span>
          </div>
          <div className="mt-1 h-1.5 w-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all ${
                hud.targetHp / Math.max(1, hud.targetMaxHp) < 0.35 ? 'bg-red-500' : 'bg-[#A3B86C]'
              }`}
              style={{
                width: `${Math.max(0, (hud.targetHp / Math.max(1, hud.targetMaxHp)) * 100)}%`,
              }}
            />
          </div>
          <div className="mt-1 text-[10px] text-slate-300 font-mono tabular-nums">
            Wounded {hud.targetWounded} · Flooding {hud.targetFloodingPct}%
          </div>
        </div>

        <button
          onClick={() => setMenuOpen((m) => !m)}
          className="h-[54px] px-3.5 bg-[#0B1119]/90 hover:bg-[#172332] border border-slate-500/70 text-[11px] font-mono font-bold tracking-wider text-slate-100 transition-colors"
        >
          MENU
        </button>
      </div>

      {/* BOTTOM-LEFT HUD: ENGINE ORDER TELEGRAPH */}
      <div className="absolute bottom-3 left-3 z-20 bg-[#0B1119]/88 border border-slate-500/70 px-3 py-2 backdrop-blur-xs pointer-events-auto">
        <div className="flex items-center justify-between gap-4 mb-1.5">
          <span className="text-[11px] font-mono font-bold tracking-wider text-slate-100">
            {activeTelegraphStop.label}
          </span>
          <span className="text-[10px] font-mono text-slate-400 tabular-nums">
            {hud.speedKnots} kts
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {TELEGRAPH_STOPS.map((stop) => {
            const isActive = activeTelegraphStop.id === stop.id;
            const barColor =
              stop.tone === 'red'
                ? 'bg-red-400/75'
                : stop.tone === 'amber'
                  ? 'bg-amber-300/75'
                  : 'bg-[#A3B86C]/85';

            return (
              <button
                key={stop.id}
                onClick={() => setThrottleDirect(stop.val)}
                title={`${stop.label} (A/D keys)`}
                className={`w-7 h-9 flex items-center justify-center border transition-colors ${
                  isActive
                    ? 'bg-[#A3B86C] border-[#D4E09B]'
                    : 'bg-[#101824] border-slate-700 hover:border-slate-400'
                }`}
              >
                <span className={`w-0.5 h-5 ${isActive ? 'bg-slate-900' : barColor}`} />
              </button>
            );
          })}
        </div>
      </div>

      {/* BOTTOM-CENTER: CARRIER LAUNCH & WEAPON GROUP CHIPS */}
      {(hud.hasCarrierAir || hud.hasMissiles || hud.hasTorpedoes || hud.hasDepth) && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex flex-wrap items-center justify-center gap-1.5 pointer-events-auto">
          {hud.hasCarrierAir && (
            <button
              onClick={() => {
                if (simRef.current) {
                  simRef.current.launchAirQueued += 1;
                }
              }}
              disabled={hud.airborneCount >= hud.airCapacity || hud.airCooldownSec > 0}
              title="Scramble strike plane from carrier catapult (L)"
              className="flex items-center gap-1.5 px-3 py-2 bg-[#A3B86C] hover:bg-[#B2C67C] disabled:bg-[#1B2533] disabled:text-slate-400 border border-[#D4E09B] disabled:border-slate-600 text-slate-950 text-xs font-mono font-bold transition-colors shadow-lg cursor-pointer"
            >
              <Plane className="w-3.5 h-3.5" />
              <span>
                {hud.airborneCount >= hud.airCapacity
                  ? `Air Wing Max (${hud.airborneCount}/${hud.airCapacity})`
                  : hud.airCooldownSec > 0
                    ? `Catapult ${hud.airCooldownSec.toFixed(1)}s`
                    : `Launch Plane (${hud.airCapacity - hud.airborneCount} Ready)`}
              </span>
            </button>
          )}

          <div className="flex items-center gap-1 bg-[#0B1119]/88 border border-slate-600/70 p-1">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'guns', label: 'Guns' },
                ...(hud.hasMissiles ? [{ id: 'missiles', label: 'Missiles' }] : []),
                ...(hud.hasTorpedoes ? [{ id: 'torpedoes', label: 'Torps' }] : []),
                ...(hud.hasDepth ? [{ id: 'depth', label: 'ASW' }] : []),
                ...(hud.hasCarrierAir ? [{ id: 'aircraft', label: 'Air' }] : []),
              ] as { id: WeaponGroup; label: string }[]
            ).map((grp) => (
              <button
                key={grp.id}
                onClick={() => setActiveWeaponGroup(grp.id)}
                className={`px-2.5 py-1 text-[11px] font-mono transition-colors ${
                  activeWeaponGroup === grp.id
                    ? 'bg-[#A3B86C] text-slate-950 font-bold'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                {grp.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* BOTTOM-RIGHT HUD: FIRE BUTTON + AIM TOGGLE + VERTICAL ELEVATION SLIDER */}
      <div className="absolute bottom-3 right-3 z-20 flex items-end gap-2.5 pointer-events-auto">
        <button
          onPointerDown={() => {
            if (simRef.current) simRef.current.fireButtonDown = true;
            if (vibrateEnabled) {
              try {
                navigator.vibrate?.(18);
              } catch {
                // Ignore unsupported vibration API
              }
            }
          }}
          onPointerUp={() => {
            if (simRef.current) simRef.current.fireButtonDown = false;
          }}
          onPointerLeave={() => {
            if (simRef.current) simRef.current.fireButtonDown = false;
          }}
          className="w-[74px] h-[54px] bg-[#6D3B2C] hover:bg-[#824735] active:bg-[#99543F] border border-[#A8624D] text-slate-100 font-semibold text-sm tracking-wide shadow-lg transition-colors"
        >
          Fire
        </button>

        <div className="flex flex-col items-center gap-1.5">
          {/* AIM Auto / Off Toggle */}
          <button
            onClick={() => setAimAuto((a) => !a)}
            className={`w-11 py-1.5 border text-center leading-tight font-mono transition-colors ${
              aimAuto
                ? 'bg-[#A3B86C] border-[#D4E09B] text-slate-950 font-bold'
                : 'bg-[#0B1119]/90 border-slate-500/70 text-slate-200 hover:bg-[#172332]'
            }`}
          >
            <div className="text-[10px]">AIM</div>
            <div className="text-[10px]">{aimAuto ? 'Auto' : 'Off'}</div>
          </button>

          {/* Vertical Elevation Slider */}
          <div className="w-11 h-[156px] bg-[#0B1119]/90 border border-slate-500/70 flex flex-col items-center justify-between py-1">
            <button
              onClick={() => {
                setAimAuto(false);
                setManualElevDeg((e) => Math.min(75, e + 1));
              }}
              className="text-slate-300 hover:text-white p-0.5"
              title="Increase Elevation +1°"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>

            <div
              ref={elevTrackRef}
              onPointerDown={(e) => {
                setAimAuto(false);
                e.currentTarget.setPointerCapture(e.pointerId);
                updateElevationFromPointer(e.clientY);
              }}
              onPointerMove={(e) => {
                if (e.buttons === 1) {
                  updateElevationFromPointer(e.clientY);
                }
              }}
              className="relative flex-1 w-full flex justify-center cursor-ns-resize my-1"
            >
              {/* Center track line */}
              <div className="w-0.5 h-full bg-slate-600/80" />
              {/* Draggable boxed thumb */}
              <div
                style={{
                  bottom: `calc(${(displayedElevation / 75) * 100}% - 10px)`,
                }}
                className="absolute w-7 h-5 bg-[#1B2533] border border-slate-300 flex items-center justify-center pointer-events-none"
              >
                <div className="w-3.5 h-0.5 bg-slate-200" />
              </div>
            </div>

            <button
              onClick={() => {
                setAimAuto(false);
                setManualElevDeg((e) => Math.max(0, e - 1));
              }}
              className="text-slate-300 hover:text-white p-0.5"
              title="Decrease Elevation -1°"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* MENU MODAL */}
      {menuOpen && battleOutcome === 'active' && (
        <div className="absolute inset-0 z-30 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-6">
          <div className="max-w-xs w-full bg-[#0E1726] border border-slate-600 p-5 space-y-3 shadow-2xl">
            <h3 className="font-display text-2xl font-bold text-slate-100">{scenario.name}</h3>
            <p className="text-xs text-slate-400 font-mono tabular-nums">
              Waves {scenario.weather.waveHeightM.toFixed(1)}m · Wind {scenario.weather.windSpeedKnots} kts · Fog{' '}
              {Math.round(scenario.weather.fogDensity * 100)}%
            </p>
            <div className="space-y-1.5 pt-1">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Camera Mode
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'ship', label: 'Follow Ship' },
                    { id: 'target', label: 'Enemy' },
                    { id: 'free', label: 'Free (Q/E)' },
                  ] as { id: CameraMode; label: string }[]
                ).map((cam) => (
                  <button
                    key={cam.id}
                    onClick={() => setCameraMode(cam.id)}
                    className={`py-1.5 text-[11px] font-mono border transition-colors ${
                      cameraMode === cam.id
                        ? 'bg-[#A3B86C] border-[#D4E09B] text-slate-950 font-bold'
                        : 'bg-[#162232] border-slate-600 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    {cam.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center justify-between text-xs text-slate-300 bg-[#162232] border border-slate-700 px-3 py-2 cursor-pointer">
              <span className="font-mono">Fire Vibration &amp; Shake</span>
              <input
                type="checkbox"
                checked={vibrateEnabled}
                onChange={(e) => setVibrateEnabled(e.target.checked)}
                className="accent-[#A3B86C]"
              />
            </label>
            <div className="pt-2 space-y-2">
              <button
                onClick={() => setMenuOpen(false)}
                className="w-full py-2 bg-[#A3B86C] hover:bg-[#B2C67C] text-slate-950 text-xs font-bold uppercase tracking-wider"
              >
                Resume Battle
              </button>
              <button
                onClick={initSimulation}
                className="w-full py-2 bg-[#162232] hover:bg-slate-800 border border-slate-600 text-slate-200 text-xs font-semibold"
              >
                Restart Engagement
              </button>
              <button
                onClick={onExitToScenario}
                className="w-full py-2 bg-[#162232] hover:bg-slate-800 border border-slate-600 text-slate-200 text-xs font-semibold"
              >
                Scenario Maker
              </button>
              <button
                onClick={onExitToShipyard}
                className="w-full py-2 bg-[#162232] hover:bg-slate-800 border border-slate-600 text-slate-200 text-xs font-semibold"
              >
                Back to Shipyard
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VICTORY / DEFEAT MODAL */}
      {battleOutcome !== 'active' && (
        <div className="absolute inset-0 z-30 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="max-w-md w-full border border-slate-600 bg-[#0E1726] p-6 space-y-5 shadow-2xl">
            <div>
              <h2
                className={`font-display text-3xl font-bold ${
                  battleOutcome === 'victory' ? 'text-[#A3B86C]' : 'text-red-400'
                }`}
              >
                {battleOutcome === 'victory' ? 'Enemy Fleet Neutralized' : 'Flagship Lost'}
              </h2>
              <p className="text-sm text-slate-300 mt-1">
                {battleOutcome === 'victory'
                  ? 'All hostile vessels in the engagement zone have been sunk.'
                  : 'Your vessel sustained critical hull flooding and sank.'}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3 text-xs font-mono tabular-nums bg-[#09111B] border border-slate-800 p-3">
              <div>
                <div className="text-slate-400">Shots Fired</div>
                <div className="text-slate-100 text-base font-semibold">{hud.shotsFired}</div>
              </div>
              <div>
                <div className="text-slate-400">Direct Hits</div>
                <div className="text-sky-400 text-base font-semibold">{hud.hitsLanded}</div>
              </div>
              <div>
                <div className="text-slate-400">Damage</div>
                <div className="text-amber-400 text-base font-semibold">{hud.damageDealt}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={initSimulation}
                className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 bg-[#A3B86C] hover:bg-[#B2C67C] text-slate-950 text-xs font-bold transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                Play Again
              </button>
              <button
                onClick={onExitToScenario}
                className="px-4 py-2.5 border border-slate-600 bg-[#121D2E] hover:bg-slate-800 text-xs font-medium text-slate-200"
              >
                Edit Scenario
              </button>
              <button
                onClick={onExitToShipyard}
                className="px-4 py-2.5 border border-slate-600 bg-[#121D2E] hover:bg-slate-800 text-xs font-medium text-slate-200"
              >
                Shipyard
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
