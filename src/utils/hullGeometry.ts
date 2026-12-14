import { HullProfile, VesselBlueprint, VesselClass } from '../types/naval';

export function getDefaultHullProfile(vesselClass: VesselClass, hullColor = '#64748B'): HullProfile {
  switch (vesselClass) {
    case 'patrol':
      return {
        lengthCells: 9.5,
        deckHeightCells: 1.4,
        bowRake: 1.0,
        bowFullness: 0.45,
        sternTaper: 0.2,
        keelCurve: 0.25,
        upperColor: hullColor === '#334155' ? '#6B7684' : hullColor,
        lowerColor: '#7A2723',
      };
    case 'submarine':
      return {
        lengthCells: 12.5,
        deckHeightCells: 1.65,
        bowRake: 0.35,
        bowFullness: 0.95,
        sternTaper: 1.1,
        keelCurve: 0.72,
        upperColor: '#2D3748',
        lowerColor: '#1E2530',
      };
    case 'carrier':
      return {
        lengthCells: 17.5,
        deckHeightCells: 2.9,
        bowRake: 0.55,
        bowFullness: 0.75,
        sternTaper: 0.3,
        keelCurve: 0.15,
        upperColor: '#5B6573',
        lowerColor: '#7A2723',
      };
    case 'warship':
    default:
      return {
        lengthCells: 15.0,
        deckHeightCells: 1.95,
        bowRake: 1.15,
        bowFullness: 0.45,
        sternTaper: 0.45,
        keelCurve: 0.22,
        upperColor: '#737E8C',
        lowerColor: '#7F2924',
      };
  }
}

export function getHullProfile(blueprint: VesselBlueprint): HullProfile {
  if (blueprint.hullProfile) return blueprint.hullProfile;
  return getDefaultHullProfile(blueprint.vesselClass, blueprint.hullColor);
}

/**
 * Returns grid-space bounds of the molded hull inside the blueprint grid.
 * Keel sits near row (gridRows - 1.2) so there is underwater room and superstructure headroom above.
 */
export function getHullGridBounds(blueprint: VesselBlueprint) {
  const profile = getHullProfile(blueprint);
  const keelRow = blueprint.gridRows - 1.1;
  const deckRow = Math.max(1.5, keelRow - profile.deckHeightCells);
  const startCol = Math.max(0.5, (blueprint.gridCols - profile.lengthCells) * 0.5);
  const endCol = Math.min(blueprint.gridCols - 0.5, startCol + profile.lengthCells);
  const bootRow = keelRow - profile.deckHeightCells * 0.42;

  return {
    profile,
    startCol,
    endCol,
    deckRow,
    keelRow,
    bootRow,
  };
}

/**
 * Computes physical mass, buoyancy, HP, and drag modifier from the molded hull shell itself.
 */
export function computeMoldedHullContributions(blueprint: VesselBlueprint) {
  const profile = getHullProfile(blueprint);
  const area = profile.lengthCells * profile.deckHeightCells;
  const fullnessFactor = 0.72 + profile.bowFullness * 0.28 - profile.keelCurve * 0.12;

  const hullMassTons = Math.round(area * 34 * fullnessFactor);
  const hullBuoyancyTons = Math.round(area * 78 * fullnessFactor);
  const hullHp = Math.round(area * 72);
  const dragMultiplier = 0.85 + profile.bowFullness * 0.28 - profile.bowRake * 0.06;

  return {
    hullMassTons,
    hullBuoyancyTons,
    hullHp,
    dragMultiplier,
  };
}

/**
 * Draws the smooth molded hull (steel-gray upper hull with deck lip & portholes + red anti-fouling lower hull).
 */
export function drawMoldedHull(
  ctx: CanvasRenderingContext2D,
  blueprint: VesselBlueprint,
  originX: number,
  originY: number,
  cellPx: number,
  hpRatio = 1,
): void {
  const { profile, startCol, endCol, deckRow, keelRow, bootRow } = getHullGridBounds(blueprint);
  const isSub = blueprint.vesselClass === 'submarine';

  const x0 = originX + startCol * cellPx;
  const x1 = originX + endCol * cellPx;
  const yDeck = originY + deckRow * cellPx;
  const yKeel = originY + keelRow * cellPx;
  const yBoot = originY + bootRow * cellPx;
  const hullH = yKeel - yDeck;

  const bowPull = profile.bowRake * cellPx * 0.85;
  const sternPull = profile.sternTaper * cellPx * 0.7;
  const keelInsetBow = bowPull + profile.bowFullness * cellPx * 0.45;
  const keelInsetStern = sternPull + cellPx * 0.25;

  ctx.save();

  // Build outer hull path
  const traceHullPath = () => {
    ctx.beginPath();
    if (isSub) {
      const midY = (yDeck + yKeel) * 0.5;
      ctx.moveTo(x0 + sternPull * 0.6, midY - hullH * 0.34);
      ctx.lineTo(x1 - cellPx * 1.1, yDeck);
      ctx.quadraticCurveTo(x1 + bowPull * 0.2, yDeck, x1 + bowPull * 0.15, midY);
      ctx.quadraticCurveTo(x1 + bowPull * 0.2, yKeel, x1 - cellPx * 1.1, yKeel);
      ctx.lineTo(x0 + sternPull * 0.6, midY + hullH * 0.34);
      ctx.quadraticCurveTo(x0, midY, x0 + sternPull * 0.6, midY - hullH * 0.34);
      ctx.closePath();
    } else {
      // Surface warship / patrol / carrier molded silhouette
      ctx.moveTo(x0, yDeck);
      // Slight sheer rise at bow
      ctx.lineTo(x1 - cellPx * 1.2, yDeck);
      ctx.lineTo(x1 + bowPull * 0.25, yDeck - hullH * 0.06);
      // Raked bow stem curve down to keel
      ctx.quadraticCurveTo(
        x1 - bowPull * 0.1,
        yKeel - hullH * 0.15,
        x1 - keelInsetBow,
        yKeel,
      );
      // Keel bottom
      ctx.lineTo(x0 + keelInsetStern, yKeel);
      // Stern overhang / transom curve
      ctx.quadraticCurveTo(x0 + sternPull * 0.3, yKeel - hullH * 0.35, x0, yDeck + hullH * 0.25);
      ctx.closePath();
    }
  };

  // Clip to molded hull and paint upper steel + lower anti-fouling boot-top
  traceHullPath();
  ctx.save();
  ctx.clip();

  const hullSpanW = x1 - x0 + bowPull + 60;

  // Upper Hull (Directional 3D Cylindrical Naval Steel Gradient)
  const upperBase = hpRatio < 0.35 ? '#4C3B3B' : profile.upperColor;
  const upperGrad = ctx.createLinearGradient(0, yDeck, 0, yBoot);
  upperGrad.addColorStop(0, shadeHullHex(upperBase, 26));
  upperGrad.addColorStop(0.22, shadeHullHex(upperBase, 8));
  upperGrad.addColorStop(0.65, upperBase);
  upperGrad.addColorStop(1, shadeHullHex(upperBase, -26));
  ctx.fillStyle = upperGrad;
  ctx.fillRect(x0 - 30, yDeck - 20, hullSpanW, yBoot - yDeck + 22);

  // Lower Hull (Depth-shaded Red Oxide Anti-Fouling below waterline)
  const lowerGrad = ctx.createLinearGradient(0, yBoot, 0, yKeel);
  lowerGrad.addColorStop(0, shadeHullHex(profile.lowerColor, 14));
  lowerGrad.addColorStop(0.45, profile.lowerColor);
  lowerGrad.addColorStop(1, shadeHullHex(profile.lowerColor, -34));
  ctx.fillStyle = lowerGrad;
  ctx.fillRect(x0 - 30, yBoot, hullSpanW, yKeel - yBoot + 20);

  // Subtle waterline algae / mineral patina + keel shadow
  ctx.fillStyle = 'rgba(18, 46, 34, 0.24)';
  ctx.fillRect(x0 - 30, yBoot, hullSpanW, Math.max(4, (yKeel - yBoot) * 0.2));
  const keelShadowGrad = ctx.createLinearGradient(0, yKeel - hullH * 0.28, 0, yKeel);
  keelShadowGrad.addColorStop(0, 'rgba(2, 6, 23, 0)');
  keelShadowGrad.addColorStop(1, 'rgba(2, 6, 23, 0.42)');
  ctx.fillStyle = keelShadowGrad;
  ctx.fillRect(x0 - 30, yKeel - hullH * 0.28, hullSpanW, hullH * 0.28 + 4);

  // Bow & stern curved highlight/shadow for 3D hull flare
  const bowFlareGrad = ctx.createLinearGradient(x1 - cellPx * 1.4, yDeck, x1 + bowPull * 0.3, yKeel);
  bowFlareGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
  bowFlareGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.12)');
  bowFlareGrad.addColorStop(1, 'rgba(2, 6, 23, 0.22)');
  ctx.fillStyle = bowFlareGrad;
  ctx.fillRect(x1 - cellPx * 1.4, yDeck - 10, bowPull + cellPx * 2, hullH + 16);

  // Horizontal strake plating seams + weld highlight on upper & lower hull
  const strakeY = yDeck + (yBoot - yDeck) * 0.52;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0 - 20, strakeY);
  ctx.lineTo(x1 + bowPull + 20, strakeY);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.beginPath();
  ctx.moveTo(x0 - 20, strakeY + 1);
  ctx.lineTo(x1 + bowPull + 20, strakeY + 1);
  ctx.stroke();

  // Vertical staggered steel plate seams, tonal plate variation, rivets & portholes
  const plateStep = 30;
  let plateIdx = 0;
  for (let px = x0 + 16; px < x1 + bowPull * 0.4; px += plateStep) {
    const seamTop = plateIdx % 2 === 0 ? yDeck : strakeY;
    const seamBot = plateIdx % 2 === 0 ? strakeY : yBoot - 2;

    // Subtle alternating steel plate shade so adjacent plates catch light differently
    if (plateIdx % 3 === 0) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
      ctx.fillRect(px, seamTop, plateStep, seamBot - seamTop);
    } else if (plateIdx % 3 === 1) {
      ctx.fillStyle = 'rgba(2, 6, 23, 0.04)';
      ctx.fillRect(px, seamTop, plateStep, seamBot - seamTop);
    }

    // Dark weld groove + light edge bevel
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.34)';
    ctx.beginPath();
    ctx.moveTo(px, seamTop);
    ctx.lineTo(px, seamBot);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.beginPath();
    ctx.moveTo(px + 1, seamTop);
    ctx.lineTo(px + 1, seamBot);
    ctx.stroke();

    // Subtle rivet studs along plate joint
    if (hullH > 22) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
      for (let ry = seamTop + 4; ry < seamBot - 3; ry += 6) {
        ctx.fillRect(px - 2, ry, 1.3, 1.3);
      }
    }

    if (isSub && hullH > 18) {
      // Submarine upper casing flood vents / limber holes
      ctx.fillStyle = 'rgba(2, 6, 23, 0.62)';
      ctx.fillRect(px + 6, yDeck + hullH * 0.24, 6, 2.2);
      ctx.fillRect(px + 16, yDeck + hullH * 0.24, 6, 2.2);
    } else if (!isSub && hullH > 26 && plateIdx % 2 === 0) {
      const portX = px + plateStep * 0.5;
      const portY = yDeck + (yBoot - yDeck) * 0.36;

      // Subtle vertical weathering streak under porthole
      const dripGrad = ctx.createLinearGradient(0, portY, 0, yBoot);
      dripGrad.addColorStop(0, 'rgba(120, 53, 15, 0.22)');
      dripGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
      ctx.fillStyle = dripGrad;
      ctx.fillRect(portX - 1.5, portY + 2, 3, yBoot - portY - 2);

      // Porthole rim & dark glass
      ctx.fillStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.beginPath();
      ctx.arc(portX, portY, 3.1, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#0B131E';
      ctx.beginPath();
      ctx.arc(portX, portY, 2.1, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(125, 211, 252, 0.38)';
      ctx.beginPath();
      ctx.arc(portX - 0.6, portY - 0.6, 0.8, 0, Math.PI * 2);
      ctx.fill();
    }

    plateIdx += 1;
  }

  // Bow hawsepipe & anchor pocket + Plimsoll draft tick marks on surface ships
  if (!isSub && hullH > 24) {
    const hawseX = x1 - cellPx * 0.55;
    const hawseY = yDeck + (yBoot - yDeck) * 0.34;
    ctx.fillStyle = '#0B111A';
    ctx.beginPath();
    ctx.ellipse(hawseX, hawseY, 4.2, 2.8, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Anchor fluke tucked inside pocket
    ctx.fillStyle = '#334155';
    ctx.fillRect(hawseX - 2, hawseY + 1, 4, 6);

    // Subtle draft depth tick marks near bow boot-top
    ctx.fillStyle = 'rgba(241, 245, 249, 0.42)';
    const draftX = x1 - keelInsetBow * 0.52;
    for (let d = 0; d < 4; d++) {
      ctx.fillRect(draftX - d * 1.2, yBoot + 3 + d * 4, 4, 1.1);
    }
  }

  // Dark boot-topping stripe along waterline seam with upper specular edge
  ctx.fillStyle = '#121923';
  ctx.fillRect(x0 - 30, yBoot - 2.5, hullSpanW, 5);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.fillRect(x0 - 30, yBoot - 2.5, hullSpanW, 1);

  // Armored deck gunwale lip + overhang shadow
  ctx.fillStyle = shadeHullHex(upperBase, 28);
  ctx.fillRect(x0 - 20, yDeck - 4, hullSpanW, 5);
  ctx.fillStyle = 'rgba(2, 6, 23, 0.42)';
  ctx.fillRect(x0 - 20, yDeck + 1, hullSpanW, 3.5);

  ctx.restore();

  // Crisp outer hull contour stroke
  traceHullPath();
  ctx.strokeStyle = '#090E16';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.restore();
}

function shadeHullHex(hex: string, amount: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const num = parseInt(clean, 16);
  const r = Math.max(0, Math.min(255, ((num >> 16) & 0xff) + amount));
  const g = Math.max(0, Math.min(255, ((num >> 8) & 0xff) + amount));
  const b = Math.max(0, Math.min(255, (num & 0xff) + amount));
  return `rgb(${r}, ${g}, ${b})`;
}
