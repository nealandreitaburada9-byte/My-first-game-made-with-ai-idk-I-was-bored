import { ARMOR_MATERIAL_MULTIPLIERS, PARTS_BY_ID } from '../data/partsCatalog';
import { VesselBlueprint, VesselPhysicsStats, WeatherConfig } from '../types/naval';
import { computeMoldedHullContributions, getHullGridBounds } from './hullGeometry';

export const CELL_METERS = 6; // 1 grid cell = 6 meters

/**
 * Multi-octave ocean wave surface height (meters, positive = higher crest, negative = trough).
 * Returns world Y offset where 0 is calm mean sea level (screen Y increases downward, so crest subtracts from screen Y).
 */
export function sampleWaveHeightM(worldXM: number, timeSec: number, weather: WeatherConfig): number {
  const amp = Math.max(0.15, weather.waveHeightM * 0.5);
  const dir = weather.windDirection;
  const speed = 1.1 + weather.windSpeedKnots * 0.03;

  const w1 = Math.sin(worldXM * 0.022 - dir * timeSec * speed) * amp * 0.65;
  const w2 = Math.sin(worldXM * 0.053 - dir * timeSec * (speed * 1.45) + 1.3) * amp * 0.25;
  const w3 = Math.cos(worldXM * 0.115 + dir * timeSec * (speed * 1.9)) * amp * 0.1;
  return w1 + w2 + w3;
}

export function sampleWaveSlopeRad(worldXM: number, timeSec: number, weather: WeatherConfig): number {
  const dx = 4;
  const h1 = sampleWaveHeightM(worldXM - dx, timeSec, weather);
  const h2 = sampleWaveHeightM(worldXM + dx, timeSec, weather);
  return Math.atan2(h2 - h1, dx * 2);
}

/**
 * Computes realistic hydrostatic, propulsion, armor, and combat ratings for any custom blueprint.
 */
export function computeVesselStats(blueprint: VesselBlueprint): VesselPhysicsStats {
  const hullMetrics = computeMoldedHullContributions(blueprint);
  const hullBounds = getHullGridBounds(blueprint);
  const hullCenterX = (hullBounds.startCol + hullBounds.endCol) * 0.5;
  const hullCenterY = (hullBounds.deckRow + hullBounds.keelRow) * 0.5;

  let totalMassTons = hullMetrics.hullMassTons;
  let totalBuoyancyTons = hullMetrics.hullBuoyancyTons;
  let weightedMassX = hullCenterX * hullMetrics.hullMassTons;
  let weightedMassY = hullCenterY * hullMetrics.hullMassTons;
  let weightedBuoyX = hullCenterX * hullMetrics.hullBuoyancyTons;
  let weightedBuoyY = hullCenterY * hullMetrics.hullBuoyancyTons;

  let powerGeneratedMw = 0;
  let powerConsumedMw = 0;
  let totalThrustKn = 0;
  let totalHp = hullMetrics.hullHp;
  let armorWeightedSum = 55;
  let armorCount = 1;

  let radarRangeKm = 4; // base optical lookout
  let sonarRangeKm = 2; // base passive listening
  let ballastCapacityTons = 0;
  let aircraftCapacity = 0;
  let weaponCount = 0;
  let firepowerRating = 0;
  let repairKits = 1; // 1 emergency standard kit + locker bonuses
  let reloadBonusPct = 0;

  let minGx = hullBounds.startCol;
  let maxGx = hullBounds.endCol;
  let minGy = hullBounds.deckRow;
  let maxGy = hullBounds.keelRow;

  for (const placed of blueprint.parts) {
    const def = PARTS_BY_ID[placed.partId];
    if (!def) continue;

    const mat = ARMOR_MATERIAL_MULTIPLIERS[placed.custom.armorMaterial];
    const extraArmorMass = placed.custom.armorBoostMm * 0.28 * def.width;
    const partMass = def.massTons * mat.massMult + extraArmorMass;
    const partHp = Math.round(def.hp * mat.hpMult + placed.custom.armorBoostMm * 1.6);
    const partArmor = Math.round(def.armorBase * mat.armorMult + placed.custom.armorBoostMm);

    const cx = placed.gx + def.width * 0.5;
    const cy = placed.gy + def.height * 0.5;

    totalMassTons += partMass;
    totalBuoyancyTons += def.buoyancyTons;
    weightedMassX += cx * partMass;
    weightedMassY += cy * partMass;
    weightedBuoyX += cx * def.buoyancyTons;
    weightedBuoyY += cy * def.buoyancyTons;

    if (def.powerDelta >= 0) {
      const overclock = def.thrustKn > 0 ? placed.custom.overclockPercent / 100 : 1;
      powerGeneratedMw += def.powerDelta * overclock;
    } else {
      powerConsumedMw += Math.abs(def.powerDelta);
    }

    if (def.thrustKn > 0) {
      const overclock = placed.custom.overclockPercent / 100;
      totalThrustKn += def.thrustKn * overclock;
    }

    totalHp += partHp;
    armorWeightedSum += partArmor;
    armorCount += 1;

    if (def.radarRangeKm) {
      radarRangeKm = Math.max(radarRangeKm, def.radarRangeKm + 3);
    }
    if (def.sonarRangeKm) {
      sonarRangeKm = Math.max(sonarRangeKm, def.sonarRangeKm + 2);
    }
    if (def.ballastCapacityTons) {
      ballastCapacityTons += def.ballastCapacityTons;
    }
    if (def.aircraftCapacity) {
      aircraftCapacity += def.aircraftCapacity;
    }
    if (def.repairKitsBonus) {
      repairKits += def.repairKitsBonus;
    }
    if (def.reloadBonusPct) {
      reloadBonusPct = Math.min(35, reloadBonusPct + def.reloadBonusPct);
    }

    if (def.weapon) {
      weaponCount += 1;
      const dps = (def.weapon.damage * def.weapon.burstCount) / Math.max(0.5, def.weapon.reloadSec);
      firepowerRating += dps * 1.4;
    }

    minGx = Math.min(minGx, placed.gx);
    maxGx = Math.max(maxGx, placed.gx + def.width);
    minGy = Math.min(minGy, placed.gy);
    maxGy = Math.max(maxGy, placed.gy + def.height);
  }

  firepowerRating *= 1 + reloadBonusPct / 100;

  const safeMass = Math.max(1, totalMassTons);
  const safeBuoy = Math.max(1, totalBuoyancyTons);

  const centerOfMass = { x: weightedMassX / safeMass, y: weightedMassY / safeMass };
  const centerOfBuoyancy = { x: weightedBuoyX / safeBuoy, y: weightedBuoyY / safeBuoy };

  const buoyancyRatio = totalBuoyancyTons / safeMass;
  const reserveBuoyancyPercent = Math.max(0, Math.round((buoyancyRatio - 1) * 100));

  // Waterline sits along the molded hull's boot-top adjusted by mass/buoyancy ratio
  const hullSpanCells = Math.max(3, maxGx - minGx);
  const immersionFraction = Math.min(0.95, Math.max(0.32, safeMass / safeBuoy));
  const draftCells = Math.max(0.55, immersionFraction * hullBounds.profile.deckHeightCells * 0.92);
  const waterlineRow = hullBounds.keelRow - draftCells;

  // Longitudinal trim angle (degrees)
  const longitudinalLever = (centerOfBuoyancy.x - centerOfMass.x) / Math.max(1, hullSpanCells);
  const trimDeg = Math.max(-18, Math.min(18, longitudinalLever * 42));

  // Power efficiency scales propulsion if underpowered
  const powerEfficiency =
    powerConsumedMw <= powerGeneratedMw || powerConsumedMw === 0
      ? 1
      : Math.max(0.25, powerGeneratedMw / powerConsumedMw);

  // Hydrodynamic speed formula factoring molded bow sharpness/rake
  const effectiveThrust = totalThrustKn * powerEfficiency;
  const dragArea =
    Math.pow(safeMass, 0.52) * hullMetrics.dragMultiplier * (1 + Math.abs(trimDeg) * 0.025);
  const rawSpeed = effectiveThrust > 0 ? (effectiveThrust / Math.max(8, dragArea)) * 3.2 : 0;
  const maxSpeedKnots = Math.min(54, Math.round(rawSpeed * 10) / 10);

  const canSubmerge =
    blueprint.vesselClass === 'submarine' || ballastCapacityTons >= safeMass * 0.14;
  const maxDiveDepthM = canSubmerge
    ? Math.min(240, Math.round(70 + (armorCount > 0 ? armorWeightedSum / armorCount : 30) * 1.4))
    : 0;

  const warnings: string[] = [];
  if (buoyancyRatio < 1.02) {
    warnings.push('Insufficient buoyancy: mold a larger hull or reduce heavy armor/weapons.');
  } else if (buoyancyRatio < 1.15 && blueprint.vesselClass !== 'submarine') {
    warnings.push('Low freeboard margin: heavy wave swells may wash over the deck.');
  }
  if (totalThrustKn <= 0) {
    warnings.push('No propulsion installed: add an engine or propeller.');
  }
  if (powerConsumedMw > powerGeneratedMw) {
    warnings.push(
      `Power deficit (${powerConsumedMw.toFixed(0)} MW demand vs ${powerGeneratedMw.toFixed(0)} MW output): speed & reload penalized.`,
    );
  }
  if (Math.abs(trimDeg) > 8) {
    warnings.push(
      trimDeg > 0
        ? 'Severe stern-heavy trim: shift weight forward toward the bow.'
        : 'Severe bow-heavy trim: shift weight aft toward the stern.',
    );
  }
  if (weaponCount === 0) {
    warnings.push('No weapon systems mounted: place guns, missiles, or torpedoes on the deck.');
  }
  if (blueprint.vesselClass === 'submarine' && ballastCapacityTons < 150) {
    warnings.push('Submarine needs Trim & Ballast Tanks to dive safely.');
  }

  return {
    totalMassTons: Math.round(totalMassTons),
    totalBuoyancyTons: Math.round(totalBuoyancyTons),
    buoyancyRatio: Math.round(buoyancyRatio * 100) / 100,
    reserveBuoyancyPercent,
    draftCells: Math.round(draftCells * 100) / 100,
    waterlineRow,
    centerOfMass,
    centerOfBuoyancy,
    trimDeg: Math.round(trimDeg * 10) / 10,
    maxSpeedKnots,
    powerGeneratedMw: Math.round(powerGeneratedMw * 10) / 10,
    powerConsumedMw: Math.round(powerConsumedMw * 10) / 10,
    powerEfficiency,
    totalHp,
    avgArmorMm: armorCount > 0 ? Math.round(armorWeightedSum / armorCount) : 0,
    radarRangeKm,
    sonarRangeKm,
    ballastCapacityTons,
    canSubmerge,
    maxDiveDepthM,
    aircraftCapacity,
    weaponCount,
    firepowerRating: Math.round(firepowerRating),
    repairKits,
    warnings,
  };
}
