import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Crosshair,
  FlipHorizontal,
  FolderOpen,
  Grid,
  Plane,
  Save,
  Shield,
  Sliders,
  Trash2,
  Undo2,
  Waves,
  X,
  Zap,
} from 'lucide-react';
import {
  ARMOR_MATERIAL_MULTIPLIERS,
  DEFAULT_PART_CUSTOMIZATION,
  PARTS_BY_ID,
  PARTS_CATALOG,
} from '../data/partsCatalog';
import { STARTER_VESSELS } from '../data/presets';
import {
  AmmoType,
  ArmorMaterial,
  HullProfile,
  PartCategory,
  PartCustomization,
  PartDefinition,
  PlacedPart,
  VesselBlueprint,
  VesselClass,
} from '../types/naval';
import { drawMoldedHull, getDefaultHullProfile, getHullGridBounds, getHullProfile } from '../utils/hullGeometry';
import { computeVesselStats } from '../utils/physics';
import { drawPlacedPart } from '../utils/vesselRenderer';

interface ShipyardEditorProps {
  blueprint: VesselBlueprint;
  allVessels: VesselBlueprint[];
  onChangeBlueprint: (next: VesselBlueprint) => void;
  onSaveBlueprint: (blueprint: VesselBlueprint, asCopy?: boolean) => void;
  onOpenLoadModal: () => void;
  onSelectBlueprint: (id: string) => void;
  onSendToCombat: (blueprint: VesselBlueprint) => void;
  hasUnsavedChanges: boolean;
  justSaved: boolean;
}

type RightPanelTab = 'hull' | 'ship' | 'parts' | 'customize';

const CLASS_DIMENSIONS: Record<VesselClass, { label: string; cols: number; rows: number }> = {
  patrol: { label: 'Patrol Boat', cols: 12, rows: 7 },
  warship: { label: 'Warship / Destroyer', cols: 18, rows: 8 },
  submarine: { label: 'Submarine', cols: 15, rows: 7 },
  carrier: { label: 'Aircraft Carrier', cols: 20, rows: 9 },
};

const ACCORDION_GROUPS: {
  id: PartCategory;
  title: string;
  subtitle: string;
  accentHex: string;
}[] = [
  {
    id: 'weapons',
    title: 'WEAPONS',
    subtitle: 'Guns, missiles, CIWS and depth charges',
    accentHex: '#EF4444',
  },
  {
    id: 'hull',
    title: 'STRUCTURE',
    subtitle: 'Hull sections, armor belts, bow and stern',
    accentHex: '#22C55E',
  },
  {
    id: 'propulsion',
    title: 'PROPULSION',
    subtitle: 'Diesel plants, gas turbines, reactors and screws',
    accentHex: '#38BDF8',
  },
  {
    id: 'subsurface',
    title: 'SUBSURFACE',
    subtitle: 'Ballast tanks, torpedo tubes, sonar and sub hull',
    accentHex: '#A855F7',
  },
  {
    id: 'aviation',
    title: 'CARRIER AIR',
    subtitle: 'Flight decks, catapults and aircraft hangars',
    accentHex: '#F59E0B',
  },
  {
    id: 'systems',
    title: 'BRIDGE & SENSORS',
    subtitle: 'Command bridges and phased array radar masts',
    accentHex: '#818CF8',
  },
];

function getCategoryAccent(cat: PartCategory): string {
  return ACCORDION_GROUPS.find((g) => g.id === cat)?.accentHex ?? '#22C55E';
}

const PartCardCanvas: React.FC<{
  part: PartDefinition;
  hullColor: string;
  accentColor: string;
}> = ({ part, hullColor, accentColor }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const cellPx = Math.min((canvas.width - 14) / part.width, (canvas.height - 10) / part.height, 26);
    const ox = (canvas.width - part.width * cellPx) / 2;
    const oy = (canvas.height - part.height * cellPx) / 2;

    drawPlacedPart(
      ctx,
      {
        uid: 'card',
        partId: part.id,
        gx: 0,
        gy: 0,
        custom: DEFAULT_PART_CUSTOMIZATION,
      },
      ox,
      oy,
      { cellPx, hullColor, accentColor },
    );
  }, [part, hullColor, accentColor]);

  return <canvas ref={ref} width={96} height={46} className="w-full h-11 block" />;
};

export const ShipyardEditor: React.FC<ShipyardEditorProps> = ({
  blueprint,
  allVessels,
  onChangeBlueprint,
  onSaveBlueprint,
  onOpenLoadModal,
  onSelectBlueprint,
  onSendToCombat,
  hasUnsavedChanges,
  justSaved,
}) => {
  const [rightTab, setRightTab] = useState<RightPanelTab>('parts');
  const [openGroups, setOpenGroups] = useState<Record<PartCategory, boolean>>({
    weapons: true,
    hull: true,
    propulsion: true,
    subsurface: false,
    aviation: true,
    systems: true,
  });

  const [toolMode, setToolMode] = useState<'place' | 'trash'>('place');
  const [activePartId, setActivePartId] = useState<string>('hull_standard');
  const [selectedPartUid, setSelectedPartUid] = useState<string | null>(null);
  const [hoverCell, setHoverCell] = useState<{ gx: number; gy: number } | null>(null);
  const [panOffsetCells, setPanOffsetCells] = useState(0);
  const [showStatsOverlay, setShowStatsOverlay] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('Select or drag parts onto green hull slots.');

  // Undo history stack (stores previous parts arrays)
  const [undoStack, setUndoStack] = useState<PlacedPart[][]>([]);

  // Drag states
  const [catalogDragPartId, setCatalogDragPartId] = useState<string | null>(null);
  const [pointerAction, setPointerAction] = useState<
    | { type: 'paint'; partId: string; lastCellKey: string }
    | { type: 'move'; partUid: string; offsetX: number; offsetY: number }
    | { type: 'erase' }
    | { type: 'mold'; handle: 'bow' | 'deck' | 'stern' | 'rake' }
    | null
  >(null);

  const hullBounds = useMemo(() => getHullGridBounds(blueprint), [blueprint]);
  const hullProfile = hullBounds.profile;

  const updateHullProfile = (patch: Partial<HullProfile>) => {
    const nextProfile: HullProfile = { ...hullProfile, ...patch };
    onChangeBlueprint({
      ...blueprint,
      hullColor: nextProfile.upperColor,
      hullProfile: nextProfile,
    });
  };

  const drydockContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [drydockSize, setDrydockSize] = useState({ width: 760, height: 520 });
  const stats = useMemo(() => computeVesselStats(blueprint), [blueprint]);

  useEffect(() => {
    const el = drydockContainerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.floor(entry.contentRect.width));
        const h = Math.max(240, Math.floor(entry.contentRect.height));
        setDrydockSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const selectedPlacedPart = useMemo(
    () => blueprint.parts.find((p) => p.uid === selectedPartUid) ?? null,
    [blueprint.parts, selectedPartUid],
  );
  const selectedPartDef = selectedPlacedPart ? PARTS_BY_ID[selectedPlacedPart.partId] : null;

  const cellPx = useMemo(() => {
    const fitW = (drydockSize.width * 0.94) / Math.max(8, blueprint.gridCols);
    const fitH = (drydockSize.height * 0.72) / Math.max(5, blueprint.gridRows);
    return Math.max(20, Math.min(fitW, fitH));
  }, [drydockSize.width, drydockSize.height, blueprint.gridCols, blueprint.gridRows]);

  const canvasWidth = drydockSize.width;
  const canvasHeight = drydockSize.height;
  const baseOriginX = (canvasWidth - blueprint.gridCols * cellPx) * 0.5;
  const originX = baseOriginX + panOffsetCells * cellPx;
  const originY = Math.max(44, (canvasHeight - blueprint.gridRows * cellPx) * 0.52);

  const pushUndo = (partsSnapshot: PlacedPart[]) => {
    setUndoStack((prev) => [...prev.slice(-24), partsSnapshot.map((p) => ({ ...p, custom: { ...p.custom } }))]);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prevParts = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    onChangeBlueprint({ ...blueprint, parts: prevParts });
    setStatusMessage('Undid last change.');
  };

  const isRunwayShape = (shape: PartDefinition['shape']) =>
    shape === 'flight_deck' || shape === 'catapult';

  const canMountOnRunway = (part: PartDefinition) =>
    !isRunwayShape(part.shape) &&
    part.shape !== 'hangar' &&
    part.shape !== 'engine_diesel' &&
    part.shape !== 'engine_turbine' &&
    part.shape !== 'reactor' &&
    part.shape !== 'propeller' &&
    part.shape !== 'ballast_tank' &&
    part.shape !== 'sonar_dome' &&
    part.shape !== 'ammo_rack' &&
    part.shape !== 'repair_locker';

  const canPlaceAt = (
    part: PartDefinition,
    gx: number,
    gy: number,
    ignoreUid?: string,
    partsList = blueprint.parts,
  ): boolean => {
    if (gx < 0 || gy < 0 || gx + part.width > blueprint.gridCols || gy + part.height > blueprint.gridRows) {
      return false;
    }
    for (const existing of partsList) {
      if (existing.uid === ignoreUid) continue;
      const eDef = PARTS_BY_ID[existing.partId];
      if (!eDef) continue;
      const allowRunwayCoexist =
        (isRunwayShape(part.shape) && canMountOnRunway(eDef)) ||
        (canMountOnRunway(part) && isRunwayShape(eDef.shape));
      if (allowRunwayCoexist) continue;
      const overlapX = gx < existing.gx + eDef.width && gx + part.width > existing.gx;
      const overlapY = gy < existing.gy + eDef.height && gy + part.height > existing.gy;
      if (overlapX && overlapY) return false;
    }
    return true;
  };

  const findPartAtCell = (gx: number, gy: number): PlacedPart | null => {
    let runwayHit: PlacedPart | null = null;
    for (const p of blueprint.parts) {
      const def = PARTS_BY_ID[p.partId];
      if (!def) continue;
      if (gx >= p.gx && gx < p.gx + def.width && gy >= p.gy && gy < p.gy + def.height) {
        if (!isRunwayShape(def.shape)) return p;
        runwayHit = p;
      }
    }
    return runwayHit;
  };

  // Compute valid green snap slots along the molded deck, hull interior, and superstructure tops
  const greenSnapSlots = useMemo(() => {
    if (rightTab === 'hull') return [];
    if (toolMode !== 'place' && !catalogDragPartId) return [];
    const partId = catalogDragPartId ?? activePartId;
    const def = PARTS_BY_ID[partId];
    if (!def) return [];

    const occupied = new Set<string>();
    const runwayCells = new Set<string>();
    for (const p of blueprint.parts) {
      const pDef = PARTS_BY_ID[p.partId];
      if (!pDef) continue;
      const isRunway = isRunwayShape(pDef.shape);
      for (let x = p.gx; x < p.gx + pDef.width; x++) {
        for (let y = p.gy; y < p.gy + pDef.height; y++) {
          if (isRunway) {
            runwayCells.add(`${x},${y}`);
          } else {
            occupied.add(`${x},${y}`);
          }
        }
      }
    }

    const slots: { gx: number; gy: number }[] = [];
    const deckSurfaceRow = Math.round(hullBounds.deckRow);
    const hullStartCol = Math.ceil(hullBounds.startCol);
    const hullEndCol = Math.floor(hullBounds.endCol);
    const isInternalPart =
      def.category === 'propulsion' ||
      def.category === 'subsurface' ||
      def.id === 'hangar_bay' ||
      def.id === 'hull_armored' ||
      def.id === 'hull_standard' ||
      def.shape === 'ammo_rack' ||
      def.shape === 'repair_locker';
    const mountableOnRunway = canMountOnRunway(def);

    for (let gy = 0; gy <= blueprint.gridRows - def.height; gy++) {
      for (let gx = 0; gx <= blueprint.gridCols - def.width; gx++) {
        if (!canPlaceAt(def, gx, gy)) continue;

        let touchesPartBelow = false;
        let touchesSideNeighbor = false;
        let touchesNeighbor = false;
        let onRunway = mountableOnRunway;
        for (let cx = gx; cx < gx + def.width; cx++) {
          if (
            occupied.has(`${cx},${gy + def.height}`) ||
            runwayCells.has(`${cx},${gy + def.height}`)
          ) {
            touchesPartBelow = true;
          }
          if (occupied.has(`${cx},${gy - 1}`)) touchesNeighbor = true;
          if (!runwayCells.has(`${cx},${gy + def.height - 1}`)) {
            onRunway = false;
          }
        }
        for (let cy = gy; cy < gy + def.height; cy++) {
          if (occupied.has(`${gx - 1},${cy}`) || occupied.has(`${gx + def.width},${cy}`)) {
            touchesSideNeighbor = true;
            touchesNeighbor = true;
          }
        }

        const isSlantPart = def.shape.startsWith('slant_');
        const restsOnMoldedDeck =
          gy + def.height === deckSurfaceRow && gx >= hullStartCol && gx + def.width <= hullEndCol;
        const touchesHullEndAtDeck =
          isSlantPart &&
          gy + def.height === deckSurfaceRow &&
          (gx === hullEndCol || gx + def.width === hullStartCol);
        const insideMoldedHull =
          isInternalPart &&
          gy >= deckSurfaceRow &&
          gy + def.height <= Math.ceil(hullBounds.keelRow) &&
          gx >= hullStartCol &&
          gx + def.width <= hullEndCol;

        if (
          onRunway ||
          restsOnMoldedDeck ||
          touchesHullEndAtDeck ||
          insideMoldedHull ||
          touchesPartBelow ||
          (isSlantPart && touchesSideNeighbor) ||
          (!isInternalPart ? false : touchesNeighbor)
        ) {
          const overlapsPreviousSlot = slots.some(
            (s) => s.gy === gy && Math.abs(s.gx - gx) < def.width,
          );
          if (!overlapsPreviousSlot) {
            slots.push({ gx, gy });
          }
        }
      }
    }
    return slots;
  }, [
    blueprint.parts,
    blueprint.gridCols,
    blueprint.gridRows,
    activePartId,
    catalogDragPartId,
    toolMode,
    rightTab,
    hullBounds,
  ]);

  const getPixelCoordsFromEvent = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      px: (clientX - rect.left) * scaleX,
      py: (clientY - rect.top) * scaleY,
    };
  };

  const getGridCoordsFromEvent = (clientX: number, clientY: number) => {
    const pt = getPixelCoordsFromEvent(clientX, clientY);
    if (!pt) return null;
    const gx = Math.floor((pt.px - originX) / cellPx);
    const gy = Math.floor((pt.py - originY) / cellPx);
    if (gx < 0 || gx >= blueprint.gridCols || gy < 0 || gy >= blueprint.gridRows) return null;
    return { gx, gy };
  };

  const placeNewPartAt = (partId: string, gx: number, gy: number, currentParts = blueprint.parts) => {
    const partDef = PARTS_BY_ID[partId];
    if (!partDef) return null;

    // Snap cleanly to hovered green slot if cursor falls inside one
    const matchingSnap = greenSnapSlots.find(
      (s) => gx >= s.gx && gx < s.gx + partDef.width && gy >= s.gy && gy < s.gy + partDef.height,
    );
    let targetGx = matchingSnap ? matchingSnap.gx : gx;
    const targetGy = matchingSnap ? matchingSnap.gy : gy;

    if (targetGx + partDef.width > blueprint.gridCols) {
      targetGx = blueprint.gridCols - partDef.width;
    }
    if (!canPlaceAt(partDef, targetGx, targetGy, undefined, currentParts)) return null;

    return {
      uid: `part_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      partId: partDef.id,
      gx: targetGx,
      gy: targetGy,
      custom: {
        ...DEFAULT_PART_CUSTOMIZATION,
        paintColor: blueprint.hullColor,
        armorMaterial:
          blueprint.vesselClass === 'submarine'
            ? 'titanium'
            : blueprint.vesselClass === 'patrol'
              ? 'light_alloy'
              : 'rolled_steel',
      },
    } as PlacedPart;
  };

  const getMoldHandlesPx = () => {
    return {
      bow: {
        x: originX + hullBounds.endCol * cellPx + hullProfile.bowRake * cellPx * 0.25,
        y: originY + hullBounds.deckRow * cellPx,
      },
      deck: {
        x: originX + ((hullBounds.startCol + hullBounds.endCol) * 0.5) * cellPx,
        y: originY + hullBounds.deckRow * cellPx,
      },
      stern: {
        x: originX + hullBounds.startCol * cellPx,
        y: originY + (hullBounds.deckRow + hullProfile.deckHeightCells * 0.35) * cellPx,
      },
      rake: {
        x: originX + (hullBounds.endCol - hullProfile.bowRake * 0.85) * cellPx,
        y: originY + hullBounds.keelRow * cellPx,
      },
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getPixelCoordsFromEvent(e.clientX, e.clientY);
    if (rightTab === 'hull' && pt) {
      const handles = getMoldHandlesPx();
      for (const key of ['bow', 'deck', 'stern', 'rake'] as const) {
        if (Math.hypot(pt.px - handles[key].x, pt.py - handles[key].y) < 18) {
          setPointerAction({ type: 'mold', handle: key });
          e.currentTarget.setPointerCapture(e.pointerId);
          setStatusMessage(`Molding hull (${key})... drag to sculpt.`);
          return;
        }
      }
    }

    const coords = getGridCoordsFromEvent(e.clientX, e.clientY);
    if (!coords) return;
    const { gx, gy } = coords;
    const existing = findPartAtCell(gx, gy);

    if (toolMode === 'trash') {
      if (existing) {
        pushUndo(blueprint.parts);
        onChangeBlueprint({
          ...blueprint,
          parts: blueprint.parts.filter((p) => p.uid !== existing.uid),
        });
        if (selectedPartUid === existing.uid) setSelectedPartUid(null);
        setStatusMessage(`Removed ${PARTS_BY_ID[existing.partId]?.name ?? 'part'}.`);
      }
      setPointerAction({ type: 'erase' });
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (existing) {
      pushUndo(blueprint.parts);
      setSelectedPartUid(existing.uid);
      setPointerAction({
        type: 'move',
        partUid: existing.uid,
        offsetX: gx - existing.gx,
        offsetY: gy - existing.gy,
      });
      e.currentTarget.setPointerCapture(e.pointerId);
      setStatusMessage(`Selected ${PARTS_BY_ID[existing.partId]?.name ?? 'part'}. Drag to move or switch to Edit Part.`);
      return;
    }

    if (rightTab === 'hull') return;

    // Place part & start multi-part drag paint
    const created = placeNewPartAt(activePartId, gx, gy);
    if (created) {
      pushUndo(blueprint.parts);
      onChangeBlueprint({
        ...blueprint,
        parts: [...blueprint.parts, created],
      });
      setSelectedPartUid(created.uid);
      setStatusMessage(`${PARTS_BY_ID[activePartId]?.name ?? 'Part'} installed.`);
    }
    setPointerAction({
      type: 'paint',
      partId: activePartId,
      lastCellKey: `${gx},${gy}`,
    });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getPixelCoordsFromEvent(e.clientX, e.clientY);
    if (pointerAction?.type === 'mold' && pt) {
      const gridX = (pt.px - originX) / cellPx;
      const gridY = (pt.py - originY) / cellPx;

      if (pointerAction.handle === 'bow') {
        const nextLen = Math.max(6, Math.min(blueprint.gridCols - 1, (gridX - blueprint.gridCols * 0.5) * 2));
        updateHullProfile({ lengthCells: Math.round(nextLen * 10) / 10 });
      } else if (pointerAction.handle === 'deck') {
        const nextH = Math.max(1.1, Math.min(3.4, hullBounds.keelRow - gridY));
        updateHullProfile({ deckHeightCells: Math.round(nextH * 20) / 20 });
      } else if (pointerAction.handle === 'stern') {
        const taper = Math.max(0, Math.min(1.2, (gridX - hullBounds.startCol) * 0.6));
        updateHullProfile({ sternTaper: Math.round(taper * 20) / 20 });
      } else if (pointerAction.handle === 'rake') {
        const rake = Math.max(0, Math.min(1.6, hullBounds.endCol - gridX));
        updateHullProfile({ bowRake: Math.round(rake * 20) / 20 });
      }
      return;
    }

    const coords = getGridCoordsFromEvent(e.clientX, e.clientY);
    setHoverCell(coords);
    if (!coords || !pointerAction) return;
    const { gx, gy } = coords;

    if (pointerAction.type === 'erase') {
      const existing = findPartAtCell(gx, gy);
      if (existing) {
        onChangeBlueprint({
          ...blueprint,
          parts: blueprint.parts.filter((p) => p.uid !== existing.uid),
        });
        if (selectedPartUid === existing.uid) setSelectedPartUid(null);
      }
      return;
    }

    if (pointerAction.type === 'move') {
      const targetPart = blueprint.parts.find((p) => p.uid === pointerAction.partUid);
      const def = targetPart ? PARTS_BY_ID[targetPart.partId] : null;
      if (!targetPart || !def) return;
      const nx = Math.max(0, Math.min(blueprint.gridCols - def.width, gx - pointerAction.offsetX));
      const ny = Math.max(0, Math.min(blueprint.gridRows - def.height, gy - pointerAction.offsetY));
      if ((nx !== targetPart.gx || ny !== targetPart.gy) && canPlaceAt(def, nx, ny, targetPart.uid)) {
        onChangeBlueprint({
          ...blueprint,
          parts: blueprint.parts.map((p) =>
            p.uid === targetPart.uid ? { ...p, gx: nx, gy: ny } : p,
          ),
        });
      }
      return;
    }

    if (pointerAction.type === 'paint') {
      const key = `${gx},${gy}`;
      if (key === pointerAction.lastCellKey) return;
      const created = placeNewPartAt(pointerAction.partId, gx, gy);
      if (created) {
        onChangeBlueprint({
          ...blueprint,
          parts: [...blueprint.parts, created],
        });
        setSelectedPartUid(created.uid);
        setStatusMessage(`${PARTS_BY_ID[pointerAction.partId]?.name ?? 'Part'} installed.`);
      }
      setPointerAction({ ...pointerAction, lastCellKey: key });
    }
  };

  const handleCanvasPointerUp = () => {
    setPointerAction(null);
  };

  const handleCanvasDragOver = (e: React.DragEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const coords = getGridCoordsFromEvent(e.clientX, e.clientY);
    setHoverCell(coords);
  };

  const handleCanvasDrop = (e: React.DragEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const droppedPartId = e.dataTransfer.getData('text/plain') || catalogDragPartId;
    const coords = getGridCoordsFromEvent(e.clientX, e.clientY);
    setCatalogDragPartId(null);
    if (!droppedPartId || !coords) return;

    setActivePartId(droppedPartId);
    setToolMode('place');
    const created = placeNewPartAt(droppedPartId, coords.gx, coords.gy);
    if (created) {
      pushUndo(blueprint.parts);
      onChangeBlueprint({
        ...blueprint,
        parts: [...blueprint.parts, created],
      });
      setSelectedPartUid(created.uid);
      setStatusMessage(`${PARTS_BY_ID[droppedPartId]?.name ?? 'Part'} installed.`);
    }
  };

  const duplicateSelectedPart = () => {
    if (!selectedPlacedPart || !selectedPartDef) return;
    const candidates: [number, number][] = [
      [selectedPlacedPart.gx + selectedPartDef.width, selectedPlacedPart.gy],
      [selectedPlacedPart.gx - selectedPartDef.width, selectedPlacedPart.gy],
      [selectedPlacedPart.gx, selectedPlacedPart.gy - 1],
      [selectedPlacedPart.gx, selectedPlacedPart.gy + 1],
      ...greenSnapSlots.map((s) => [s.gx, s.gy] as [number, number]),
    ];
    for (const [cx, cy] of candidates) {
      if (canPlaceAt(selectedPartDef, cx, cy)) {
        pushUndo(blueprint.parts);
        const clone: PlacedPart = {
          ...selectedPlacedPart,
          uid: `part_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          gx: cx,
          gy: cy,
          custom: { ...selectedPlacedPart.custom },
        };
        onChangeBlueprint({ ...blueprint, parts: [...blueprint.parts, clone] });
        setSelectedPartUid(clone.uid);
        setStatusMessage(`Duplicated ${selectedPartDef.name}.`);
        return;
      }
    }
  };

  const updateSelectedPartCustom = (patch: Partial<PartCustomization>) => {
    if (!selectedPlacedPart) return;
    onChangeBlueprint({
      ...blueprint,
      parts: blueprint.parts.map((p) =>
        p.uid === selectedPlacedPart.uid
          ? { ...p, custom: { ...p.custom, ...patch } }
          : p,
      ),
    });
  };

  const toggleFlipSelectedPart = () => {
    if (!selectedPlacedPart) return;
    pushUndo(blueprint.parts);
    onChangeBlueprint({
      ...blueprint,
      parts: blueprint.parts.map((p) =>
        p.uid === selectedPlacedPart.uid ? { ...p, flipped: !p.flipped } : p,
      ),
    });
    setStatusMessage('Flipped slope orientation.');
  };

  const deleteSelectedPart = () => {
    if (!selectedPlacedPart) return;
    pushUndo(blueprint.parts);
    onChangeBlueprint({
      ...blueprint,
      parts: blueprint.parts.filter((p) => p.uid !== selectedPlacedPart.uid),
    });
    setSelectedPartUid(null);
    setStatusMessage('Part removed.');
  };

  const handleSwitchClass = (nextClass: VesselClass) => {
    pushUndo(blueprint.parts);
    const dims = CLASS_DIMENSIONS[nextClass];
    const trimmedParts = blueprint.parts.filter((p) => {
      const def = PARTS_BY_ID[p.partId];
      if (!def) return false;
      return p.gx + def.width <= dims.cols && p.gy + def.height <= dims.rows;
    });
    onChangeBlueprint({
      ...blueprint,
      vesselClass: nextClass,
      gridCols: dims.cols,
      gridRows: dims.rows,
      hullProfile: getDefaultHullProfile(nextClass, blueprint.hullColor),
      parts: trimmedParts,
    });
    setPanOffsetCells(0);
  };

  const handleLoadDefaultHull = (vc: VesselClass) => {
    const starter = STARTER_VESSELS.find((v) => v.vesselClass === vc);
    if (!starter) return;
    pushUndo(blueprint.parts);
    onChangeBlueprint({
      ...blueprint,
      vesselClass: starter.vesselClass,
      gridCols: starter.gridCols,
      gridRows: starter.gridRows,
      hullColor: starter.hullColor,
      accentColor: starter.accentColor,
      hullProfile: starter.hullProfile ? { ...starter.hullProfile } : getHullProfile(starter),
      parts: starter.parts.map((p) => ({
        ...p,
        uid: `${p.uid}_${Date.now()}`,
        custom: { ...p.custom },
      })),
    });
    setSelectedPartUid(null);
    setStatusMessage(`Loaded default ${vc} configuration.`);
  };

  // Render Drydock Hangar + Floating Ship + Green Snap Slots
  useEffect(() => {
    let rafId = 0;

    const renderDrydock = (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const t = now * 0.001;
      const w = canvas.width;
      const h = canvas.height;
      const waterY = originY + stats.waterlineRow * cellPx;

      // 1. Industrial Harbor Hangar Backdrop
      const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      bgGrad.addColorStop(0, '#131C26');
      bgGrad.addColorStop(0.55, '#1F2C38');
      bgGrad.addColorStop(1, '#12212E');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Soft overhead drydock spotlight cones
      for (let lx = w * 0.25; lx <= w * 0.76; lx += w * 0.25) {
        const coneGrad = ctx.createLinearGradient(lx, 0, lx, waterY);
        coneGrad.addColorStop(0, 'rgba(226, 232, 240, 0.06)');
        coneGrad.addColorStop(1, 'rgba(226, 232, 240, 0)');
        ctx.fillStyle = coneGrad;
        ctx.beginPath();
        ctx.moveTo(lx - 24, 0);
        ctx.lineTo(lx + 24, 0);
        ctx.lineTo(lx + 110, waterY);
        ctx.lineTo(lx - 110, waterY);
        ctx.closePath();
        ctx.fill();
      }

      // Vertical hangar steel I-beam columns & cross-bracing
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.48)';
      ctx.lineWidth = 5;
      for (let x = 20; x < w; x += 72) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, waterY);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 2, 0);
        ctx.lineTo(x + 2, waterY);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, 12);
        ctx.lineTo(x + 72, 68);
        ctx.moveTo(x + 72, 12);
        ctx.lineTo(x, 68);
        ctx.stroke();
        ctx.lineWidth = 5;
      }

      // Overhead yellow/black hazard gantry beam
      const beamY = Math.max(12, Math.min(44, originY * 0.42));
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, beamY, w, 12);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, beamY + 1, w, 10);
      ctx.clip();
      ctx.fillStyle = '#D97706';
      for (let x = -20; x < w + 20; x += 24) {
        ctx.beginPath();
        ctx.moveTo(x, beamY);
        ctx.lineTo(x + 12, beamY);
        ctx.lineTo(x + 4, beamY + 12);
        ctx.lineTo(x - 8, beamY + 12);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // Subtle drafting grid inside build area
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      for (let c = 0; c <= blueprint.gridCols; c++) {
        ctx.beginPath();
        ctx.moveTo(originX + c * cellPx, originY);
        ctx.lineTo(originX + c * cellPx, originY + blueprint.gridRows * cellPx);
        ctx.stroke();
      }
      for (let r = 0; r <= blueprint.gridRows; r++) {
        ctx.beginPath();
        ctx.moveTo(originX, originY + r * cellPx);
        ctx.lineTo(originX + blueprint.gridCols * cellPx, originY + r * cellPx);
        ctx.stroke();
      }

      // 2. Molded Ship Hull + Deck Parts Floating in Drydock
      const bobY = Math.sin(t * 1.4) * 1.6;
      const trimRad = (-stats.trimDeg * Math.PI) / 180 * 0.45;

      ctx.save();
      const pivotX = originX + stats.centerOfBuoyancy.x * cellPx;
      const pivotY = originY + stats.centerOfBuoyancy.y * cellPx;
      ctx.translate(pivotX, pivotY + bobY);
      ctx.rotate(trimRad);
      ctx.translate(-pivotX, -pivotY);

      // Draw continuous molded hull first
      drawMoldedHull(ctx, blueprint, originX, originY, cellPx, 1);

      const hoveredPart = hoverCell ? findPartAtCell(hoverCell.gx, hoverCell.gy) : null;

      const orderedParts = [...blueprint.parts].sort((a, b) => {
        const sa = PARTS_BY_ID[a.partId]?.shape;
        const sb = PARTS_BY_ID[b.partId]?.shape;
        const ra = sa && isRunwayShape(sa) ? 0 : 1;
        const rb = sb && isRunwayShape(sb) ? 0 : 1;
        return ra - rb;
      });

      for (const part of orderedParts) {
        drawPlacedPart(ctx, part, originX, originY, {
          cellPx,
          hullColor: blueprint.hullColor,
          accentColor: blueprint.accentColor,
          isSelected: part.uid === selectedPartUid,
          isHovered: hoveredPart?.uid === part.uid,
          aimAngleRad: ((-12 - part.custom.elevationBiasDeg) * Math.PI) / 180,
          timeSec: t,
        });
      }

      // Draw interactive Hull Mold Drag Handles when on HULL tab
      if (rightTab === 'hull') {
        const handles = getMoldHandlesPx();
        const drawHandle = (hx: number, hy: number, label: string) => {
          ctx.fillStyle = '#F59E0B';
          ctx.strokeStyle = '#09111B';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(hx, hy, 7.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#F8FAFC';
          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.fillText(label, hx + 10, hy + 3);
        };
        drawHandle(handles.bow.x, handles.bow.y, 'LENGTH');
        drawHandle(handles.deck.x, handles.deck.y, 'HEIGHT');
        drawHandle(handles.stern.x, handles.stern.y, 'STERN');
        drawHandle(handles.rake.x, handles.rake.y, 'BOW RAKE');
      }
      ctx.restore();

      // 3. Green Snap Slots (just like the reference screenshot!)
      if (toolMode === 'place' || catalogDragPartId) {
        const activeId = catalogDragPartId ?? activePartId;
        const activeDef = PARTS_BY_ID[activeId];
        if (activeDef) {
          for (const slot of greenSnapSlots) {
            const sx = originX + slot.gx * cellPx;
            const sy = originY + slot.gy * cellPx;
            const sw = activeDef.width * cellPx;
            const sh = activeDef.height * cellPx;

            const isHoveredSlot =
              hoverCell &&
              hoverCell.gx >= slot.gx &&
              hoverCell.gx < slot.gx + activeDef.width &&
              hoverCell.gy >= slot.gy &&
              hoverCell.gy < slot.gy + activeDef.height;

            ctx.fillStyle = isHoveredSlot
              ? 'rgba(74, 222, 128, 0.36)'
              : 'rgba(34, 197, 94, 0.19)';
            ctx.strokeStyle = isHoveredSlot ? '#86EFAC' : 'rgba(74, 222, 128, 0.65)';
            ctx.lineWidth = isHoveredSlot ? 2 : 1.2;
            ctx.fillRect(sx + 1, sy + 1, sw - 2, sh - 2);
            ctx.strokeRect(sx + 1, sy + 1, sw - 2, sh - 2);

            if (isHoveredSlot && !hoveredPart) {
              ctx.save();
              ctx.globalAlpha = 0.72;
              drawPlacedPart(
                ctx,
                {
                  uid: 'snap_preview',
                  partId: activeDef.id,
                  gx: slot.gx,
                  gy: slot.gy,
                  custom: { ...DEFAULT_PART_CUSTOMIZATION, paintColor: blueprint.hullColor },
                },
                originX,
                originY,
                { cellPx, hullColor: blueprint.hullColor, accentColor: blueprint.accentColor, timeSec: t },
              );
              ctx.restore();
            }
          }

          // Freehand ghost preview when hovering outside predefined snap slots
          if (hoverCell && !hoveredPart && !pointerAction) {
            const alreadyInSnap = greenSnapSlots.some(
              (s) =>
                hoverCell.gx >= s.gx &&
                hoverCell.gx < s.gx + activeDef.width &&
                hoverCell.gy >= s.gy &&
                hoverCell.gy < s.gy + activeDef.height,
            );
            if (!alreadyInSnap) {
              let gx = hoverCell.gx;
              if (gx + activeDef.width > blueprint.gridCols) {
                gx = blueprint.gridCols - activeDef.width;
              }
              const valid = canPlaceAt(activeDef, gx, hoverCell.gy);
              ctx.fillStyle = valid ? 'rgba(74, 222, 128, 0.22)' : 'rgba(239, 68, 68, 0.28)';
              ctx.strokeStyle = valid ? '#4ADE80' : '#EF4444';
              ctx.lineWidth = 1.5;
              ctx.fillRect(
                originX + gx * cellPx,
                originY + hoverCell.gy * cellPx,
                activeDef.width * cellPx,
                activeDef.height * cellPx,
              );
              ctx.strokeRect(
                originX + gx * cellPx,
                originY + hoverCell.gy * cellPx,
                activeDef.width * cellPx,
                activeDef.height * cellPx,
              );
            }
          }
        }
      }

      // 4. Drydock Harbor Water Foreground Overlay (translucent blue water, shimmer ripples, crisp waterline)
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let px = 0; px <= w; px += 12) {
        const wave = Math.sin(px * 0.025 - t * 1.9) * 2.2;
        ctx.lineTo(px, waterY + wave);
      }
      ctx.lineTo(w, h);
      ctx.closePath();

      const waterGrad = ctx.createLinearGradient(0, waterY, 0, h);
      waterGrad.addColorStop(0, 'rgba(28, 92, 130, 0.58)');
      waterGrad.addColorStop(0.28, 'rgba(20, 70, 102, 0.78)');
      waterGrad.addColorStop(1, 'rgba(8, 30, 48, 0.94)');
      ctx.fillStyle = waterGrad;
      ctx.fill();

      // Mirrored hull silhouette shadow & shimmering surface light bands
      ctx.save();
      ctx.clip();
      const hullSpanPx = (hullBounds.endCol - hullBounds.startCol) * cellPx;
      const hullLeftPx = originX + hullBounds.startCol * cellPx;
      for (let band = 0; band < 7; band++) {
        const by = waterY + 6 + band * 11;
        const sway = Math.sin(t * 2.2 + band * 1.1) * 8;
        ctx.fillStyle = band % 2 === 0 ? 'rgba(4, 14, 26, 0.24)' : 'rgba(125, 211, 252, 0.06)';
        ctx.fillRect(hullLeftPx + sway - band * 4, by, hullSpanPx + band * 8, 4);
      }
      ctx.restore();

      // White foam waterline highlight
      ctx.beginPath();
      for (let px = 0; px <= w; px += 12) {
        const wave = Math.sin(px * 0.025 - t * 1.9) * 2.2;
        if (px === 0) ctx.moveTo(px, waterY + wave);
        else ctx.lineTo(px, waterY + wave);
      }
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.58)';
      ctx.lineWidth = 2;
      ctx.stroke();

      rafId = requestAnimationFrame(renderDrydock);
    };

    rafId = requestAnimationFrame(renderDrydock);
    return () => cancelAnimationFrame(rafId);
  }, [
    blueprint,
    drydockSize.width,
    drydockSize.height,
    cellPx,
    originX,
    originY,
    rightTab,
    hoverCell,
    toolMode,
    activePartId,
    catalogDragPartId,
    pointerAction,
    selectedPartUid,
    greenSnapSlots,
    stats.waterlineRow,
    stats.trimDeg,
    stats.centerOfBuoyancy.x,
    stats.centerOfBuoyancy.y,
  ]);

  return (
    <div className="flex flex-col sm:flex-row h-[calc(100vh-65px)] overflow-hidden bg-[#0D1622]">
      {/* LEFT (56-58%): Drydock Ship Viewport & Bottom Toolbar */}
      <section className="h-[46vh] sm:h-auto sm:w-[56%] md:w-[58%] flex flex-col min-h-0 min-w-0 border-b sm:border-b-0 sm:border-r border-slate-800 bg-[#0A131E]">
        {/* Top Drydock Controls Strip */}
        <div className="px-4 py-2.5 border-b border-slate-800 bg-[#0E1826] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <select
              aria-label="Load Vessel Blueprint"
              value={blueprint.id}
              onChange={(e) => {
                onSelectBlueprint(e.target.value);
                setSelectedPartUid(null);
                setUndoStack([]);
              }}
              className="bg-[#132032] border border-slate-700 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-100 max-w-[205px]"
            >
              {allVessels.some((v) => !v.isStarter) && (
                <optgroup label="Saved Ships">
                  {allVessels
                    .filter((v) => !v.isStarter)
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        ★ {v.name} ({v.vesselClass})
                      </option>
                    ))}
                </optgroup>
              )}
              <optgroup label="Starter Hulls">
                {allVessels
                  .filter((v) => v.isStarter)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.vesselClass})
                    </option>
                  ))}
              </optgroup>
            </select>

            <input
              type="text"
              aria-label="Vessel Name"
              value={blueprint.name}
              onChange={(e) => onChangeBlueprint({ ...blueprint, name: e.target.value })}
              className="bg-[#132032] border border-slate-700 rounded-md px-2.5 py-1.5 text-xs font-semibold text-slate-100 w-36 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setShowStatsOverlay((s) => !s)}
              title="Toggle ship stats overlay"
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors ${
                showStatsOverlay
                  ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                  : 'bg-[#132032] border-slate-700 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Specs
            </button>
            <button
              onClick={() => setPanOffsetCells((p) => Math.max(-4, p - 1))}
              title="Pan view left"
              className="p-1.5 rounded-md border border-slate-700 bg-[#132032] hover:bg-slate-800 text-slate-200"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => setPanOffsetCells((p) => Math.min(4, p + 1))}
              title="Pan view right"
              className="p-1.5 rounded-md border border-slate-700 bg-[#132032] hover:bg-slate-800 text-slate-200"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Floating Ship Canvas (Fills Drydock Room Edge-to-Edge) */}
        <div
          ref={drydockContainerRef}
          className="flex-1 min-h-0 relative overflow-hidden bg-[#09121C]"
        >
          <canvas
            ref={canvasRef}
            width={canvasWidth}
            height={canvasHeight}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            onPointerLeave={() => setHoverCell(null)}
            onDragOver={handleCanvasDragOver}
            onDrop={handleCanvasDrop}
            className="w-full h-full block cursor-crosshair touch-none"
          />

          {/* Compact Floating Specs Overlay when toggled */}
          {showStatsOverlay && (
            <div className="absolute top-5 left-5 rounded-lg border border-slate-700 bg-[#0D1726]/92 backdrop-blur-sm p-3 text-xs font-mono tabular-nums space-y-1.5 shadow-xl">
              <div className="text-slate-100 font-semibold font-sans">
                {blueprint.name} · <span className="capitalize text-amber-400">{blueprint.vesselClass}</span>
              </div>
              <div className="text-slate-300">
                Mass {stats.totalMassTons}t · Buoyancy {stats.buoyancyRatio.toFixed(2)}×
              </div>
              <div className="text-slate-300">
                Speed {stats.maxSpeedKnots} kts · Trim {stats.trimDeg}° · {stats.totalHp} HP
              </div>
            </div>
          )}

          {stats.warnings.length > 0 && (
            <div className="absolute bottom-5 left-5 right-5 rounded-md border border-amber-500/40 bg-[#1B160C]/90 px-3 py-1.5 text-xs text-amber-200 flex items-center gap-2 pointer-events-none">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate">{stats.warnings[0]}</span>
            </div>
          )}
        </div>

        {/* Bottom Drydock Toolbar (Clear · Trash · Default · Undo) */}
        <div className="px-4 py-3 border-t border-slate-800 bg-[#0E1826] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                pushUndo(blueprint.parts);
                onChangeBlueprint({ ...blueprint, parts: [] });
                setSelectedPartUid(null);
                setStatusMessage('Cleared all parts from hull.');
              }}
              className="flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-700 bg-[#142030] hover:bg-slate-800 text-xs font-semibold text-slate-200 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              CLEAR
            </button>

            <button
              onClick={() => setToolMode((m) => (m === 'trash' ? 'place' : 'trash'))}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-md border text-xs font-semibold transition-colors ${
                toolMode === 'trash'
                  ? 'bg-red-600 border-red-500 text-white'
                  : 'border-slate-700 bg-[#142030] hover:bg-slate-800 text-slate-200'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              TRASH
            </button>

            <button
              onClick={() => handleLoadDefaultHull(blueprint.vesselClass)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-700 bg-[#142030] hover:bg-slate-800 text-xs font-semibold text-slate-200 transition-colors"
            >
              <Grid className="w-3.5 h-3.5" />
              DEFAULT
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              className="flex items-center gap-1.5 px-3 py-2 rounded-md border border-amber-500/40 bg-[#142030] hover:bg-slate-800 disabled:opacity-40 text-xs font-semibold text-amber-300 transition-colors"
            >
              <Undo2 className="w-3.5 h-3.5" />
              UNDO
            </button>

            <button
              onClick={onOpenLoadModal}
              className="flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-700 bg-[#142030] hover:bg-slate-800 text-xs font-semibold text-sky-300 transition-colors"
              title="Load a saved vessel or template"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              LOAD
            </button>

            <button
              onClick={() => onSaveBlueprint(blueprint, false)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-bold transition-colors ${
                justSaved
                  ? 'bg-emerald-600 text-white'
                  : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
              }`}
            >
              {justSaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
              {justSaved ? 'SAVED' : hasUnsavedChanges ? 'SAVE*' : 'SAVE'}
            </button>
          </div>
        </div>
      </section>

      {/* RIGHT (42-44%): HULL | SHIP | PARTS | EDIT PART Panel */}
      <aside className="flex-1 sm:flex-none sm:w-[44%] md:w-[42%] flex flex-col min-h-0 min-w-0 bg-[#121D2B] overflow-hidden">
        {/* Top 4-Tab Switcher */}
        <div className="grid grid-cols-4 shrink-0 border-b border-slate-800 bg-[#0D1622] p-1.5 gap-1">
          {(
            [
              { id: 'hull', label: 'HULL' },
              { id: 'ship', label: 'SHIP' },
              { id: 'parts', label: 'PARTS' },
              { id: 'customize', label: 'EDIT PART' },
            ] as { id: RightPanelTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setRightTab(t.id)}
              className={`py-2 px-2 rounded text-xs font-display font-semibold tracking-wider transition-colors whitespace-nowrap ${
                rightTab === t.id
                  ? 'bg-[#B7CA79] text-slate-950'
                  : 'bg-[#172436] text-slate-300 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab Content Area */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          {rightTab === 'parts' && (
            <>
              {/* Color Legend Strip */}
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300 px-1 pb-1">
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 bg-red-500 inline-block" /> Armament
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 bg-sky-400 inline-block" /> Engines
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 bg-amber-400 inline-block" /> Aviation
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 bg-green-500 inline-block" /> Structure
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 bg-purple-500 inline-block" /> Subsurface
                </span>
              </div>

              {/* Collapsible Part Category Accordions */}
              {ACCORDION_GROUPS.map((group) => {
                const items = PARTS_CATALOG.filter((p) => p.category === group.id);
                const isOpen = openGroups[group.id];
                return (
                  <div
                    key={group.id}
                    className="rounded-lg border border-slate-800 bg-[#0E1724] overflow-hidden"
                  >
                    <button
                      onClick={() =>
                        setOpenGroups((prev) => ({ ...prev, [group.id]: !prev[group.id] }))
                      }
                      className="w-full px-3 py-2.5 flex items-center justify-between gap-3 bg-[#152233] hover:bg-[#19283D] transition-colors text-left"
                    >
                      <div>
                        <div className="font-display text-sm font-bold tracking-wider text-slate-100">
                          {group.title}
                        </div>
                        <div className="text-[11px] text-slate-400">{group.subtitle}</div>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-400 shrink-0 font-mono">
                        <span>{items.length} types</span>
                        {isOpen ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="p-2.5 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2">
                        {items.map((part) => {
                          const isSelected = toolMode === 'place' && activePartId === part.id;
                          const topBarColor = getCategoryAccent(part.category);
                          return (
                            <div
                              key={part.id}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData('text/plain', part.id);
                                e.dataTransfer.effectAllowed = 'copy';
                                setCatalogDragPartId(part.id);
                                setActivePartId(part.id);
                                setToolMode('place');
                              }}
                              onDragEnd={() => {
                                setCatalogDragPartId(null);
                                setHoverCell(null);
                              }}
                              onClick={() => {
                                setActivePartId(part.id);
                                setToolMode('place');
                                setStatusMessage(
                                  `${part.name} selected. Click or drag green slots on ship.`,
                                );
                              }}
                              style={{ borderTopColor: topBarColor, borderTopWidth: 3 }}
                              className={`rounded border p-2 cursor-grab active:cursor-grabbing transition-all flex flex-col justify-between gap-1.5 select-none ${
                                isSelected
                                  ? 'bg-[#1F3147] border-green-400 ring-1 ring-green-400/60'
                                  : 'bg-[#121D2D] border-slate-700/80 hover:border-slate-500'
                              }`}
                            >
                              <PartCardCanvas
                                part={part}
                                hullColor={blueprint.hullColor}
                                accentColor={blueprint.accentColor}
                              />
                              <div className="text-[11px] font-semibold text-slate-100 leading-tight line-clamp-2">
                                {part.name}
                              </div>
                              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums">
                                <span>{part.massTons}t</span>
                                <span>
                                  {part.weapon
                                    ? `${part.weapon.caliberMm}mm`
                                    : part.thrustKn > 0
                                      ? `${part.thrustKn}kN`
                                      : `${part.width}×${part.height}`}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}

          {rightTab === 'hull' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-800 bg-[#0E1724] p-4 space-y-3">
                <h3 className="font-display text-base font-semibold tracking-wide text-slate-100">
                  Mold Hull Geometry
                </h3>
                <p className="text-[11px] text-slate-400">
                  Drag the amber handles on the ship or use the sculpting sliders below to mold your hull shape.
                </p>

                <div className="space-y-2.5 text-xs">
                  <label className="block space-y-1">
                    <div className="flex justify-between text-slate-300">
                      <span>Hull Length</span>
                      <span className="font-mono text-amber-400 tabular-nums">
                        {Math.round(hullProfile.lengthCells * 6)} m
                      </span>
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={blueprint.gridCols - 1}
                      step={0.5}
                      value={hullProfile.lengthCells}
                      onChange={(e) => updateHullProfile({ lengthCells: Number(e.target.value) })}
                      className="w-full accent-amber-500"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-slate-300">
                      <span>Deck Freeboard Height</span>
                      <span className="font-mono text-amber-400 tabular-nums">
                        {(hullProfile.deckHeightCells * 6).toFixed(1)} m
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1.1}
                      max={3.3}
                      step={0.1}
                      value={hullProfile.deckHeightCells}
                      onChange={(e) => updateHullProfile({ deckHeightCells: Number(e.target.value) })}
                      className="w-full accent-amber-500"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-slate-300">
                      <span>Bow Rake Angle</span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {hullProfile.bowRake.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.6}
                      step={0.05}
                      value={hullProfile.bowRake}
                      onChange={(e) => updateHullProfile({ bowRake: Number(e.target.value) })}
                      className="w-full accent-sky-500"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-slate-300">
                      <span>Bow Fullness / Bluntness</span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {Math.round(hullProfile.bowFullness * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={1.0}
                      step={0.05}
                      value={hullProfile.bowFullness}
                      onChange={(e) => updateHullProfile({ bowFullness: Number(e.target.value) })}
                      className="w-full accent-sky-500"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-slate-300">
                      <span>Stern Taper</span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {hullProfile.sternTaper.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.2}
                      step={0.05}
                      value={hullProfile.sternTaper}
                      onChange={(e) => updateHullProfile({ sternTaper: Number(e.target.value) })}
                      className="w-full accent-sky-500"
                    />
                  </label>
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#0E1724] p-4 space-y-3">
                <h3 className="font-display text-base font-semibold tracking-wide text-slate-100">
                  Vessel Class &amp; Paint
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  {(['patrol', 'warship', 'submarine', 'carrier'] as VesselClass[]).map((vc) => (
                    <button
                      key={vc}
                      onClick={() => handleSwitchClass(vc)}
                      className={`p-2.5 rounded-lg border text-left transition-colors ${
                        blueprint.vesselClass === vc
                          ? 'bg-amber-500/15 border-amber-500 text-slate-100'
                          : 'bg-[#132032] border-slate-700 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <div className="text-xs font-semibold capitalize">{CLASS_DIMENSIONS[vc].label}</div>
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <label className="flex items-center justify-between bg-[#132032] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200">
                    <span>Upper Steel</span>
                    <input
                      type="color"
                      value={hullProfile.upperColor}
                      onChange={(e) => updateHullProfile({ upperColor: e.target.value })}
                      className="w-7 h-6 bg-transparent border-0 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between bg-[#132032] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200">
                    <span>Lower Boot</span>
                    <input
                      type="color"
                      value={hullProfile.lowerColor}
                      onChange={(e) => updateHullProfile({ lowerColor: e.target.value })}
                      className="w-7 h-6 bg-transparent border-0 cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {rightTab === 'ship' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-800 bg-[#0E1724] p-4 space-y-3">
                <h3 className="font-display text-base font-semibold tracking-wide text-slate-100 flex items-center gap-2">
                  <Waves className="w-4 h-4 text-sky-400" />
                  Hydrostatic &amp; Combat Specs
                </h3>
                <div className="grid grid-cols-2 gap-2.5 text-xs font-mono tabular-nums">
                  <div className="bg-[#132032] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 text-[11px]">Displacement</div>
                    <div className="text-slate-100 font-semibold text-sm mt-0.5">
                      {stats.totalMassTons} t
                    </div>
                  </div>
                  <div className="bg-[#132032] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 text-[11px]">Buoyancy Margin</div>
                    <div
                      className={`font-semibold text-sm mt-0.5 ${
                        stats.buoyancyRatio >= 1.05 ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {stats.buoyancyRatio.toFixed(2)}× ({stats.totalBuoyancyTons} t)
                    </div>
                  </div>
                  <div className="bg-[#132032] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 text-[11px]">Max Speed</div>
                    <div className="text-sky-400 font-semibold text-sm mt-0.5">
                      {stats.maxSpeedKnots} kts
                    </div>
                  </div>
                  <div className="bg-[#132032] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 text-[11px]">Static Trim</div>
                    <div className="text-slate-100 font-semibold text-sm mt-0.5">
                      {stats.trimDeg > 0 ? `+${stats.trimDeg}° bow up` : `${stats.trimDeg}°`}
                    </div>
                  </div>
                  <div className="bg-[#132032] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 text-[11px]">Power Output</div>
                    <div className="text-slate-100 font-semibold text-sm mt-0.5">
                      {stats.powerGeneratedMw} / {stats.powerConsumedMw} MW
                    </div>
                  </div>
                  <div className="bg-[#132032] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 text-[11px]">Integrity · Armor</div>
                    <div className="text-slate-100 font-semibold text-sm mt-0.5">
                      {stats.totalHp} HP · {stats.avgArmorMm}mm
                    </div>
                  </div>
                  <div className="bg-[#132032] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 text-[11px]">Radar / Sonar</div>
                    <div className="text-slate-100 font-semibold text-sm mt-0.5">
                      {stats.radarRangeKm} km / {stats.sonarRangeKm} km
                    </div>
                  </div>
                  <div className="bg-[#132032] border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400 text-[11px]">Firepower · Air</div>
                    <div className="text-amber-400 font-semibold text-sm mt-0.5">
                      {stats.firepowerRating} · {stats.aircraftCapacity} planes
                    </div>
                  </div>
                  <div className="bg-[#132032] border border-slate-800 rounded-lg p-3 col-span-2">
                    <div className="text-slate-400 text-[11px]">Damage Control · Repair Kits</div>
                    <div className="text-emerald-400 font-semibold text-sm mt-0.5">
                      {stats.repairKits} Kits carried (1 emergency + lockers)
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {rightTab === 'customize' && (
            <div className="space-y-3">
              {selectedPlacedPart && selectedPartDef ? (
                <div className="rounded-lg border border-slate-700 bg-[#0E1724] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-100">
                        {selectedPartDef.name}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">{selectedPartDef.description}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {selectedPartDef.shape.startsWith('slant_') && (
                        <button
                          onClick={toggleFlipSelectedPart}
                          title="Flip slant direction"
                          className="p-1.5 rounded bg-[#152233] hover:bg-slate-700 text-amber-400"
                        >
                          <FlipHorizontal className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        onClick={duplicateSelectedPart}
                        title="Duplicate part onto hull"
                        className="p-1.5 rounded bg-[#152233] hover:bg-slate-700 text-sky-400"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        onClick={deleteSelectedPart}
                        title="Remove part"
                        className="p-1.5 rounded bg-[#152233] hover:bg-red-500/20 text-red-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <label className="block space-y-1 text-xs">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5" /> Armor Material
                    </span>
                    <select
                      value={selectedPlacedPart.custom.armorMaterial}
                      onChange={(e) =>
                        updateSelectedPartCustom({
                          armorMaterial: e.target.value as ArmorMaterial,
                        })
                      }
                      className="w-full bg-[#132032] border border-slate-700 rounded-md px-2.5 py-1.5 text-slate-100"
                    >
                      {Object.entries(ARMOR_MATERIAL_MULTIPLIERS).map(([key, val]) => (
                        <option key={key} value={key}>
                          {val.label} ({Math.round(val.armorMult * 100)}% armor)
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1 text-xs">
                    <div className="flex justify-between text-slate-400">
                      <span>Extra Armor Plating</span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        +{selectedPlacedPart.custom.armorBoostMm} mm
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={120}
                      step={10}
                      value={selectedPlacedPart.custom.armorBoostMm}
                      onChange={(e) =>
                        updateSelectedPartCustom({ armorBoostMm: Number(e.target.value) })
                      }
                      className="w-full accent-amber-500"
                    />
                  </label>

                  <label className="flex items-center justify-between text-xs text-slate-300">
                    <span>Part Paint Color</span>
                    <input
                      type="color"
                      value={selectedPlacedPart.custom.paintColor}
                      onChange={(e) =>
                        updateSelectedPartCustom({ paintColor: e.target.value })
                      }
                      className="w-7 h-6 bg-transparent border-0 cursor-pointer"
                    />
                  </label>

                  {selectedPartDef.thrustKn > 0 && (
                    <label className="block space-y-1 text-xs pt-2 border-t border-slate-800">
                      <div className="flex justify-between text-slate-400">
                        <span className="flex items-center gap-1">
                          <Zap className="w-3.5 h-3.5 text-sky-400" /> Engine Output
                        </span>
                        <span className="font-mono text-sky-400 tabular-nums">
                          {selectedPlacedPart.custom.overclockPercent}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={80}
                        max={125}
                        step={5}
                        value={selectedPlacedPart.custom.overclockPercent}
                        onChange={(e) =>
                          updateSelectedPartCustom({
                            overclockPercent: Number(e.target.value),
                          })
                        }
                        className="w-full accent-sky-500"
                      />
                    </label>
                  )}

                  {selectedPartDef.weapon && (
                    <div className="space-y-2.5 pt-2 border-t border-slate-800">
                      <div className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
                        {selectedPartDef.weapon.kind === 'hangar_bay' ? (
                          <Plane className="w-3.5 h-3.5" />
                        ) : (
                          <Crosshair className="w-3.5 h-3.5" />
                        )}
                        Weapon Customization
                      </div>

                      <label className="block space-y-1 text-xs">
                        <span className="text-slate-400">Munition Type</span>
                        <select
                          value={selectedPlacedPart.custom.ammoType}
                          onChange={(e) =>
                            updateSelectedPartCustom({
                              ammoType: e.target.value as AmmoType,
                            })
                          }
                          className="w-full bg-[#132032] border border-slate-700 rounded-md px-2.5 py-1.5 text-slate-100"
                        >
                          <option value="standard_ap">Armor-Piercing (High Penetration)</option>
                          <option value="high_explosive">High Explosive (Wide Splash)</option>
                          <option value="incendiary">Incendiary (Deck Fire)</option>
                          <option value="homing">Guided / Acoustic Homing</option>
                        </select>
                      </label>

                      <label className="block space-y-1 text-xs">
                        <div className="flex justify-between text-slate-400">
                          <span>Barrel Elevation Bias</span>
                          <span className="font-mono text-slate-200 tabular-nums">
                            {selectedPlacedPart.custom.elevationBiasDeg}°
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-10}
                          max={25}
                          step={1}
                          value={selectedPlacedPart.custom.elevationBiasDeg}
                          onChange={(e) =>
                            updateSelectedPartCustom({
                              elevationBiasDeg: Number(e.target.value),
                            })
                          }
                          className="w-full accent-amber-500"
                        />
                      </label>

                      <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                        <span>AI Auto-Fire Control</span>
                        <input
                          type="checkbox"
                          checked={selectedPlacedPart.custom.autoFire}
                          onChange={(e) =>
                            updateSelectedPartCustom({ autoFire: e.target.checked })
                          }
                          className="accent-amber-500"
                        />
                      </label>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-slate-800 bg-[#0E1724] p-4 text-xs text-slate-400 flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    Click any installed part on your ship in the drydock to customize its armor, paint, munitions, or engine tuning.
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Bottom Status & Go To Battle CTA (matching reference screenshot) */}
        <div className="border-t border-slate-800 bg-[#182434] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-300 truncate">{statusMessage}</span>
            <span className="font-mono text-slate-400 shrink-0 tabular-nums">
              {blueprint.parts.length} parts
            </span>
          </div>

          <button
            onClick={() => onSendToCombat(blueprint)}
            className="w-full py-2.5 px-4 rounded-md bg-[#B7CA79] hover:bg-[#C6D889] text-slate-950 font-display text-base font-bold tracking-wider transition-colors flex items-center justify-center gap-2"
          >
            <Crosshair className="w-4 h-4" />
            GO TO BATTLE / SCENARIO
          </button>
        </div>
      </aside>
    </div>
  );
};
