export interface TransitNode {
  id: string;
  name: string;
  type: 'hub' | 'depot' | 'terminal';
  lat: number;
  lng: number;
  fleet_cap?: number;
}

export interface TimeBand {
  id: number;
  name: string;
  short: string;
  window: string;
  start_min: number;
  end_min: number;
  hours: number;
}

export interface RouteRecord {
  id: string;
  name: string;
  depot: string;
  stops: string[];
  active: boolean;
  base_demand: number[];
  manual_headways?: number[];
  headways?: number[];
}

export interface BandStat {
  band_idx: number;
  headway: number;
  demand_hr: number;
  capacity_hr: number;
  load_factor: number;
  avg_wait_min: number;
  buses_needed: number;
}

export interface RouteMetric {
  dist_km: number;
  one_way_min: number;
  cycle_min: number;
  peak_buses: number;
  band_stats: BandStat[];
  max_load: number;
}

export interface VehicleSegment {
  type: 'deadhead' | 'trip' | 'layover';
  start: number;
  end: number;
  label: string;
  band_idx?: number;
}

export interface VehicleBlock {
  bus_id: string;
  depot: string;
  route_id: string;
  is_all_day: boolean;
  rev_km: number;
  dh_km: number;
  segments: VehicleSegment[];
}

export interface CrewDuty {
  id: string;
  driver: string;
  conductor: string;
  depot: string;
  bus_id: string;
  route_id: string;
  shift_window: string;
  duty_hrs: number;
  break_taken: string;
  spread_hrs: number;
  ot_hrs: number;
  cost_inr: number;
  status: 'Compliant' | 'Overtime' | 'Violation';
}

export interface KPIBundle {
  coverage_pct: number;
  reliability_pct: number;
  total_cost_inr: number;
  avg_wait_min: number;
  active_buses: number;
  idle_buses: number;
  fleet_cap: number;
  fleet_overflow: number;
  total_ot_hrs: number;
  violation_count: number;
  overtime_crew_count: number;
  compliant_crew_count: number;
  total_rev_km: number;
  total_dh_km: number;
}

export interface QuantumMeta {
  total_qubits: number;
  quadratic_couplings: number;
  headway_levels: number[];
  backend_used: string;
  circuit_depth_p: number;
  subproblem_qubits?: number;
  optimal_gammas: number[];
  optimal_betas: number[];
  top_quantum_states: { bitstring: string; probability: number; energy: number }[];
  trotter_slices: number;
  best_qubo_energy?: number;
}

export interface OptimizeResponse {
  status: string;
  city?: string;
  city_label?: string;
  nodes?: Record<string, TransitNode>;
  run_id: number;
  solver_mode: string;
  scenario: string;
  runtime_ms: number;
  quantum: QuantumMeta;
  convergence: { iter: number; energy: number; current: number }[];
  kpis: KPIBundle;
  baseline_kpis: KPIBundle;
  costs: Record<string, number>;
  baseline_costs: Record<string, number>;
  band_demand_totals: number[];
  band_capacity_totals: number[];
  baseline_band_capacity: number[];
  depot_used: Record<string, number>;
  depot_caps: Record<string, number>;
  route_metrics: Record<string, RouteMetric>;
  routes: RouteRecord[];
  vehicles: VehicleBlock[];
  crew_duties: CrewDuty[];
}

export interface CityOption {
  key: string;
  label: string;
  bus_prefix: string;
}

export interface NetworkPayload {
  city?: string;
  city_label?: string;
  cities?: CityOption[];
  nodes: Record<string, TransitNode>;
  time_bands: TimeBand[];
  headway_levels: number[];
  scenarios: Record<string, { label: string }>;
  routes: RouteRecord[];
}

const API_BASE = '/api/v1';

async function parseError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === 'string') return body.detail;
    if (Array.isArray(body.detail)) return body.detail.map((d: { msg?: string }) => d.msg || JSON.stringify(d)).join('; ');
    return JSON.stringify(body);
  } catch {
    return `${res.status} ${res.statusText}`;
  }
}

export async function fetchHealth(): Promise<{ status: string; service: string; quantum_engines: string[] }> {
  const res = await fetch(`${API_BASE}/health`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchNetwork(): Promise<NetworkPayload> {
  const res = await fetch(`${API_BASE}/network`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}


export async function switchCity(cityKey: string): Promise<{ status: string; city: string; city_label: string; nodes: Record<string, TransitNode>; routes: RouteRecord[] }> {
  const res = await fetch(`${API_BASE}/network/city/${cityKey}`, { method: 'POST' });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function resetNetwork(): Promise<{ status: string; city: string; city_label: string; nodes: Record<string, TransitNode>; routes: RouteRecord[] }> {
  const res = await fetch(`${API_BASE}/network/reset`, { method: 'POST' });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function uploadNetworkFile(file: File): Promise<{ status: string; count: number; city?: string; city_label?: string; nodes: Record<string, TransitNode>; routes: RouteRecord[] }> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_BASE}/network/upload`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function saveRoute(route: RouteRecord): Promise<{ status: string; routes: RouteRecord[] }> {
  const res = await fetch(`${API_BASE}/network/routes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(route),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function runOptimization(params: {
  solver_mode: string;
  scenario: string;
  alpha: number;
  beta: number;
  gamma: number;
  fleet_cap: number;
  bus_cap: number;
  max_peak_headway: number;
  max_regular_duty_hrs: number;
  qaoa_depth_p: number;
  sqa_trotter_slices: number;
  routes?: RouteRecord[];
}): Promise<OptimizeResponse> {
  const res = await fetch(`${API_BASE}/optimize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export function getExportUrl(runId: number, kind: 'vehicles' | 'crew'): string {
  return `${API_BASE}/export/${runId}/${kind}`;
}
