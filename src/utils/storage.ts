import { STARTER_SCENARIOS, STARTER_VESSELS } from '../data/presets';
import { CombatScenario, VesselBlueprint } from '../types/naval';

const VESSELS_KEY = 'ironclad_dockyard_vessels_v1';
const SCENARIOS_KEY = 'ironclad_dockyard_scenarios_v1';
const LAST_VESSEL_ID_KEY = 'ironclad_dockyard_last_vessel_v1';
const LAST_SCENARIO_ID_KEY = 'ironclad_dockyard_last_scenario_v1';

export function loadVessels(): VesselBlueprint[] {
  try {
    const raw = localStorage.getItem(VESSELS_KEY);
    if (!raw) {
      localStorage.setItem(VESSELS_KEY, JSON.stringify(STARTER_VESSELS));
      return STARTER_VESSELS;
    }
    const parsed = JSON.parse(raw) as VesselBlueprint[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return STARTER_VESSELS;
    }
    const customVessels = parsed.filter((v) => !v.isStarter);
    return [...customVessels, ...STARTER_VESSELS];
  } catch {
    return STARTER_VESSELS;
  }
}

export function saveVesselsList(vessels: VesselBlueprint[]): void {
  try {
    localStorage.setItem(VESSELS_KEY, JSON.stringify(vessels));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadScenarios(): CombatScenario[] {
  try {
    const raw = localStorage.getItem(SCENARIOS_KEY);
    if (!raw) {
      localStorage.setItem(SCENARIOS_KEY, JSON.stringify(STARTER_SCENARIOS));
      return STARTER_SCENARIOS;
    }
    const parsed = JSON.parse(raw) as CombatScenario[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return STARTER_SCENARIOS;
    }
    return parsed;
  } catch {
    return STARTER_SCENARIOS;
  }
}

export function saveScenariosList(scenarios: CombatScenario[]): void {
  try {
    localStorage.setItem(SCENARIOS_KEY, JSON.stringify(scenarios));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadLastVesselId(): string | null {
  try {
    return localStorage.getItem(LAST_VESSEL_ID_KEY);
  } catch {
    return null;
  }
}

export function saveLastVesselId(id: string): void {
  try {
    localStorage.setItem(LAST_VESSEL_ID_KEY, id);
  } catch {
    // Ignore storage errors
  }
}

export function loadLastScenarioId(): string | null {
  try {
    return localStorage.getItem(LAST_SCENARIO_ID_KEY);
  } catch {
    return null;
  }
}

export function saveLastScenarioId(id: string): void {
  try {
    localStorage.setItem(LAST_SCENARIO_ID_KEY, id);
  } catch {
    // Ignore storage errors
  }
}
