import { PARTS_BY_ID } from '../data/partsCatalog';
import { PlacedPart, VesselBlueprint } from '../types/naval';
import { drawMoldedHull, getHullGridBounds } from './hullGeometry';

export interface PartRenderOptions {
  cellPx: number;
  hullColor: string;
  accentColor: string;
  hpRatio?: number; // 0 to 1
  aimAngleRad?: number;
  timeSec?: number;
  isSelected?: boolean;
  isHovered?: boolean;
  facingDir?: 1 | -1; // 1 = facing right, -1 = facing left
  offline?: boolean;
}

export function drawPlacedPart(
  ctx: CanvasRenderingContext2D,
  placed: PlacedPart,
  originX: number,
  originY: number,
  opts: PartRenderOptions,
): void {
  const def = PARTS_BY_ID[placed.partId];
  if (!def) return;

  const { cellPx, hullColor, accentColor, hpRatio = 1, aimAngleRad = -0.2, timeSec = 0 } = opts;
  const isOffline = Boolean(opts.offline) || hpRatio <= 0;
  const x = originX + placed.gx * cellPx;
  const y = originY + placed.gy * cellPx;
  const w = def.width * cellPx;
  const h = def.height * cellPx;

  ctx.save();

  // If facing left, flip inside part bounds if needed—usually the whole vessel context is flipped in combat.
  // Use part's custom paint or vessel hull color
  const baseFill =
    placed.custom.paintColor && placed.custom.paintColor !== '#475569'
      ? placed.custom.paintColor
      : hullColor;

  const damagedShade = isOffline
    ? '#262122'
    : hpRatio < 0.45
      ? '#451a1a'
      : hpRatio < 0.72
        ? '#3b2e2a'
        : baseFill;
  const strokeColor = opts.isSelected
    ? '#F59E0B'
    : opts.isHovered
      ? '#38BDF8'
      : isOffline
        ? 'rgba(239, 68, 68, 0.75)'
        : 'rgba(15, 23, 42, 0.85)';

  ctx.lineWidth = opts.isSelected ? 2.2 : 1.2;

  switch (def.shape) {
    case 'hull_block': {
      const hbBase = def.id === 'hull_armored' ? shadeHex(damagedShade, -14) : damagedShade;
      const hbGrad = ctx.createLinearGradient(x, y, x, y + h);
      hbGrad.addColorStop(0, shadeHex(hbBase, 20));
      hbGrad.addColorStop(0.5, hbBase);
      hbGrad.addColorStop(1, shadeHex(hbBase, -16));
      ctx.fillStyle = hbGrad;
      ctx.fillRect(x, y, w, h);

      // Top highlight & bottom seam
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.fillRect(x + 1, y + 1, w - 2, 1.5);
      ctx.strokeStyle = strokeColor;
      ctx.strokeRect(x, y, w, h);

      // Armor belt & rivets detail
      if (def.id === 'hull_armored' || placed.custom.armorBoostMm > 20) {
        ctx.fillStyle = 'rgba(226, 232, 240, 0.16)';
        ctx.fillRect(x + 2, y + h * 0.25, w - 4, h * 0.5);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.strokeRect(x + 2, y + h * 0.25, w - 4, h * 0.5);
      } else {
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.3)';
        ctx.beginPath();
        ctx.moveTo(x + w * 0.5, y);
        ctx.lineTo(x + w * 0.5, y + h);
        ctx.stroke();
      }
      break;
    }

    case 'bow_prow': {
      const bpGrad = ctx.createLinearGradient(x, y, x, y + h);
      bpGrad.addColorStop(0, shadeHex(damagedShade, 24));
      bpGrad.addColorStop(0.55, damagedShade);
      bpGrad.addColorStop(1, shadeHex(damagedShade, -18));
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w * 0.72, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      ctx.fillStyle = bpGrad;
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.stroke();

      // Accent stripe at bow
      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.65, y + 2);
      ctx.lineTo(x + w * 0.92, y + 2);
      ctx.lineTo(x + w * 0.84, y + h * 0.28);
      ctx.lineTo(x + w * 0.6, y + h * 0.28);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'stern_transom': {
      const stGrad = ctx.createLinearGradient(x, y, x, y + h);
      stGrad.addColorStop(0, shadeHex(damagedShade, 20));
      stGrad.addColorStop(1, shadeHex(damagedShade, -18));
      ctx.beginPath();
      ctx.moveTo(x + w * 0.12, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x + w * 0.28, y + h);
      ctx.closePath();
      ctx.fillStyle = stGrad;
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.stroke();
      break;
    }

    case 'slant_fwd':
    case 'slant_aft':
    case 'slant_short': {
      const slopeDownRight =
        def.shape === 'slant_aft' ? Boolean(placed.flipped) : !placed.flipped;
      const sGrad = ctx.createLinearGradient(x, y, x, y + h);
      sGrad.addColorStop(0, shadeHex(damagedShade, 28));
      sGrad.addColorStop(0.5, damagedShade);
      sGrad.addColorStop(1, shadeHex(damagedShade, -18));

      ctx.beginPath();
      if (slopeDownRight) {
        ctx.moveTo(x, y);
        ctx.lineTo(x + w * 0.14, y);
        ctx.lineTo(x + w, y + h);
        ctx.lineTo(x, y + h);
      } else {
        ctx.moveTo(x + w * 0.86, y);
        ctx.lineTo(x + w, y);
        ctx.lineTo(x + w, y + h);
        ctx.lineTo(x, y + h);
      }
      ctx.closePath();
      ctx.fillStyle = sGrad;
      ctx.fill();

      // Sloped face specular armor highlight
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      if (slopeDownRight) {
        ctx.moveTo(x + w * 0.14, y + 1.5);
        ctx.lineTo(x + w - 1.5, y + h - 1);
      } else {
        ctx.moveTo(x + w * 0.86, y + 1.5);
        ctx.lineTo(x + 1.5, y + h - 1);
      }
      ctx.stroke();

      // Plate seam & rivets along lower armor belt
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (slopeDownRight) {
        ctx.moveTo(x + 2, y + h * 0.56);
        ctx.lineTo(x + w * 0.62, y + h * 0.56);
      } else {
        ctx.moveTo(x + w * 0.38, y + h * 0.56);
        ctx.lineTo(x + w - 2, y + h * 0.56);
      }
      ctx.stroke();

      ctx.fillStyle = 'rgba(226, 232, 240, 0.28)';
      const rivetCount = def.width >= 2 ? 4 : 2;
      for (let r = 0; r < rivetCount; r++) {
        const rx = x + w * (0.18 + (r * 0.62) / Math.max(1, rivetCount - 1));
        ctx.fillRect(rx, y + h - 4, 1.5, 1.5);
      }

      // Main outline
      ctx.lineWidth = opts.isSelected ? 2.2 : 1.2;
      ctx.strokeStyle = strokeColor;
      ctx.beginPath();
      if (slopeDownRight) {
        ctx.moveTo(x, y);
        ctx.lineTo(x + w * 0.14, y);
        ctx.lineTo(x + w, y + h);
        ctx.lineTo(x, y + h);
      } else {
        ctx.moveTo(x + w * 0.86, y);
        ctx.lineTo(x + w, y);
        ctx.lineTo(x + w, y + h);
        ctx.lineTo(x, y + h);
      }
      ctx.closePath();
      ctx.stroke();
      break;
    }

    case 'sub_bow': {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w * 0.55, y);
      ctx.quadraticCurveTo(x + w, y + h * 0.15, x + w, y + h * 0.55);
      ctx.quadraticCurveTo(x + w, y + h, x + w * 0.45, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      ctx.fillStyle = damagedShade;
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.stroke();
      break;
    }

    case 'sub_stern': {
      ctx.beginPath();
      ctx.moveTo(x + w, y);
      ctx.lineTo(x + w * 0.2, y + h * 0.28);
      ctx.lineTo(x + w * 0.2, y + h * 0.72);
      ctx.lineTo(x + w, y + h);
      ctx.closePath();
      ctx.fillStyle = damagedShade;
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.stroke();

      // Diving tail planes
      ctx.fillStyle = accentColor;
      ctx.fillRect(x + w * 0.15, y + h * 0.08, w * 0.25, h * 0.84);
      break;
    }

    case 'bridge': {
      const bGrad = ctx.createLinearGradient(x, y, x, y + h);
      bGrad.addColorStop(0, shadeHex(damagedShade, 28));
      bGrad.addColorStop(0.55, shadeHex(damagedShade, 14));
      bGrad.addColorStop(1, shadeHex(damagedShade, -12));
      ctx.fillStyle = bGrad;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.08, y + h);
      ctx.lineTo(x + w * 0.16, y + h * 0.05);
      ctx.lineTo(x + w * 0.78, y + h * 0.05);
      ctx.lineTo(x + w * 0.92, y + h);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.stroke();

      // Side-of-deck mounting base collar
      ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
      ctx.fillRect(x + w * 0.08, y + h * 0.88, w * 0.84, h * 0.12);

      // Panel seam & deck tier shadow
      ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
      ctx.fillRect(x + w * 0.14, y + h * 0.48, w * 0.72, 2);

      // Tinted bridge windows with sky reflection glint
      ctx.fillStyle = '#0F2942';
      ctx.fillRect(x + w * 0.56, y + h * 0.16, w * 0.24, h * 0.22);
      ctx.fillStyle = 'rgba(125, 211, 252, 0.45)';
      ctx.fillRect(x + w * 0.58, y + h * 0.18, w * 0.09, h * 0.16);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.strokeRect(x + w * 0.56, y + h * 0.16, w * 0.24, h * 0.22);

      // Lower observation slits & roof highlight
      ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.fillRect(x + w * 0.22, y + h * 0.58, w * 0.45, h * 0.13);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.fillRect(x + w * 0.18, y + h * 0.06, w * 0.58, 1.2);
      break;
    }

    case 'conning_tower': {
      const cGrad = ctx.createLinearGradient(x, y, x, y + h);
      cGrad.addColorStop(0, shadeHex(damagedShade, 20));
      cGrad.addColorStop(1, shadeHex(damagedShade, -12));
      ctx.fillStyle = cGrad;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.12, y + h);
      ctx.lineTo(x + w * 0.22, y + h * 0.12);
      ctx.lineTo(x + w * 0.75, y + h * 0.12);
      ctx.lineTo(x + w * 0.85, y + h);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.stroke();

      // Fairwater plane & steel seam
      ctx.fillStyle = 'rgba(15, 23, 42, 0.4)';
      ctx.fillRect(x + w * 0.25, y + h * 0.48, w * 0.5, 2);

      // Periscope mast
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.52, y + h * 0.12);
      ctx.lineTo(x + w * 0.52, y - h * 0.15);
      ctx.lineTo(x + w * 0.62, y - h * 0.15);
      ctx.stroke();
      break;
    }

    case 'funnel': {
      const fGrad = ctx.createLinearGradient(x, y, x + w, y);
      fGrad.addColorStop(0, shadeHex(damagedShade, -8));
      fGrad.addColorStop(0.45, shadeHex(damagedShade, 20));
      fGrad.addColorStop(1, shadeHex(damagedShade, -14));
      ctx.fillStyle = fGrad;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.18, y + h);
      ctx.lineTo(x + w * 0.28, y + h * 0.1);
      ctx.lineTo(x + w * 0.72, y + h * 0.1);
      ctx.lineTo(x + w * 0.82, y + h);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.stroke();
      // Soot-blackened exhaust cap + louver ribs
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(x + w * 0.27, y + h * 0.1, w * 0.46, h * 0.2);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
      ctx.beginPath();
      ctx.moveTo(x + w * 0.24, y + h * 0.55);
      ctx.lineTo(x + w * 0.76, y + h * 0.55);
      ctx.stroke();
      break;
    }

    case 'engine_diesel':
    case 'engine_turbine':
    case 'reactor': {
      ctx.fillStyle = damagedShade;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = strokeColor;
      ctx.strokeRect(x, y, w, h);

      // Machinery core cutaway (dead dark when offline)
      const coreColor = isOffline
        ? '#1E293B'
        : def.shape === 'reactor'
          ? '#0EA5E9'
          : def.shape === 'engine_turbine'
            ? '#F59E0B'
            : '#10B981';
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
      ctx.fillStyle = coreColor;
      if (def.shape === 'reactor') {
        ctx.beginPath();
        ctx.arc(x + w * 0.5, y + h * 0.5, Math.min(w, h) * 0.25, 0, Math.PI * 2);
        ctx.fill();
      } else {
        for (let i = 0; i < 3; i++) {
          ctx.fillRect(x + 8 + i * ((w - 18) / 3), y + h * 0.3, (w - 24) / 3, h * 0.4);
        }
      }
      break;
    }

    case 'propeller': {
      // Shaft + A-bracket strut + spinning bronze screw blades (freezes if offline)
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.55, y + h * 0.1);
      ctx.lineTo(x + w * 0.44, y + h * 0.45);
      ctx.stroke();

      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(x + w, y + h * 0.45);
      ctx.lineTo(x + w * 0.3, y + h * 0.45);
      ctx.stroke();

      const spin = isOffline ? h * 0.34 : Math.sin(timeSec * 18) * (h * 0.36);
      const bladeGrad = ctx.createLinearGradient(x + w * 0.2, y + h * 0.1, x + w * 0.36, y + h * 0.8);
      bladeGrad.addColorStop(0, isOffline ? '#52525B' : '#F59E0B');
      bladeGrad.addColorStop(0.5, isOffline ? '#3F3F46' : '#D97706');
      bladeGrad.addColorStop(1, isOffline ? '#18181B' : '#78350F');
      ctx.fillStyle = bladeGrad;
      ctx.beginPath();
      ctx.ellipse(x + w * 0.28, y + h * 0.45, w * 0.11, Math.max(3, Math.abs(spin)), 0.15, 0, Math.PI * 2);
      ctx.fill();
      // Hub cone
      ctx.fillStyle = isOffline ? '#71717A' : '#FBBF24';
      ctx.beginPath();
      ctx.arc(x + w * 0.28, y + h * 0.45, 2.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'ballast_tank': {
      const btGrad = ctx.createLinearGradient(x, y, x, y + h);
      btGrad.addColorStop(0, shadeHex(damagedShade, 14));
      btGrad.addColorStop(1, shadeHex(damagedShade, -16));
      ctx.fillStyle = btGrad;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = strokeColor;
      ctx.strokeRect(x, y, w, h);

      ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.fillRect(x + 4, y + h * 0.35, w - 8, h * 0.5);
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 4, y + h * 0.35, w - 8, h * 0.5);
      break;
    }

    case 'flight_deck': {
      // Non-skid textured carrier deck overhang with girder brackets
      const fdGrad = ctx.createLinearGradient(x, y + h * 0.56, x, y + h);
      fdGrad.addColorStop(0, '#334155');
      fdGrad.addColorStop(0.28, '#1E293B');
      fdGrad.addColorStop(1, '#0F172A');
      ctx.fillStyle = fdGrad;
      ctx.fillRect(x, y + h * 0.56, w, h * 0.44);
      ctx.strokeStyle = strokeColor;
      ctx.strokeRect(x, y + h * 0.56, w, h * 0.44);

      // Runway deck rim & steel sponson rib supports
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(x, y + h * 0.56, w, 1.5);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      for (let bx = x + w * 0.2; bx < x + w; bx += w * 0.3) {
        ctx.beginPath();
        ctx.moveTo(bx, y + h * 0.72);
        ctx.lineTo(bx - 3, y + h);
        ctx.stroke();
      }

      // Runway stripe
      ctx.strokeStyle = '#F59E0B';
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(x + 2, y + h * 0.65);
      ctx.lineTo(x + w - 2, y + h * 0.65);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    }

    case 'catapult': {
      const catGrad = ctx.createLinearGradient(x, y + h * 0.56, x, y + h);
      catGrad.addColorStop(0, '#334155');
      catGrad.addColorStop(0.3, '#1E293B');
      catGrad.addColorStop(1, '#0F172A');
      ctx.fillStyle = catGrad;
      ctx.fillRect(x, y + h * 0.56, w, h * 0.44);
      ctx.strokeStyle = strokeColor;
      ctx.strokeRect(x, y + h * 0.56, w, h * 0.44);
      // Jet blast deflector & EMALS catapult rail + parked fighter silhouette
      ctx.fillStyle = '#475569';
      ctx.fillRect(x + w * 0.08, y + h * 0.48, 4, h * 0.1);
      ctx.fillStyle = '#38BDF8';
      ctx.fillRect(x + 6, y + h * 0.52, w - 10, 2.6);
      ctx.fillStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.moveTo(x + w * 0.25, y + h * 0.52);
      ctx.lineTo(x + w * 0.62, y + h * 0.52);
      ctx.lineTo(x + w * 0.42, y + h * 0.28);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'hangar': {
      const hGrad = ctx.createLinearGradient(x, y, x, y + h);
      hGrad.addColorStop(0, shadeHex(damagedShade, 14));
      hGrad.addColorStop(1, shadeHex(damagedShade, -14));
      ctx.fillStyle = hGrad;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = strokeColor;
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = '#09111B';
      ctx.fillRect(x + 6, y + 5, w - 12, h - 10);
      // Corrugated blast-door ribs
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      for (let rx = x + 10; rx < x + w - 8; rx += 6) {
        ctx.beginPath();
        ctx.moveTo(rx, y + 5);
        ctx.lineTo(rx, y + h - 5);
        ctx.stroke();
      }
      // Mini aircraft icon inside hangar bay
      ctx.fillStyle = '#E59A28';
      ctx.beginPath();
      ctx.moveTo(x + w * 0.35, y + h * 0.58);
      ctx.lineTo(x + w * 0.65, y + h * 0.58);
      ctx.lineTo(x + w * 0.52, y + h * 0.35);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'radar_mast': {
      // Steel lattice mast with cross-bracing & rotating phased array dish
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.34, y + h + 2);
      ctx.lineTo(x + w * 0.48, y + h * 0.16);
      ctx.lineTo(x + w * 0.52, y + h * 0.16);
      ctx.lineTo(x + w * 0.66, y + h + 2);
      ctx.stroke();

      // Lattice cross struts
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.38, y + h * 0.85);
      ctx.lineTo(x + w * 0.6, y + h * 0.55);
      ctx.moveTo(x + w * 0.62, y + h * 0.85);
      ctx.lineTo(x + w * 0.4, y + h * 0.55);
      ctx.moveTo(x + w * 0.41, y + h * 0.52);
      ctx.lineTo(x + w * 0.57, y + h * 0.32);
      ctx.stroke();

      // Rotating radar dish (frozen and dark when offline)
      const dishW = isOffline
        ? w * 0.32
        : Math.max(4, Math.abs(Math.cos(timeSec * 2.4)) * w * 0.58);
      ctx.fillStyle = isOffline ? '#52525B' : '#E2E8F0';
      ctx.fillRect(x + w * 0.5 - dishW / 2, y + h * 0.1, dishW, h * 0.14);
      ctx.fillStyle = isOffline ? '#EF4444' : '#38BDF8';
      ctx.fillRect(x + w * 0.5 - dishW / 2, y + h * 0.14, dishW, 2);
      break;
    }

    case 'sonar_dome': {
      const sdGrad = ctx.createRadialGradient(x + w * 0.45, y + h * 0.4, 2, x + w * 0.5, y + h * 0.45, Math.min(w, h) * 0.4);
      sdGrad.addColorStop(0, '#1E293B');
      sdGrad.addColorStop(1, '#09111B');
      ctx.fillStyle = sdGrad;
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.45, Math.min(w, h) * 0.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isOffline ? '#EF4444' : '#38BDF8';
      ctx.stroke();
      break;
    }

    case 'turret_light':
    case 'turret_heavy': {
      const isHeavy = def.shape === 'turret_heavy';
      const baseY = y + h * 0.52;
      const pivotX = x + w * 0.48;
      const pivotY = y + h * 0.66;
      const renderAim = isOffline ? 0.28 : aimAngleRad;

      // Barrel with bore evacuator bulge & muzzle brake (droops when offline)
      ctx.save();
      ctx.translate(pivotX, pivotY);
      ctx.rotate(renderAim);
      const bLen = isHeavy ? w * 0.74 : w * 0.85;
      ctx.fillStyle = isOffline ? '#4B5563' : '#94A3B8';
      ctx.fillRect(0, isHeavy ? -3.8 : -2.2, bLen, isHeavy ? 3.0 : 2.5);
      ctx.fillStyle = isOffline ? '#6B7280' : '#CBD5E1';
      ctx.fillRect(0, isHeavy ? -3.8 : -2.2, w * 0.24, isHeavy ? 3.6 : 3.1);
      ctx.fillRect(bLen * 0.48, isHeavy ? -4.3 : -2.7, w * 0.11, isHeavy ? 4.0 : 3.4);
      if (isHeavy) {
        ctx.fillStyle = isOffline ? '#4B5563' : '#94A3B8';
        ctx.fillRect(0, 1, bLen, 3.0);
        ctx.fillStyle = isOffline ? '#6B7280' : '#CBD5E1';
        ctx.fillRect(0, 0.8, w * 0.24, 3.6);
        ctx.fillRect(bLen * 0.48, 0.4, w * 0.11, 3.8);
      }
      ctx.restore();

      // Armored turret housing with beveled metallic sheen
      const tGrad = ctx.createLinearGradient(x, baseY, x, y + h);
      tGrad.addColorStop(0, shadeHex(damagedShade, 34));
      tGrad.addColorStop(0.55, shadeHex(damagedShade, 18));
      tGrad.addColorStop(1, shadeHex(damagedShade, -10));
      ctx.fillStyle = tGrad;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.16, y + h);
      ctx.lineTo(x + w * 0.24, baseY);
      ctx.lineTo(x + w * 0.7, baseY);
      ctx.lineTo(x + w * 0.84, y + h);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.stroke();

      // Rangefinder optic blister, roof highlight & barbette collar
      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.fillRect(x + w * 0.26, baseY + 1, w * 0.42, 1.5);
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(x + w * 0.34, baseY + h * 0.14, w * 0.16, 2.5);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.fillRect(x + w * 0.16, y + h - 2.5, w * 0.68, 2.5);
      break;
    }

    case 'ciws': {
      const ciwsGrad = ctx.createLinearGradient(x, y + h * 0.2, x, y + h);
      ciwsGrad.addColorStop(0, isOffline ? '#71717A' : '#F1F5F9');
      ciwsGrad.addColorStop(0.55, isOffline ? '#52525B' : '#CBD5E1');
      ciwsGrad.addColorStop(1, isOffline ? '#27272A' : '#64748B');
      ctx.fillStyle = ciwsGrad;
      ctx.fillRect(x + w * 0.3, y + h * 0.4, w * 0.4, h * 0.6);
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.35, w * 0.2, Math.PI, 0);
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.stroke();

      ctx.save();
      ctx.translate(x + w * 0.5, y + h * 0.48);
      ctx.rotate(isOffline ? 0.35 : aimAngleRad);
      ctx.fillStyle = '#475569';
      ctx.fillRect(0, -1.8, w * 0.48, 3.4);
      ctx.fillStyle = isOffline ? '#71717A' : '#F59E0B';
      ctx.fillRect(w * 0.32, -1.5, w * 0.16, 2.8);
      ctx.restore();
      break;
    }

    case 'vls_cells': {
      const vGrad = ctx.createLinearGradient(x, y + h * 0.4, x, y + h);
      vGrad.addColorStop(0, shadeHex(damagedShade, 16));
      vGrad.addColorStop(1, shadeHex(damagedShade, -14));
      ctx.fillStyle = vGrad;
      ctx.fillRect(x + 2, y + h * 0.4, w - 4, h * 0.6);
      ctx.strokeStyle = strokeColor;
      ctx.strokeRect(x + 2, y + h * 0.4, w - 4, h * 0.6);
      ctx.fillStyle = isOffline ? '#52525B' : accentColor;
      for (let i = 0; i < 3; i++) {
        ctx.fillRect(x + 5 + i * ((w - 12) / 3), y + h * 0.32, (w - 16) / 3, 3);
      }
      break;
    }

    case 'torpedo_tube': {
      const ttGrad = ctx.createLinearGradient(x, y, x, y + h);
      ttGrad.addColorStop(0, shadeHex(damagedShade, 14));
      ttGrad.addColorStop(1, shadeHex(damagedShade, -16));
      ctx.fillStyle = ttGrad;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = strokeColor;
      ctx.strokeRect(x, y, w, h);

      ctx.fillStyle = '#0F172A';
      ctx.fillRect(x + 4, y + h * 0.25, w - 8, h * 0.5);
      ctx.fillStyle = isOffline ? '#52525B' : '#F59E0B';
      ctx.beginPath();
      ctx.arc(x + w * 0.78, y + h * 0.5, h * 0.14, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'depth_rack': {
      ctx.fillStyle = isOffline ? '#27272A' : '#334155';
      ctx.fillRect(x + w * 0.15, y + h * 0.48, w * 0.7, h * 0.52);
      ctx.strokeStyle = strokeColor;
      ctx.strokeRect(x + w * 0.15, y + h * 0.48, w * 0.7, h * 0.52);
      ctx.fillStyle = isOffline ? '#52525B' : '#F59E0B';
      ctx.fillRect(x + w * 0.25, y + h * 0.32, w * 0.2, h * 0.2);
      ctx.fillRect(x + w * 0.55, y + h * 0.32, w * 0.2, h * 0.2);
      break;
    }

    case 'ammo_rack': {
      // Armored magazine bay with brass artillery shell tips & amber hazard stripe
      const arGrad = ctx.createLinearGradient(x, y, x, y + h);
      arGrad.addColorStop(0, shadeHex(damagedShade, 16));
      arGrad.addColorStop(1, shadeHex(damagedShade, -18));
      ctx.fillStyle = arGrad;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = strokeColor;
      ctx.strokeRect(x, y, w, h);

      // Recessed rack interior
      ctx.fillStyle = '#0C121B';
      ctx.fillRect(x + 4, y + 4, w - 8, h - 8);

      // Brass/gold artillery rounds stacked neatly (charred dark if offline/cooked off)
      const shellCount = Math.max(4, Math.floor((w - 14) / 6));
      for (let i = 0; i < shellCount; i++) {
        const sx = x + 7 + i * ((w - 14) / shellCount);
        ctx.fillStyle = isOffline ? '#3F3F46' : '#B45309';
        ctx.fillRect(sx, y + h * 0.36, 3.6, h * 0.44);
        ctx.fillStyle = isOffline ? '#52525B' : '#FBBF24';
        ctx.fillRect(sx + 0.4, y + h * 0.22, 2.8, h * 0.16);
      }

      // Caution stripe along top lip
      ctx.fillStyle = isOffline ? '#7F1D1D' : '#F59E0B';
      ctx.fillRect(x + 2, y + 1.5, w - 4, 2.2);
      break;
    }

    case 'repair_locker': {
      // Damage Control & Repair Kit locker with bright green cross emblem
      const rlGrad = ctx.createLinearGradient(x, y, x, y + h);
      rlGrad.addColorStop(0, shadeHex(damagedShade, 22));
      rlGrad.addColorStop(1, shadeHex(damagedShade, -12));
      ctx.fillStyle = rlGrad;
      ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
      ctx.strokeStyle = strokeColor;
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);

      // Inner cabinet panel
      ctx.fillStyle = '#0F1E2E';
      ctx.fillRect(x + 4, y + 4, w - 8, h - 8);

      // Repair cross badge
      const cx = x + w * 0.5;
      const cy = y + h * 0.5;
      const arm = Math.min(w, h) * 0.26;
      const thick = Math.max(2.5, Math.min(w, h) * 0.12);
      ctx.fillStyle = isOffline ? '#52525B' : '#4ADE80';
      ctx.fillRect(cx - arm, cy - thick * 0.5, arm * 2, thick);
      ctx.fillRect(cx - thick * 0.5, cy - arm, thick, arm * 2);
      break;
    }
  }

  // Progressive damage cracks / blast char when damaged (< 65% HP) or OFFLINE
  if (isOffline) {
    ctx.fillStyle = 'rgba(9, 9, 11, 0.52)';
    ctx.fillRect(x, y, w, h);

    // Jagged fracture crack + red offline hazard cross
    ctx.strokeStyle = '#EF4444';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x + 3, y + 3);
    ctx.lineTo(x + w * 0.45, y + h * 0.52);
    ctx.lineTo(x + w - 3, y + h - 3);
    ctx.moveTo(x + w - 3, y + 3);
    ctx.lineTo(x + w * 0.52, y + h * 0.48);
    ctx.lineTo(x + 3, y + h - 3);
    ctx.stroke();
  } else if (hpRatio < 0.65) {
    ctx.fillStyle = `rgba(220, 38, 38, ${(1 - hpRatio) * 0.34})`;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.2, y + 2);
    ctx.lineTo(x + w * 0.48, y + h * 0.46);
    ctx.lineTo(x + w * 0.34, y + h * 0.78);
    ctx.stroke();
  }

  ctx.restore();
}

export function drawBlueprintThumbnail(
  canvas: HTMLCanvasElement,
  blueprint: VesselBlueprint,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Subtle blueprint background
  ctx.fillStyle = '#0B1522';
  ctx.fillRect(0, 0, w, h);

  const bounds = getHullGridBounds(blueprint);
  let minX = bounds.startCol;
  let maxX = bounds.endCol;
  let minY = bounds.deckRow - 0.6;
  let maxY = bounds.keelRow + 0.3;

  for (const p of blueprint.parts) {
    const def = PARTS_BY_ID[p.partId];
    if (!def) continue;
    minX = Math.min(minX, p.gx);
    maxX = Math.max(maxX, p.gx + def.width);
    minY = Math.min(minY, p.gy);
    maxY = Math.max(maxY, p.gy + def.height);
  }

  const spanX = Math.max(4, maxX - minX);
  const spanY = Math.max(3, maxY - minY);
  const cellPx = Math.min((w - 16) / spanX, (h - 14) / spanY, 64);
  const offsetX = (w - spanX * cellPx) / 2 - minX * cellPx;
  const offsetY = (h - spanY * cellPx) / 2 - minY * cellPx;

  drawMoldedHull(ctx, blueprint, offsetX, offsetY, cellPx, 1);

  // Waterline reference line
  const wlY = offsetY + bounds.bootRow * cellPx;
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
  ctx.beginPath();
  ctx.moveTo(0, wlY);
  ctx.lineTo(w, wlY);
  ctx.stroke();

  const orderedParts = [...blueprint.parts].sort((a, b) => {
    const sa = PARTS_BY_ID[a.partId]?.shape;
    const sb = PARTS_BY_ID[b.partId]?.shape;
    const ra = sa === 'flight_deck' || sa === 'catapult' ? 0 : 1;
    const rb = sb === 'flight_deck' || sb === 'catapult' ? 0 : 1;
    return ra - rb;
  });

  for (const part of orderedParts) {
    drawPlacedPart(ctx, part, offsetX, offsetY, {
      cellPx,
      hullColor: blueprint.hullColor,
      accentColor: blueprint.accentColor,
    });
  }
}

function shadeHex(hex: string, amount: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const num = parseInt(clean, 16);
  const r = Math.max(0, Math.min(255, ((num >> 16) & 0xff) + amount));
  const g = Math.max(0, Math.min(255, ((num >> 8) & 0xff) + amount));
  const b = Math.max(0, Math.min(255, (num & 0xff) + amount));
  return `rgb(${r}, ${g}, ${b})`;
}
