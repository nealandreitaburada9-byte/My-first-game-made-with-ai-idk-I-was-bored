export type VesselClass = 'patrol' | 'warship' | 'submarine' | 'carrier';

export type PartCategory =
  | 'hull'
  | 'propulsion'
  | 'weapons'
  | 'aviation'
  | 'subsurface'
  | 'systems';

export type WeaponKind =
  | 'autocannon'
  | 'deck_gun'
  | 'heavy_turret'
  | 'ciws'
  | 'missile_vls'
  | 'torpedo_tube'
  | 'depth_charge'
  | 'hangar_bay';

export type AmmoType = 'standard_ap' | 'high_explosive' | 'incendiary' | 'homing';

export type ArmorMaterial = 'light_alloy' | 'rolled_steel' | 'composite_belt' | 'titanium';

export interface PartDefinition {
  id: string;
  name: string;
  category: PartCategory;
  width: number; // grid cells (1 cell = 6m)
  height: number; // grid cells
  massTons: number;
  buoyancyTons: number; // displacement capacity when submerged
  hp: number;
  armorBase: number; // mm equivalent
  powerDelta: number; // + generates MW, - consumes MW
  thrustKn: number; // propulsion thrust
  fuelCapacity: number;
  ballastCapacityTons?: number; // allows submarine diving
  radarRangeKm?: number;
  sonarRangeKm?: number;
  reloadBonusPct?: number; // percentage reload speed bonus while online
  repairKitsBonus?: number; // extra repair kits carried into combat
  weapon?: {
    kind: WeaponKind;
    damage: number;
    caliberMm: number;
    muzzleVelocity: number; // m/s scaled for sim
    reloadSec: number;
    rangeM: number;
    burstCount: number;
    splashRadius: number;
    minElevDeg: number;
    maxElevDeg: number;
    canTargetAir: boolean;
    canTargetSub: boolean;
    requiresSurface: boolean;
  };
  aircraftCapacity?: number;
  shape:
    | 'hull_block'
    | 'bow_prow'
    | 'stern_transom'
    | 'slant_fwd'
    | 'slant_aft'
    | 'slant_short'
    | 'sub_bow'
    | 'sub_stern'
    | 'bridge'
    | 'conning_tower'
    | 'funnel'
    | 'engine_diesel'
    | 'engine_turbine'
    | 'reactor'
    | 'propeller'
    | 'ballast_tank'
    | 'flight_deck'
    | 'catapult'
    | 'hangar'
    | 'radar_mast'
    | 'sonar_dome'
    | 'turret_light'
    | 'turret_heavy'
    | 'ciws'
    | 'vls_cells'
    | 'torpedo_tube'
    | 'depth_rack'
    | 'ammo_rack'
    | 'repair_locker';
  allowedClasses?: VesselClass[];
  description: string;
}

export interface PartCustomization {
  armorMaterial: ArmorMaterial;
  armorBoostMm: number; // 0 to 120
  paintColor: string;
  ammoType: AmmoType;
  elevationBiasDeg: number; // -15 to +20
  autoFire: boolean;
  overclockPercent: number; // 80 to 125 (for engines)
}

export interface PlacedPart {
  uid: string;
  partId: string;
  gx: number; // grid X (0 = stern, increases toward bow)
  gy: number; // grid Y (0 = top of grid, increases downward toward keel)
  flipped?: boolean;
  custom: PartCustomization;
}

export interface HullProfile {
  lengthCells: number; // e.g., 9 to 22
  deckHeightCells: number; // height above keel (1.2 to 3.2)
  bowRake: number; // 0 (vertical) to 1.6 (raked prow)
  bowFullness: number; // 0.2 (razor sharp) to 1.0 (blunt/carrier)
  sternTaper: number; // 0 (flat transom) to 1.2 (tapered cruiser/sub stern)
  keelCurve: number; // 0 (flat bottom) to 0.8 (teardrop/sub hull)
  upperColor: string;
  lowerColor: string;
}

export interface VesselBlueprint {
  id: string;
  name: string;
  vesselClass: VesselClass;
  gridCols: number;
  gridRows: number;
  hullColor: string;
  accentColor: string;
  hullProfile?: HullProfile;
  parts: PlacedPart[];
  isStarter?: boolean;
  updatedAt: number;
}

export interface VesselPhysicsStats {
  totalMassTons: number;
  totalBuoyancyTons: number;
  buoyancyRatio: number; // > 1 floats, < 1 sinks
  reserveBuoyancyPercent: number;
  draftCells: number; // how deep waterline sits relative to keel
  waterlineRow: number; // grid Y coordinate of calm waterline
  centerOfMass: { x: number; y: number };
  centerOfBuoyancy: { x: number; y: number };
  trimDeg: number; // static bow/stern tilt (- bow down, + bow up)
  maxSpeedKnots: number;
  powerGeneratedMw: number;
  powerConsumedMw: number;
  powerEfficiency: number;
  totalHp: number;
  avgArmorMm: number;
  radarRangeKm: number;
  sonarRangeKm: number;
  ballastCapacityTons: number;
  canSubmerge: boolean;
  maxDiveDepthM: number;
  aircraftCapacity: number;
  weaponCount: number;
  firepowerRating: number;
  repairKits: number;
  warnings: string[];
}

export type WeatherPreset = 'calm' | 'moderate' | 'gale' | 'typhoon' | 'foggy_squall';
export type TimeOfDay = 'day' | 'dusk' | 'night';

export interface WeatherConfig {
  preset: WeatherPreset;
  seaState: number; // 0 to 6 (wave height & steepness)
  waveHeightM: number; // 0.3 to 9.0
  windSpeedKnots: number; // 0 to 65
  windDirection: -1 | 1; // -1 blowing left (headwind for player), +1 blowing right
  fogDensity: number; // 0 to 0.9
  rainIntensity: number; // 0 to 1
  lightning: boolean;
  timeOfDay: TimeOfDay;
}

export type EnemyBehavior =
  | 'aggressive_charge'
  | 'broadside_skirmish'
  | 'standoff_artillery'
  | 'stealth_ambush'
  | 'carrier_support';

export interface EnemyPlacement {
  uid: string;
  blueprintId: string;
  label: string;
  distanceM: number; // 900 to 6500 from player spawn
  depthM: number; // 0 = surface, >0 = submerged (for submarines)
  behavior: EnemyBehavior;
  skillLevel: 'rookie' | 'veteran' | 'ace';
}

export interface CombatScenario {
  id: string;
  name: string;
  description: string;
  playerBlueprintId: string;
  escortBlueprintId: string | null;
  playerSpawnDepthM: number;
  enemies: EnemyPlacement[];
  weather: WeatherConfig;
  isStarter?: boolean;
  updatedAt: number;
}
