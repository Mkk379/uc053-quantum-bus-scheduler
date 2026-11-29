import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Atom,
  Bus,
  CalendarClock,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  GitBranch,
  IndianRupee,
  Loader2,
  Map as MapIcon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
  Users,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchHealth,
  fetchNetwork,
  getExportUrl,
  NetworkPayload,
  OptimizeResponse,
  resetNetwork,
  RouteRecord,
  switchCity,
  runOptimization,
  uploadNetworkFile,
} from './api/client';
import { NetworkMap } from './components/NetworkMap';

type TabKey = 'overview' | 'optimizer' | 'network' | 'vehicles' | 'crew';

function fmtTime(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export default function App() {
  const [tab, setTab] = useState<TabKey>('overview');
  const [apiHealthy, setApiHealthy] = useState<boolean | null>(null);
  const [network, setNetwork] = useState<NetworkPayload | null>(null);
  const [routes, setRoutes] = useState<RouteRecord[]>([]);
  const [result, setResult] = useState<OptimizeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingStage, setLoadingStage] = useState('Connecting to FastAPI Quantum Engine…');
  const [datasetLabel, setDatasetLabel] = useState('Visakhapatnam (APSRTC)');
  const [activeCity, setActiveCity] = useState('visakhapatnam');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Controls
  const [activeBand, setActiveBand] = useState(0);
  const [selectedRouteId, setSelectedRouteId] = useState('400');
  const [solverMode, setSolverMode] = useState<'qubo_qaoa' | 'sqa_pimc' | 'classical_joint' | 'manual_baseline'>('qubo_qaoa');
  const [scenario, setScenario] = useState<'weekday' | 'surge' | 'festival' | 'shortage'>('weekday');
  const [alpha, setAlpha] = useState(45);
  const [beta, setBeta] = useState(30);
  const [gamma, setGamma] = useState(25);
  const [fleetCap, setFleetCap] = useState(72);
  const [busCap, setBusCap] = useState(60);
  const [maxPeakHeadway, setMaxPeakHeadway] = useState(15);
  const [maxRegularDutyHrs, setMaxRegularDutyHrs] = useState(8);
  const [qaoaDepthP, setQaoaDepthP] = useState(2);
  const [sqaSlices, setSqaSlices] = useState(8);

  // Filters
  const [vehDepot, setVehDepot] = useState('ALL');
  const [crewDepot, setCrewDepot] = useState('ALL');
  const [crewStatus, setCrewStatus] = useState('ALL');

  const executeSolve = useCallback(
    async (
      overrideMode?: typeof solverMode,
      overrideRoutes?: RouteRecord[],
      stageText?: string,
    ) => {
      setLoading(true);
      setLoadingStage(stageText || 'Building QUBO matrix & running Quantum Optimization…');
      setErrorMsg(null);
      try {
        const res = await runOptimization({
          solver_mode: overrideMode ?? solverMode,
          scenario,
          alpha,
          beta,
          gamma,
          fleet_cap: fleetCap,
          bus_cap: busCap,
          max_peak_headway: maxPeakHeadway,
          max_regular_duty_hrs: maxRegularDutyHrs,
          qaoa_depth_p: qaoaDepthP,
          sqa_trotter_slices: sqaSlices,
          routes: overrideRoutes ?? (routes.length > 0 ? routes : undefined),
        });
        if (res.status === 'done') {
          setResult(res);
          setRoutes(res.routes);
          if (res.nodes) setNetwork((prev) => (prev ? { ...prev, nodes: res.nodes!, routes: res.routes } : prev));
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Optimization failed');
      } finally {
        setLoading(false);
      }
    },
    [solverMode, scenario, alpha, beta, gamma, fleetCap, busCap, maxPeakHeadway, maxRegularDutyHrs, qaoaDepthP, sqaSlices, routes],
  );

  const initApp = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setLoadingStage('Checking FastAPI Quantum Backend (port 8000)…');
    try {
      await fetchHealth();
      setApiHealthy(true);
      setLoadingStage('Loading transit network & depots…');
      const net = await fetchNetwork();
      setNetwork(net);
      setRoutes(net.routes);
      if (net.city) setActiveCity(net.city);
      setDatasetLabel(net.city_label || 'Visakhapatnam (APSRTC)');
      if (net.routes[0]) setSelectedRouteId(net.routes[0].id);

      setLoadingStage('Running initial QAOA Quantum Optimization…');
      const initial = await runOptimization({
        solver_mode: 'qubo_qaoa',
        scenario: 'weekday',
        alpha: 45,
        beta: 30,
        gamma: 25,
        fleet_cap: 72,
        bus_cap: 60,
        max_peak_headway: 15,
        max_regular_duty_hrs: 8,
        qaoa_depth_p: 2,
        sqa_trotter_slices: 8,
        routes: net.routes,
      });
      setResult(initial);
      setRoutes(initial.routes);
    } catch (err) {
      setApiHealthy(false);
      setErrorMsg(err instanceof Error ? err.message : 'Cannot reach FastAPI backend on port 8000');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    initApp();
  }, [initApp]);

  const handleSwitchCity = async (cityKey: string) => {
    setLoading(true);
    setLoadingStage(`Switching transit network to ${cityKey.toUpperCase()} & optimizing…`);
    setErrorMsg(null);
    try {
      const res = await switchCity(cityKey);
      setActiveCity(res.city);
      setRoutes(res.routes);
      setNetwork((prev) => (prev ? { ...prev, city: res.city, city_label: res.city_label, nodes: res.nodes, routes: res.routes } : prev));
      setDatasetLabel(res.city_label);
      setVehDepot('ALL');
      setCrewDepot('ALL');
      setCrewStatus('ALL');
      if (res.routes[0]) setSelectedRouteId(res.routes[0].id);
      await executeSolve(solverMode, res.routes, `Running Quantum Optimization for ${res.city_label}…`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to switch city');
      setLoading(false);
    }
  };

  const handleResetToVizag = async () => {
    setLoading(true);
    setLoadingStage('Resetting network to Visakhapatnam APSRTC & optimizing…');
    setErrorMsg(null);
    try {
      const res = await resetNetwork();
      setRoutes(res.routes);
      if (res.nodes) setNetwork((prev) => (prev ? { ...prev, nodes: res.nodes, routes: res.routes } : prev));
      setActiveCity('visakhapatnam');
      setDatasetLabel('Visakhapatnam (APSRTC)');
      setVehDepot('ALL');
      setCrewDepot('ALL');
      setCrewStatus('ALL');
      if (res.routes[0]) setSelectedRouteId(res.routes[0].id);
      await executeSolve(solverMode, res.routes, 'Running Quantum Optimization on Visakhapatnam APSRTC…');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reset network to Vizag');
      setLoading(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setLoadingStage(`Parsing ${file.name} & running Quantum Optimization…`);
    setErrorMsg(null);
    try {
      const up = await uploadNetworkFile(file);
      setRoutes(up.routes);
      if (up.nodes) setNetwork((prev) => (prev ? { ...prev, nodes: up.nodes, routes: up.routes } : prev));
      if (up.city) setActiveCity(up.city);
      setDatasetLabel(`${up.city_label || 'Custom'} · ${file.name} (${up.count} routes)`);
      setVehDepot('ALL');
      setCrewDepot('ALL');
      setCrewStatus('ALL');
      if (up.routes[0]) setSelectedRouteId(up.routes[0].id);
      await executeSolve(solverMode, up.routes, `Optimizing uploaded ${file.name} corridors…`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed');
      setLoading(false);
    }
    e.target.value = '';
  };

  const demandChartData =
    network && result
      ? network.time_bands.map((b, idx) => ({
          band: b.short,
          Demand: result.band_demand_totals[idx],
          QuantumCapacity: result.band_capacity_totals[idx],
          BaselineCapacity: result.baseline_band_capacity[idx],
        }))
      : [];

  const costChartData = result
    ? [
        { name: 'Fuel', Baseline: result.baseline_costs.fuel_cost, Active: result.costs.fuel_cost },
        { name: 'Fixed Fleet', Baseline: result.baseline_costs.fixed_fleet_cost, Active: result.costs.fixed_fleet_cost },
        { name: 'Reg Crew', Baseline: result.baseline_costs.regular_crew_cost, Active: result.costs.regular_crew_cost },
        { name: 'Overtime 2x', Baseline: result.baseline_costs.overtime_crew_cost, Active: result.costs.overtime_crew_cost },
        { name: 'Deadhead', Baseline: result.baseline_costs.deadhead_cost, Active: result.costs.deadhead_cost },
      ]
    : [];

  const dynamicDepots = result
    ? Array.from(
        new Map(
          result.vehicles.map((v) => [v.depot, (v as unknown as { depot_name?: string }).depot_name || v.depot]),
        ).entries(),
      )
    : [];

  const tabs: { id: TabKey; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Overview & Map', icon: <MapIcon className="w-3.5 h-3.5" /> },
    { id: 'optimizer', label: 'Quantum Optimizer', icon: <Atom className="w-3.5 h-3.5" /> },
    { id: 'network', label: 'Routes & Freq', icon: <GitBranch className="w-3.5 h-3.5" /> },
    { id: 'vehicles', label: 'Vehicle Gantt', icon: <CalendarClock className="w-3.5 h-3.5" /> },
    { id: 'crew', label: 'Crew Roster', icon: <Users className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-slate-900 text-white border-b border-slate-800 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center shrink-0">
              <Bus className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm sm:text-base truncate">UC-053 Quantum Transit</span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    apiHealthy ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                  }`}
                >
                  <Activity className="w-3 h-3" />
                  {apiHealthy === null ? 'Connecting…' : apiHealthy ? 'API Online' : 'API Offline'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate hidden xl:block">
                Dataset: {datasetLabel}
              </p>
            </div>
          </div>

          <nav className="hidden lg:flex items-center gap-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`whitespace-nowrap px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  tab === t.id ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {t.icon} {t.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleResetToVizag}
              disabled={loading || !apiHealthy}
              title="Reset network back to default Visakhapatnam APSRTC corridors"
              className="whitespace-nowrap inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 border border-slate-700 font-semibold text-xs transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reset to Vizag</span>
            </button>
            <button
              onClick={() => executeSolve('qubo_qaoa')}
              disabled={loading || !apiHealthy}
              className="whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-xs transition"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
              {loading ? 'Solving…' : 'Run QAOA'}
            </button>
          </div>
        </div>
      </header>

      {/* Live Status Strip */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-600">City Preset:</span>
            <select
              value={activeCity}
              onChange={(e) => handleSwitchCity(e.target.value)}
              disabled={loading || !apiHealthy}
              className="text-xs border border-slate-300 rounded-lg px-2 py-1 font-semibold text-slate-800 bg-white"
            >
              <option value="visakhapatnam">Visakhapatnam (APSRTC)</option>
              <option value="bengaluru">Bengaluru (BMTC)</option>
              <option value="chennai">Chennai (MTC)</option>
              <option value="hyderabad">Hyderabad (TGSRTC)</option>
              <option value="mumbai">Mumbai (BEST)</option>
              <option value="delhi">Delhi (DTC)</option>
              <option value="kolkata">Kolkata (WBTC)</option>
            </select>
            <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-semibold border border-blue-200">{datasetLabel}</span>
            {loading && (
              <span className="inline-flex items-center gap-1.5 text-indigo-700 font-semibold">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> {loadingStage}
              </span>
            )}
          </div>
          <span className="text-slate-400 hidden sm:inline">QUBO · QAOA Statevector · Path-Integral SQA · MTW Act 1961</span>
        </div>
      </div>

      {errorMsg && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center justify-between gap-3">
            <span>{errorMsg}</span>
            <button
              onClick={initApp}
              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold shrink-0"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* ================= INITIAL LOADING / OFFLINE FALLBACK (NEVER BLANK!) ================= */}
        {!result && (
          <div className="space-y-6">
            {loading ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                  <Atom className="w-7 h-7 animate-spin" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Initializing UC-053 Quantum Bus Scheduler</h2>
                  <p className="text-xs text-slate-500 mt-1">{loadingStage}</p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-4">
                  {[1, 2, 3, 4, 5, 6].map((i) => (
                    <div key={i} className="h-20 rounded-xl bg-slate-100 animate-pulse" />
                  ))}
                </div>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm max-w-xl mx-auto text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
                  <Activity className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Waiting for FastAPI Quantum Backend</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Start <code className="px-1.5 py-0.5 bg-slate-100 rounded font-mono text-slate-800">run_backend.bat</code> in the project root folder (port 8000), then click Retry below.
                  </p>
                </div>
                <button
                  onClick={initApp}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Retry Connection
                </button>
              </div>
            )}
          </div>
        )}

        {/* ================= OVERVIEW TAB ================= */}
        {tab === 'overview' && result && network && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
              {[
                {
                  label: 'Passenger Coverage',
                  val: `${result.kpis.coverage_pct}%`,
                  diff: +(result.kpis.coverage_pct - result.baseline_kpis.coverage_pct).toFixed(1),
                  unit: '%',
                  icon: <Users className="w-4 h-4 text-blue-600" />,
                },
                {
                  label: 'Service Reliability',
                  val: `${result.kpis.reliability_pct}%`,
                  diff: +(result.kpis.reliability_pct - result.baseline_kpis.reliability_pct).toFixed(1),
                  unit: '%',
                  icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" />,
                },
                {
                  label: 'Daily Operating Cost',
                  val: `₹${(result.kpis.total_cost_inr / 100000).toFixed(2)}L`,
                  diff: +(((result.kpis.total_cost_inr - result.baseline_kpis.total_cost_inr) / Math.max(1, result.baseline_kpis.total_cost_inr)) * 100).toFixed(1),
                  unit: '%',
                  icon: <IndianRupee className="w-4 h-4 text-indigo-600" />,
                },
                {
                  label: 'Avg Passenger Wait',
                  val: `${result.kpis.avg_wait_min} min`,
                  diff: +(result.kpis.avg_wait_min - result.baseline_kpis.avg_wait_min).toFixed(1),
                  unit: 'm',
                  icon: <Clock className="w-4 h-4 text-amber-600" />,
                },
                {
                  label: 'Active Fleet / Cap',
                  val: `${result.kpis.active_buses} / ${result.kpis.fleet_cap}`,
                  diff: result.kpis.fleet_overflow,
                  unit: ' over',
                  icon: <Bus className="w-4 h-4 text-sky-600" />,
                },
                {
                  label: 'QUBO Qubits / Time',
                  val: `${result.quantum.total_qubits}q`,
                  diff: result.runtime_ms,
                  unit: ' ms',
                  icon: <Atom className="w-4 h-4 text-purple-600" />,
                },
              ].map((c) => (
                <div key={c.label} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                    <span>{c.label}</span>
                    {c.icon}
                  </div>
                  <div className="text-xl font-extrabold text-slate-900">{c.val}</div>
                  <div className="text-[11px] font-semibold text-slate-500">
                    {c.label.includes('QUBO')
                      ? `${result.runtime_ms} ms (${result.quantum.backend_used.split(' ')[0]})`
                      : `${c.diff > 0 ? '+' : ''}${c.diff}${c.unit} vs baseline`}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold">{datasetLabel} — Quantum-Optimized Network</h2>
                    <p className="text-xs text-slate-500">Active Solver: {result.quantum.backend_used}</p>
                  </div>
                  <div className="flex gap-1">
                    {network.time_bands.map((b) => (
                      <button
                        key={b.id}
                        onClick={() => setActiveBand(b.id)}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                          activeBand === b.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {b.short}
                      </button>
                    ))}
                  </div>
                </div>
                <NetworkMap
                  nodes={network.nodes}
                  routes={result.routes}
                  routeMetrics={result.route_metrics}
                  activeBand={activeBand}
                  selectedRouteId={selectedRouteId}
                  depotUsed={result.depot_used}
                  depotCaps={result.depot_caps}
                  onSelectRoute={setSelectedRouteId}
                />
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
                <h3 className="text-sm font-bold">Quantum Circuit &amp; Corridor Summary</h3>
                <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-100 text-xs space-y-1">
                  <div className="font-bold text-indigo-900">QUBO Matrix: {result.quantum.total_qubits} Qubits · {result.quantum.quadratic_couplings} Couplings</div>
                  <div className="text-indigo-700">Engine: {result.quantum.backend_used}</div>
                  {result.quantum.optimal_gammas.length > 0 && (
                    <div className="font-mono text-[11px] text-indigo-800">
                      γ = [{result.quantum.optimal_gammas.join(', ')}] · β = [{result.quantum.optimal_betas.join(', ')}]
                    </div>
                  )}
                </div>
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {result.routes.map((r) => {
                    const bs = result.route_metrics[r.id]?.band_stats[activeBand];
                    const lp = bs ? Math.round(bs.load_factor * 100) : 0;
                    return (
                      <button
                        key={r.id}
                        onClick={() => setSelectedRouteId(r.id)}
                        className={`w-full flex items-center justify-between p-2.5 rounded-xl border text-xs transition ${
                          selectedRouteId === r.id ? 'border-blue-500 bg-blue-50/50' : 'border-slate-100 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-left">
                          <div className="font-bold text-slate-900">Route {r.id}</div>
                          <div className="text-[11px] text-slate-500 truncate max-w-[170px]">{r.name}</div>
                        </div>
                        <span className="font-mono font-bold text-slate-700">{bs?.headway ?? 0}m · {lp}%</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                <h3 className="text-sm font-bold mb-3">Demand vs. Supplied Capacity (pax/hr)</h3>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={demandChartData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="band" />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="Demand" fill="#0f172a" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="QuantumCapacity" name="Active Solver" fill="#2563eb" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="BaselineCapacity" name="Manual Baseline" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                <h3 className="text-sm font-bold mb-3">Operating Cost Breakdown (INR)</h3>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={costChartData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="Baseline" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Active" fill="#10b981" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </>
        )}

        {/* ================= QUANTUM OPTIMIZER TAB ================= */}
        {tab === 'optimizer' && result && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
                <h2 className="text-sm font-bold flex items-center gap-2"><Cpu className="w-4 h-4 text-blue-600" /> Quantum &amp; Classical Solvers</h2>
                {[
                  { id: 'qubo_qaoa', title: 'QAOA Quantum Circuit (Sub-QUBO)', desc: 'Exact statevector U_C(γ) + U_B(β) variational optimization via COBYLA' },
                  { id: 'sqa_pimc', title: 'Path-Integral Quantum Annealing (SQA)', desc: 'Trotter-Suzuki transverse-field Ising Monte Carlo over full QUBO' },
                  { id: 'classical_joint', title: 'Joint Classical Heuristic', desc: 'Demand-proportional coupled frequency & depot allocation' },
                  { id: 'manual_baseline', title: 'Stage-by-Stage Manual Baseline', desc: 'Legacy decoupled fixed-headway planning benchmark' },
                ].map((s) => (
                  <button
                    key={s.id}
                    onClick={() => setSolverMode(s.id as typeof solverMode)}
                    className={`w-full text-left p-3 rounded-xl border-2 transition ${
                      solverMode === s.id ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="font-bold text-xs text-slate-900">{s.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{s.desc}</div>
                  </button>
                ))}

                <div className="pt-2 grid grid-cols-2 gap-2">
                  {(['weekday', 'surge', 'festival', 'shortage'] as const).map((sc) => (
                    <button
                      key={sc}
                      onClick={() => setScenario(sc)}
                      className={`px-2.5 py-2 rounded-lg text-xs font-semibold border ${
                        scenario === sc ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-700'
                      }`}
                    >
                      {sc.toUpperCase()}
                    </button>
                  ))}
                </div>

                <div className="pt-2 space-y-2 text-xs">
                  <div className="flex justify-between"><span>Coverage Weight (α)</span><strong>{alpha}%</strong></div>
                  <input type="range" min={10} max={80} value={alpha} onChange={(e) => setAlpha(Number(e.target.value))} className="w-full" />
                  <div className="flex justify-between"><span>Reliability Weight (β)</span><strong>{beta}%</strong></div>
                  <input type="range" min={10} max={80} value={beta} onChange={(e) => setBeta(Number(e.target.value))} className="w-full" />
                  <div className="flex justify-between"><span>Cost Weight (γ)</span><strong>{gamma}%</strong></div>
                  <input type="range" min={10} max={80} value={gamma} onChange={(e) => setGamma(Number(e.target.value))} className="w-full" />
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs pt-2">
                  <label className="block">Fleet Cap<input type="number" value={fleetCap} onChange={(e) => setFleetCap(Number(e.target.value))} className="mt-1 w-full px-2 py-1 border rounded-lg" /></label>
                  <label className="block">Bus Cap<input type="number" value={busCap} onChange={(e) => setBusCap(Number(e.target.value))} className="mt-1 w-full px-2 py-1 border rounded-lg" /></label>
                  <label className="block">Max Peak Hw (m)<input type="number" value={maxPeakHeadway} onChange={(e) => setMaxPeakHeadway(Number(e.target.value))} className="mt-1 w-full px-2 py-1 border rounded-lg" /></label>
                  <label className="block">QAOA Depth (p)<input type="number" min={1} max={3} value={qaoaDepthP} onChange={(e) => setQaoaDepthP(Number(e.target.value))} className="mt-1 w-full px-2 py-1 border rounded-lg" /></label>
                  <label className="block">SQA Trotter M<input type="number" min={4} max={16} value={sqaSlices} onChange={(e) => setSqaSlices(Number(e.target.value))} className="mt-1 w-full px-2 py-1 border rounded-lg" /></label>
                  <label className="block">MTW Duty (h)<input type="number" min={6} max={10} value={maxRegularDutyHrs} onChange={(e) => setMaxRegularDutyHrs(Number(e.target.value))} className="mt-1 w-full px-2 py-1 border rounded-lg" /></label>
                </div>

                <button
                  onClick={() => executeSolve()}
                  disabled={loading}
                  className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs transition"
                >
                  {loading ? 'Running Quantum Optimization…' : 'Execute Quantum Optimization'}
                </button>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                <h3 className="text-sm font-bold mb-2">QUBO Energy Convergence Trajectory</h3>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={result.convergence}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="iter" />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Line type="monotone" dataKey="energy" name="Best QUBO Energy" stroke="#2563eb" strokeWidth={2.5} dot={false} />
                      <Line type="monotone" dataKey="current" name="Sampled State" stroke="#94a3b8" strokeDasharray="4 4" dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {result.quantum.top_quantum_states.length > 0 && (
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                  <h3 className="text-sm font-bold mb-2">Top Measured QAOA Quantum Basis States (|ψ|²)</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
                    {result.quantum.top_quantum_states.map((st) => (
                      <div key={st.bitstring} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono">
                        <div className="font-bold text-blue-700">|{st.bitstring}⟩</div>
                        <div className="text-slate-600">p = {(st.probability * 100).toFixed(1)}%</div>
                        <div className="text-[11px] text-slate-400">E = {st.energy}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================= NETWORK TAB ================= */}
        {tab === 'network' && result && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold">Corridors &amp; QUBO-Selected Headways ({datasetLabel})</h2>
                <p className="text-xs text-slate-500">Upload a BMTC/custom .csv, .json, or .geojson to optimize it, or reset back to Vizag APSRTC</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleResetToVizag}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-semibold transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset to Vizag (APSRTC)
                </button>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer transition">
                  <Upload className="w-3.5 h-3.5" /> Upload CSV/JSON/GeoJSON
                  <input type="file" accept=".csv,.json,.geojson" onChange={handleFileUpload} className="hidden" />
                </label>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Route</th>
                    <th className="px-4 py-3">Depot</th>
                    <th className="px-4 py-3 text-center">AM Peak</th>
                    <th className="px-4 py-3 text-center">Midday</th>
                    <th className="px-4 py-3 text-center">PM Peak</th>
                    <th className="px-4 py-3 text-center">Late</th>
                    <th className="px-4 py-3 text-right">Peak Load</th>
                    <th className="px-4 py-3 text-right">Buses</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {result.routes.map((r) => {
                    const m = result.route_metrics[r.id];
                    return (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3"><div className="font-bold">Route {r.id}</div><div className="text-[11px] text-slate-500">{r.name}</div></td>
                        <td className="px-4 py-3 font-semibold">{r.depot}</td>
                        {[0, 1, 2, 3].map((b) => (
                          <td key={b} className="px-4 py-3 text-center font-mono font-bold">{r.headways?.[b] ?? '-'} min</td>
                        ))}
                        <td className="px-4 py-3 text-right font-mono font-semibold">{Math.round((m?.max_load ?? 0) * 100)}%</td>
                        <td className="px-4 py-3 text-right font-mono font-bold">{m?.peak_buses ?? 0}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ================= VEHICLES TAB ================= */}
        {tab === 'vehicles' && result && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold">Vehicle Trip-Chaining Gantt — {datasetLabel} (05:45 – 23:00)</h2>
                <p className="text-xs text-slate-500">{result.vehicles.length} active buses · {result.kpis.total_rev_km} rev km · {result.kpis.total_dh_km} deadhead km</p>
              </div>
              <div className="flex items-center gap-2">
                <select value={vehDepot} onChange={(e) => setVehDepot(e.target.value)} className="text-xs border rounded-lg px-2.5 py-1.5 font-semibold">
                  <option value="ALL">All Depots ({dynamicDepots.length})</option>
                  {dynamicDepots.map(([code, label]) => (
                    <option key={code} value={code}>{code} — {label}</option>
                  ))}
                </select>
                <a href={getExportUrl(result.run_id, 'vehicles')} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                  <Download className="w-3.5 h-3.5" /> CSV
                </a>
              </div>
            </div>
            <div className="p-4 overflow-x-auto max-h-[520px] overflow-y-auto divide-y">
              {result.vehicles
                .filter((v) => vehDepot === 'ALL' || v.depot === vehDepot)
                .map((v) => (
                  <div key={v.bus_id} className="flex items-center py-2 text-xs min-w-[720px]">
                    <div className="w-40 shrink-0">
                      <div className="font-mono font-bold">{v.bus_id}</div>
                      <div className="text-[10px] text-slate-500">Rt {v.route_id} · {v.depot}</div>
                    </div>
                    <div className="flex-1 relative h-6 bg-slate-100 rounded overflow-hidden">
                      {v.segments.map((seg, i) => {
                        const left = ((seg.start - 345) / (1380 - 345)) * 100;
                        const width = Math.max(0.6, ((seg.end - seg.start) / (1380 - 345)) * 100);
                        const bg = seg.type === 'deadhead' ? 'bg-amber-400' : seg.type === 'layover' ? 'bg-slate-300' : 'bg-blue-600';
                        return (
                          <div
                            key={i}
                            className={`absolute top-0.5 bottom-0.5 rounded-sm ${bg}`}
                            style={{ left: `${left}%`, width: `${width}%` }}
                            title={`${seg.label}: ${fmtTime(seg.start)}-${fmtTime(seg.end)}`}
                          />
                        );
                      })}
                    </div>
                    <div className="w-24 text-right font-mono text-[11px]">{v.rev_km} / {v.dh_km} km</div>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* ================= CREW TAB ================= */}
        {tab === 'crew' && result && (
          <div className="space-y-4">
            <div className="bg-blue-950 text-white rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 font-bold text-sm">
                  <ShieldCheck className="w-5 h-5 text-emerald-400" />
                  Motor Transport Workers Act, 1961 Crew Roster — {datasetLabel}
                </div>
                <p className="text-xs text-blue-200 mt-1">8h regular daily duty · 10h max spread-over · 30-min rest after 5h · 2x overtime pay</p>
              </div>
              <div className="flex gap-3 text-center text-xs">
                <div className="px-3 py-1.5 rounded-xl bg-white/10"><div className="font-extrabold text-emerald-300 text-base">{result.kpis.compliant_crew_count}</div>Compliant</div>
                <div className="px-3 py-1.5 rounded-xl bg-white/10"><div className="font-extrabold text-amber-300 text-base">{result.kpis.overtime_crew_count}</div>Overtime</div>
                <div className="px-3 py-1.5 rounded-xl bg-white/10"><div className="font-extrabold text-rose-300 text-base">{result.kpis.violation_count}</div>Violations</div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-2">
                  <select value={crewDepot} onChange={(e) => setCrewDepot(e.target.value)} className="text-xs border rounded-lg px-2.5 py-1.5 font-semibold">
                    <option value="ALL">All Depots ({dynamicDepots.length})</option>
                    {dynamicDepots.map(([code, label]) => (
                      <option key={code} value={code}>{code} — {label}</option>
                    ))}
                  </select>
                  <select value={crewStatus} onChange={(e) => setCrewStatus(e.target.value)} className="text-xs border rounded-lg px-2.5 py-1.5 font-semibold">
                    <option value="ALL">All Statuses</option>
                    <option value="Compliant">Compliant</option>
                    <option value="Overtime">Overtime</option>
                    <option value="Violation">Violation</option>
                  </select>
                </div>
                <a href={getExportUrl(result.run_id, 'crew')} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                  <Download className="w-3.5 h-3.5" /> Export Roster CSV
                </a>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Duty ID</th>
                      <th className="px-4 py-3">Driver + Conductor</th>
                      <th className="px-4 py-3">Depot</th>
                      <th className="px-4 py-3">Bus / Route</th>
                      <th className="px-4 py-3">Shift</th>
                      <th className="px-4 py-3 text-right">Duty</th>
                      <th className="px-4 py-3 text-right">Spread</th>
                      <th className="px-4 py-3 text-right">Cost</th>
                      <th className="px-4 py-3 text-center">MTW Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {result.crew_duties
                      .filter((c) => (crewDepot === 'ALL' || c.depot === crewDepot) && (crewStatus === 'ALL' || c.status === crewStatus))
                      .map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-mono font-bold">{c.id}</td>
                          <td className="px-4 py-2.5">{c.driver} + {c.conductor}</td>
                          <td className="px-4 py-2.5">{c.depot}</td>
                          <td className="px-4 py-2.5 font-mono">{c.bus_id} (Rt {c.route_id})</td>
                          <td className="px-4 py-2.5 font-mono">{c.shift_window}</td>
                          <td className="px-4 py-2.5 text-right font-mono">{c.duty_hrs}h</td>
                          <td className="px-4 py-2.5 text-right font-mono">{c.spread_hrs}h</td>
                          <td className="px-4 py-2.5 text-right font-mono">₹{c.cost_inr.toLocaleString('en-IN')}</td>
                          <td className="px-4 py-2.5 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                c.status === 'Compliant'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : c.status === 'Overtime'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-rose-100 text-rose-700'
                              }`}
                            >
                              {c.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
