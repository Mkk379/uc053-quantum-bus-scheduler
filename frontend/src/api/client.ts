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

export interface RouteSegment {
  from_stop: string;
  to_stop: string;
  from_name: string;
  to_name: string;
  dist_km: number;
  travel_min: number;
  cum_dist_km: number;
  cum_time_min: number;
}

export interface RouteMetric {
  dist_km: number;
  one_way_min: number;
  cycle_min: number;
  peak_buses: number;
  band_stats: BandStat[];
  max_load: number;
  stops?: string[];
  stop_names?: string[];
  stop_count?: number;
  segments?: RouteSegment[];
  avg_in_vehicle_min?: number;
  band_avg_travel_min?: number[];
  band_end_to_end_min?: number[];
  avg_travel_time_min?: number;
  end_to_end_avg_min?: number;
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
  avg_travel_time_min?: number;
  avg_in_vehicle_min?: number;
  avg_shortest_dist_km?: number;
  connectivity_pct?: number;
  connected_stop_pairs?: number;
  total_stop_pairs?: number;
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

export interface ShortestPathStop {
  id: string;
  name: string;
  type: string;
  lat: number;
  lng: number;
  cum_dist_km: number;
  cum_time_min: number;
  route_id: string | null;
  is_transfer: boolean;
}

export interface ShortestRouteLeg {
  route_id: string;
  route_name: string;
  from_stop: string;
  to_stop: string;
  from_name: string;
  to_name: string;
  stops: string[];
  dist_km: number;
  ride_min: number;
  wait_min: number;
  transfer_min: number;
  total_min: number;
  headway_min: number;
}

export interface ShortestRouteItinerary {
  reachable: boolean;
  origin: string;
  destination: string;
  origin_name: string;
  destination_name: string;
  total_dist_km: number;
  in_vehicle_min: number;
  wait_min: number;
  transfer_min: number;
  avg_travel_time_min: number;
  baseline_travel_time_min: number;
  time_saved_min: number;
  transfers: number;
  routes_used: string[];
  path_stops: ShortestPathStop[];
  legs: ShortestRouteLeg[];
}

export interface ShortestRouteResponse {
  reachable: boolean;
  origin: string;
  destination: string;
  origin_name?: string;
  destination_name?: string;
  band_idx: number;
  optimize_for: string;
  error?: string;
  best: ShortestRouteItinerary | null;
  alternatives: ShortestRouteItinerary[];
  modes?: Record<string, ShortestRouteItinerary | null>;
}

export interface StopDirectoryEntry {
  id: string;
  name: string;
  type: string;
  lat: number;
  lng: number;
  routes_serving: string[];
  reachable_stops: number;
  avg_outgoing_travel_min: number;
}

export interface SampleODPath {
  origin: string;
  destination: string;
  origin_name: string;
  destination_name: string;
  dist_km: number;
  in_vehicle_min: number;
  wait_min: number;
  avg_travel_time_min: number;
  baseline_travel_time_min: number;
  time_saved_min: number;
  transfers: number;
  routes_used: string[];
  stop_sequence: string[];
}

export interface TravelSummary {
  avg_travel_time_min: number;
  avg_in_vehicle_min: number;
  avg_wait_transfer_min: number;
  avg_shortest_dist_km: number;
  connected_stop_pairs: number;
  total_stop_pairs: number;
  connectivity_pct: number;
  band_travel_summary: {
    band_idx: number;
    avg_travel_time_min: number;
    avg_in_vehicle_min: number;
    avg_wait_transfer_min: number;
    avg_shortest_dist_km: number;
    connected_pairs: number;
  }[];
  stop_directory: StopDirectoryEntry[];
  sample_shortest_paths: SampleODPath[];
  recommended_pair?: { origin: string; destination: string } | null;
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
  travel_summary?: TravelSummary;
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

export interface FareConfig {
  base_fare_inr: number;
  base_km: number;
  per_km_inr: number;
  min_fare_inr: number;
  max_fare_inr: number;
  express_multiplier: number;
  transfer_discount_pct: number;
}

export interface CommuterStopAhead {
  stop_id: string;
  stop_name: string;
  ride_min: number;
  dist_km: number;
  eta_clock: string;
  avg_ticket_inr: number;
  ordinary_fare_inr: number;
  express_fare_inr: number;
}

export interface CommuterBusArrival {
  route_id: string;
  route_name: string;
  direction: 'outbound' | 'return';
  towards_stop_id: string;
  towards_stop_name: string;
  headway_min: number;
  next_arrival_min: number;
  next_arrival_clock: string;
  upcoming_clocks: string[];
  crowd_level: 'Seats Available' | 'Moderate' | 'Crowded' | string;
  load_pct: number;
  avg_ticket_inr: number;
  fare_range_label: string;
  areas_covered: string[];
  stop_ids: string[];
  stops_ahead: CommuterStopAhead[];
}

export interface CommuterStopArrivalsResponse {
  stop_id: string;
  stop_name: string;
  stop_type?: string;
  lat?: number;
  lng?: number;
  google_maps_place_url?: string;
  is_operating_now: boolean;
  query_clock: string;
  service_note: string;
  band_idx: number;
  band_label: string;
  buses: CommuterBusArrival[];
}

export interface NearestBusStopItem {
  stop_id: string;
  stop_name: string;
  stop_type: string;
  lat: number;
  lng: number;
  straight_km: number;
  walk_dist_km: number;
  walk_dist_m: number;
  walk_min: number;
  reach_stop_clock: string;
  routes_serving: string[];
  next_buses: CommuterBusArrival[];
  google_maps_walk_url: string;
  google_maps_place_url: string;
}

export interface CommuterNearestStopResponse {
  user_lat: number;
  user_lng: number;
  query_clock: string;
  is_operating_now: boolean;
  band_idx: number;
  band_label: string;
  far_from_city: boolean;
  nearest_stop: NearestBusStopItem | null;
  nearby_stops: NearestBusStopItem[];
}

export interface CommuterRouteDirectoryItem {
  route_id: string;
  route_name: string;
  origin_name: string;
  terminal_name: string;
  stop_ids: string[];
  areas: string[];
  total_dist_km: number;
  end_to_end_min: number;
  headway_min: number;
  first_bus_clock: string;
  last_bus_clock: string;
  crowd_level: string;
  avg_ticket_inr: number;
  min_fare_inr: number;
  max_fare_inr: number;
  stop_timings: {
    stop_id: string;
    stop_name: string;
    cum_min: number;
    cum_km: number;
    sample_arrival_clock: string;
    avg_ticket_from_start_inr: number;
  }[];
}

export interface CommuterFeedResponse {
  city: string;
  city_label: string;
  nodes: Record<string, TransitNode>;
  routes: RouteRecord[];
  route_metrics: Record<string, RouteMetric>;
  routes_directory: CommuterRouteDirectoryItem[];
  fare_config: FareConfig;
  time_bands: TimeBand[];
  band_idx: number;
  band_label: string;
  query_minute: number;
  query_clock: string;
  is_operating_now: boolean;
  recommended_pair?: { origin: string; destination: string } | null;
  updated_at?: string | null;
}

export interface CommuterLeg extends ShortestRouteLeg {
  board_clock: string;
  alight_clock: string;
  wait_until_bus_min: number;
  avg_ticket_inr: number;
  ordinary_fare_inr: number;
  express_fare_inr: number;
  crowd_level: string;
}

export interface CommuterPathStop extends ShortestPathStop {
  eta_clock: string;
}

export interface CommuterItinerary extends Omit<ShortestRouteItinerary, 'legs' | 'path_stops'> {
  departure_clock: string;
  arrival_clock: string;
  next_bus_in_min: number;
  estimated_ride_total_min: number;
  avg_ticket_inr: number;
  ordinary_fare_inr: number;
  express_fare_inr: number;
  fare_range_label: string;
  google_maps_transit_url?: string;
  google_maps_stop_to_stop_url?: string;
  legs: CommuterLeg[];
  path_stops: CommuterPathStop[];
}

export interface WalkToStopInfo {
  from_lat: number;
  from_lng: number;
  to_stop_id: string;
  to_stop_name: string;
  walk_dist_km: number;
  walk_dist_m: number;
  walk_min: number;
  leave_clock: string;
  arrive_stop_clock: string;
  google_maps_walk_url: string;
}

export interface CommuterTripResponse {
  reachable: boolean;
  origin: string;
  destination: string;
  origin_name?: string;
  destination_name?: string;
  band_idx: number;
  optimize_for: string;
  is_operating_now: boolean;
  query_clock: string;
  band_label: string;
  walk_to_stop?: WalkToStopInfo | null;
  error?: string;
  best: CommuterItinerary | null;
  alternatives: CommuterItinerary[];
  modes?: Record<string, CommuterItinerary | null>;
}

const API_BASE = '/api/v1';
const ADMIN_TOKEN_KEY = 'uc053_admin_token';

export function getAdminToken(): string | null {
  try {
    return localStorage.getItem(ADMIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAdminToken(token: string): void {
  try {
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
  } catch {
    // ignore storage errors
  }
}

export function clearAdminToken(): void {
  try {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    // ignore
  }
}

function adminAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getAdminToken();
  return {
    ...(extra || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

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

export async function queryShortestRoute(params: {
  origin: string;
  destination: string;
  band_idx: number;
  optimize_for: 'fastest' | 'shortest' | 'fewest_transfers';
  routes?: RouteRecord[];
  route_metrics?: Record<string, RouteMetric>;
}): Promise<ShortestRouteResponse> {
  const res = await fetch(`${API_BASE}/network/shortest-route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

// ============================================================================
// ADMIN AUTHENTICATION & PROTECTED OPERATIONS
// ============================================================================

export async function adminLogin(username: string, password: string): Promise<{ access_token: string; username: string; role: string }> {
  const res = await fetch(`${API_BASE}/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) throw new Error(await parseError(res));
  const data = await res.json();
  setAdminToken(data.access_token);
  return data;
}

export async function checkAdminSession(): Promise<{ authenticated: boolean; username: string; role: string } | null> {
  const token = getAdminToken();
  if (!token) return null;
  const res = await fetch(`${API_BASE}/admin/session`, {
    headers: adminAuthHeaders(),
  });
  if (!res.ok) {
    clearAdminToken();
    return null;
  }
  return res.json();
}

export async function fetchAdminFareConfig(): Promise<{ fare_config: FareConfig }> {
  const res = await fetch(`${API_BASE}/admin/fare-config`, { headers: adminAuthHeaders() });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function saveAdminFareConfig(cfg: FareConfig): Promise<{ status: string; fare_config: FareConfig }> {
  const res = await fetch(`${API_BASE}/admin/fare-config`, {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(cfg),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function adminRunOptimization(params: {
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
  const res = await fetch(`${API_BASE}/admin/optimize`, {
    method: 'POST',
    headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function adminSwitchCity(cityKey: string): Promise<{ status: string; city: string; city_label: string; nodes: Record<string, TransitNode>; routes: RouteRecord[] }> {
  const res = await fetch(`${API_BASE}/admin/network/city/${cityKey}`, {
    method: 'POST',
    headers: adminAuthHeaders(),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function adminResetNetwork(): Promise<{ status: string; city: string; city_label: string; nodes: Record<string, TransitNode>; routes: RouteRecord[] }> {
  const res = await fetch(`${API_BASE}/admin/network/reset`, {
    method: 'POST',
    headers: adminAuthHeaders(),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function adminUploadNetworkFile(file: File): Promise<{ status: string; count: number; city?: string; city_label?: string; nodes: Record<string, TransitNode>; routes: RouteRecord[] }> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_BASE}/admin/network/upload`, {
    method: 'POST',
    headers: adminAuthHeaders(),
    body: form,
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

// ============================================================================
// COMMUTER (USER) READ-ONLY APIs
// ============================================================================

export async function fetchCommuterFeed(minuteOfDay?: number): Promise<CommuterFeedResponse> {
  const q = minuteOfDay !== undefined ? `?minute_of_day=${minuteOfDay}` : '';
  const res = await fetch(`${API_BASE}/commuter/feed${q}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchStopArrivals(stopId: string, minuteOfDay?: number): Promise<CommuterStopArrivalsResponse> {
  const params = new URLSearchParams({ stop_id: stopId });
  if (minuteOfDay !== undefined) params.set('minute_of_day', String(minuteOfDay));
  const res = await fetch(`${API_BASE}/commuter/stop-arrivals?${params.toString()}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchNearestBusStop(
  lat: number,
  lng: number,
  minuteOfDay?: number,
): Promise<CommuterNearestStopResponse> {
  const params = new URLSearchParams({ lat: String(lat), lng: String(lng) });
  if (minuteOfDay !== undefined) params.set('minute_of_day', String(minuteOfDay));
  const res = await fetch(`${API_BASE}/commuter/nearest-stop?${params.toString()}`);
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function planCommuterTrip(params: {
  origin: string;
  destination: string;
  minute_of_day?: number;
  optimize_for: 'fastest' | 'shortest' | 'fewest_transfers';
  user_lat?: number;
  user_lng?: number;
}): Promise<CommuterTripResponse> {
  const res = await fetch(`${API_BASE}/commuter/trip-plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}
