import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Atom,
  Bus,
  CalendarClock,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  GitBranch,
  IndianRupee,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Map as MapIcon,
  MapPin,
  Navigation,
  RefreshCw,
  RotateCcw,
  Route,
  Save,
  ShieldCheck,
  Ticket,
  Timer,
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
  adminLogin,
  adminResetNetwork,
  adminRunOptimization,
  adminSwitchCity,
  adminUploadNetworkFile,
  checkAdminSession,
  clearAdminToken,
  FareConfig,
  fetchAdminFareConfig,
  fetchHealth,
  fetchNetwork,
  getExportUrl,
  NetworkPayload,
  OptimizeResponse,
  queryShortestRoute,
  RouteRecord,
  saveAdminFareConfig,
  ShortestRouteItinerary,
  ShortestRouteResponse,
} from '../api/client';
import { NetworkMap } from './NetworkMap';

type TabKey = 'overview' | 'optimizer' | 'network' | 'vehicles' | 'crew';

interface Props {
  onOpenCommuter: () => void;
}

function fmtTime(mins: number): string {
  const total = Math.round(mins);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

const DEFAULT_FARE: FareConfig = {
  base_fare_inr: 10,
  base_km: 2,
  per_km_inr: 1.6,
  min_fare_inr: 10,
  max_fare_inr: 50,
  express_multiplier: 1.35,
  transfer_discount_pct: 10,
};

export const AdminDashboard: React.FC<Props> = ({ onOpenCommuter }) => {
  const [authChecking, setAuthChecking] = useState(true);
  const [isAdminAuthed, setIsAdminAuthed] = useState(false);
  const [adminUser, setAdminUser] = useState<string>('admin');
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [tab, setTab] = useState<TabKey>('overview');
  const [apiHealthy, setApiHealthy] = useState<boolean | null>(null);
  const [network, setNetwork] = useState<NetworkPayload | null>(null);
  const [routes, setRoutes] = useState<RouteRecord[]>([]);
  const [result, setResult] = useState<OptimizeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingStage, setLoadingStage] = useState('Connecting to FastAPI Quantum Engine…');
  const [datasetLabel, setDatasetLabel] = useState('Visakhapatnam (APSRTC)');
  const [activeCity, setActiveCity] = useState('visakhapatnam');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Quantum & Technical Controls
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

  // Admin Fare Tariff Controls
  const [fareConfig, setFareConfig] = useState<FareConfig>(DEFAULT_FARE);
  const [fareSaving, setFareSaving] = useState(false);
  const [fareSavedMsg, setFareSavedMsg] = useState<string | null>(null);

  // Filters
  const [vehDepot, setVehDepot] = useState('ALL');
  const [crewDepot, setCrewDepot] = useState('ALL');
  const [crewStatus, setCrewStatus] = useState('ALL');

  // Shortest Route Analyzer
  const [originStop, setOriginStop] = useState('');
  const [destStop, setDestStop] = useState('');
  const [routeOptMode, setRouteOptMode] = useState<'fastest' | 'shortest' | 'fewest_transfers'>('fastest');
  const [shortestResult, setShortestResult] = useState<ShortestRouteResponse | null>(null);
  const [selectedItineraryIdx, setSelectedItineraryIdx] = useState(0);
  const [routeSearching, setRouteSearching] = useState(false);
  const [mapPickTarget, setMapPickTarget] = useState<'origin' | 'destination'>('origin');

  const handleAuthError = useCallback((err: unknown) => {
    const msg = err instanceof Error ? err.message : 'Request failed';
    if (msg.toLowerCase().includes('admin') && msg.toLowerCase().includes('auth')) {
      clearAdminToken();
      setIsAdminAuthed(false);
    }
    setErrorMsg(msg);
  }, []);

  const initAdminApp = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setLoadingStage('Checking FastAPI Quantum Backend (port 8000)…');
    try {
      await fetchHealth();
      setApiHealthy(true);
      setLoadingStage('Loading transit network, depots & fare tariffs…');
      const [net, fareRes] = await Promise.all([fetchNetwork(), fetchAdminFareConfig()]);
      setNetwork(net);
      setRoutes(net.routes);
      setFareConfig(fareRes.fare_config);
      if (net.city) setActiveCity(net.city);
      setDatasetLabel(net.city_label || 'Visakhapatnam (APSRTC)');
      if (net.routes[0]) setSelectedRouteId(net.routes[0].id);

      setLoadingStage('Running initial QAOA Quantum Optimization…');
      const initial = await adminRunOptimization({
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
      handleAuthError(err);
    } finally {
      setLoading(false);
    }
  }, [handleAuthError]);

  useEffect(() => {
    let active = true;
    checkAdminSession()
      .then((sess) => {
        if (!active) return;
        if (sess?.authenticated) {
          setIsAdminAuthed(true);
          setAdminUser(sess.username);
        }
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (isAdminAuthed && !result) {
      initAdminApp();
    }
  }, [isAdminAuthed, result, initAdminApp]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await adminLogin(loginUsername, loginPassword);
      setAdminUser(res.username);
      setIsAdminAuthed(true);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Invalid credentials');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = () => {
    clearAdminToken();
    setIsAdminAuthed(false);
    setResult(null);
  };

  const executeSolve = useCallback(
    async (overrideMode?: typeof solverMode, overrideRoutes?: RouteRecord[], stageText?: string) => {
      setLoading(true);
      setLoadingStage(stageText || 'Building QUBO matrix & running Quantum Optimization…');
      setErrorMsg(null);
      try {
        const res = await adminRunOptimization({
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
        handleAuthError(err);
      } finally {
        setLoading(false);
      }
    },
    [
      solverMode,
      scenario,
      alpha,
      beta,
      gamma,
      fleetCap,
      busCap,
      maxPeakHeadway,
      maxRegularDutyHrs,
      qaoaDepthP,
      sqaSlices,
      routes,
      handleAuthError,
    ],
  );

  useEffect(() => {
    if (!network?.nodes) return;
    const ids = Object.keys(network.nodes);
    if (ids.length < 2) return;
    const rec = result?.travel_summary?.recommended_pair;
    const validRec = rec && network.nodes[rec.origin] && network.nodes[rec.destination] && rec.origin !== rec.destination;
    if (!originStop || !network.nodes[originStop]) {
      setOriginStop(validRec ? rec!.origin : ids[0]);
    }
    if (!destStop || !network.nodes[destStop]) {
      setDestStop(validRec ? rec!.destination : ids[ids.length - 1]);
    }
  }, [network?.nodes, result?.travel_summary?.recommended_pair, originStop, destStop]);

  useEffect(() => {
    if (!result || !network?.nodes || !originStop || !destStop) return;
    if (!network.nodes[originStop] || !network.nodes[destStop]) return;
    let cancelled = false;
    setRouteSearching(true);
    queryShortestRoute({
      origin: originStop,
      destination: destStop,
      band_idx: activeBand,
      optimize_for: routeOptMode,
      routes: result.routes,
      route_metrics: result.route_metrics,
    })
      .then((res) => {
        if (!cancelled) {
          setShortestResult(res);
          setSelectedItineraryIdx(0);
        }
      })
      .catch(() => {
        if (!cancelled) setShortestResult(null);
      })
      .finally(() => {
        if (!cancelled) setRouteSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [result, network?.nodes, originStop, destStop, activeBand, routeOptMode]);

  const handleMapSelectStop = useCallback(
    (stopId: string) => {
      if (mapPickTarget === 'origin') {
        setOriginStop(stopId);
        setMapPickTarget('destination');
      } else {
        setDestStop(stopId);
        setMapPickTarget('origin');
      }
    },
    [mapPickTarget],
  );

  const handleSwitchCity = async (cityKey: string) => {
    setLoading(true);
    setLoadingStage(`Switching transit network to ${cityKey.toUpperCase()} & optimizing…`);
    setErrorMsg(null);
    try {
      const res = await adminSwitchCity(cityKey);
      setActiveCity(res.city);
      setRoutes(res.routes);
      setNetwork((prev) => (prev ? { ...prev, city: res.city, city_label: res.city_label, nodes: res.nodes, routes: res.routes } : prev));
      setDatasetLabel(res.city_label);
      setVehDepot('ALL');
      setCrewDepot('ALL');
      setCrewStatus('ALL');
      setOriginStop('');
      setDestStop('');
      setShortestResult(null);
      if (res.routes[0]) setSelectedRouteId(res.routes[0].id);
      await executeSolve(solverMode, res.routes, `Running Quantum Optimization for ${res.city_label}…`);
    } catch (err) {
      handleAuthError(err);
      setLoading(false);
    }
  };

  const handleResetToVizag = async () => {
    setLoading(true);
    setLoadingStage('Resetting network to Visakhapatnam APSRTC & optimizing…');
    setErrorMsg(null);
    try {
      const res = await adminResetNetwork();
      setRoutes(res.routes);
      if (res.nodes) setNetwork((prev) => (prev ? { ...prev, nodes: res.nodes, routes: res.routes } : prev));
      setActiveCity('visakhapatnam');
      setDatasetLabel('Visakhapatnam (APSRTC)');
      setVehDepot('ALL');
      setCrewDepot('ALL');
      setCrewStatus('ALL');
      setOriginStop('');
      setDestStop('');
      setShortestResult(null);
      if (res.routes[0]) setSelectedRouteId(res.routes[0].id);
      await executeSolve(solverMode, res.routes, 'Running Quantum Optimization on Visakhapatnam APSRTC…');
    } catch (err) {
      handleAuthError(err);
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
      const up = await adminUploadNetworkFile(file);
      setRoutes(up.routes);
      if (up.nodes) setNetwork((prev) => (prev ? { ...prev, nodes: up.nodes, routes: up.routes } : prev));
      if (up.city) setActiveCity(up.city);
      setDatasetLabel(`${up.city_label || 'Custom'} · ${file.name} (${up.count} routes)`);
      setVehDepot('ALL');
      setCrewDepot('ALL');
      setCrewStatus('ALL');
      setOriginStop('');
      setDestStop('');
      setShortestResult(null);
      if (up.routes[0]) setSelectedRouteId(up.routes[0].id);
      await executeSolve(solverMode, up.routes, `Optimizing uploaded ${file.name} corridors…`);
    } catch (err) {
      handleAuthError(err);
      setLoading(false);
    }
    e.target.value = '';
  };

  const handleSaveFare = async () => {
    setFareSaving(true);
    setFareSavedMsg(null);
    try {
      const res = await saveAdminFareConfig(fareConfig);
      setFareConfig(res.fare_config);
      setFareSavedMsg('Fare tariff published to Commuter App');
      setTimeout(() => setFareSavedMsg(null), 3500);
    } catch (err) {
      handleAuthError(err);
    } finally {
      setFareSaving(false);
    }
  };

  // ================= ADMIN LOGIN GATE =================
  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4">
        <div className="flex items-center gap-3 text-sm font-semibold text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin text-blue-400" /> Verifying Admin Session…
        </div>
      </div>
    );
  }

  if (!isAdminAuthed) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col justify-center items-center p-4">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-7 space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center">
                <Lock className="w-5 h-5 text-blue-400" />
              </div>
              <div>
                <h1 className="text-base font-extrabold text-white">Transit Admin Portal</h1>
                <p className="text-xs text-slate-400">Quantum Algorithms &amp; Technical Operations</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenCommuter}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Commuter
            </button>
          </div>

          <div className="p-3 rounded-xl bg-blue-950/60 border border-blue-800/60 text-xs text-blue-200 space-y-1">
            <div className="font-bold flex items-center gap-1.5 text-blue-300">
              <Atom className="w-4 h-4" /> Admin-Only Access
            </div>
            <p>
              Only authorized transit engineers can modify QUBO/QAOA/SQA parameters, city networks, vehicle blocks, crew rosters, and ticket fare rules.
            </p>
          </div>

          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <label className="block text-xs">
              <span className="font-semibold text-slate-300">Admin Username</span>
              <input
                type="text"
                required
                value={loginUsername}
                onChange={(e) => setLoginUsername(e.target.value)}
                placeholder="admin"
                className="mt-1.5 w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="block text-xs">
              <span className="font-semibold text-slate-300">Password</span>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="••••••••••••"
                className="mt-1.5 w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
              />
            </label>

            {loginError && (
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs font-semibold text-rose-300">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold text-sm transition flex items-center justify-center gap-2"
            >
              {loggingIn ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
              {loggingIn ? 'Authenticating…' : 'Sign In to Admin Console'}
            </button>
          </form>

          <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
            <span>
              Demo: <code className="text-slate-200 font-mono">admin</code> /{' '}
              <code className="text-slate-200 font-mono">quantum2026</code>
            </span>
            <button
              type="button"
              onClick={() => {
                setLoginUsername('admin');
                setLoginPassword('quantum2026');
              }}
              className="text-blue-400 hover:text-blue-300 font-semibold underline"
            >
              Auto-fill Demo
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ================= AUTHENTICATED ADMIN DASHBOARD =================
  const modeItineraries = shortestResult?.modes || {};
  const primaryModeItinerary =
    (shortestResult?.reachable ? modeItineraries[routeOptMode] ?? shortestResult.best : null) ?? null;

  const activeItineraries: ShortestRouteItinerary[] = shortestResult?.reachable
    ? (() => {
        const list: ShortestRouteItinerary[] = [];
        const seen = new Set<string>();
        const pushUnique = (it?: ShortestRouteItinerary | null) => {
          if (!it) return;
          const sig = `${it.routes_used.join('|')}::${it.path_stops.map((s) => s.id).join('>')}`;
          if (!seen.has(sig)) {
            seen.add(sig);
            list.push(it);
          }
        };
        pushUnique(primaryModeItinerary);
        (shortestResult.alternatives || []).forEach(pushUnique);
        return list;
      })()
    : [];
  const activeShortestItinerary: ShortestRouteItinerary | null =
    activeItineraries[selectedItineraryIdx] ?? primaryModeItinerary ?? null;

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
    { id: 'overview', label: 'Ops Overview', icon: <MapIcon className="w-3.5 h-3.5" /> },
    { id: 'optimizer', label: 'Quantum & Tariff', icon: <Atom className="w-3.5 h-3.5" /> },
    { id: 'network', label: 'Routes & Freq', icon: <GitBranch className="w-3.5 h-3.5" /> },
    { id: 'vehicles', label: 'Vehicle Gantt', icon: <CalendarClock className="w-3.5 h-3.5" /> },
    { id: 'crew', label: 'Crew Roster', icon: <Users className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 bg-slate-900 text-white border-b border-slate-800 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center shrink-0">
              <Atom className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm sm:text-base truncate">Admin · Quantum Transit Ops</span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    apiHealthy ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                  }`}
                >
                  <Activity className="w-3 h-3" />
                  {apiHealthy === null ? 'Connecting…' : apiHealthy ? 'Engine Online' : 'Offline'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate hidden xl:block">
                Signed in as {adminUser} · Dataset: {datasetLabel}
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
              onClick={onOpenCommuter}
              className="whitespace-nowrap inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-semibold text-xs transition"
            >
              <Bus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Commuter View</span>
            </button>
            <button
              onClick={() => executeSolve()}
              disabled={loading || !apiHealthy}
              className="whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-xs transition"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
              {loading ? 'Solving…' : 'Publish QAOA'}
            </button>
            <button
              onClick={handleLogout}
              title="Sign out of Admin Portal"
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Admin Live Control Strip */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-600">Published City Network:</span>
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
            <button
              onClick={handleResetToVizag}
              disabled={loading || !apiHealthy}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
            >
              <RotateCcw className="w-3 h-3" /> Reset Vizag
            </button>
            {loading && (
              <span className="inline-flex items-center gap-1.5 text-indigo-700 font-semibold">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> {loadingStage}
              </span>
            )}
          </div>
          <div className="flex lg:hidden gap-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold ${
                  tab === t.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <span className="text-slate-400 hidden lg:inline">Admin-Only Technical Console · Changes Sync to Commuter App</span>
        </div>
      </div>

      {errorMsg && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center justify-between gap-3">
            <span>{errorMsg}</span>
            <button
              onClick={initAdminApp}
              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold shrink-0"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {!result && (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
              <Atom className={`w-7 h-7 ${loading ? 'animate-spin' : ''}`} />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Initializing Quantum Operations Console</h2>
              <p className="text-xs text-slate-500 mt-1">{loadingStage}</p>
            </div>
            {!loading && (
              <button
                onClick={initAdminApp}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry Connection
              </button>
            )}
          </div>
        )}

        {/* ================= OVERVIEW TAB ================= */}
        {tab === 'overview' && result && network && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  label: 'Avg Travel Time',
                  val: `${result.kpis.avg_travel_time_min ?? 0} min`,
                  diff: +((result.kpis.avg_travel_time_min ?? 0) - (result.baseline_kpis.avg_travel_time_min ?? 0)).toFixed(1),
                  unit: 'm',
                  sub: `${result.kpis.avg_in_vehicle_min ?? 0}m ride · ${result.kpis.avg_wait_min}m wait`,
                  icon: <Timer className="w-4 h-4 text-blue-600" />,
                },
                {
                  label: 'Stop Connectivity',
                  val: `${result.kpis.connectivity_pct ?? 100}%`,
                  diff: 0,
                  unit: '',
                  sub: `${result.kpis.connected_stop_pairs ?? 0}/${result.kpis.total_stop_pairs ?? 0} pairs · ${result.kpis.avg_shortest_dist_km ?? 0} km avg`,
                  icon: <Route className="w-4 h-4 text-teal-600" />,
                },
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
                      : c.label === 'Stop Connectivity'
                        ? c.sub
                        : c.label === 'Avg Travel Time'
                          ? `${c.diff > 0 ? '+' : ''}${c.diff}m vs baseline (${c.sub})`
                          : `${c.diff > 0 ? '+' : ''}${c.diff}${c.unit} vs baseline`}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
                <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold">{datasetLabel} — Technical Network &amp; Load Map</h2>
                    <p className="text-xs text-slate-500">
                      Solver: {result.quantum.backend_used} · Click map stops to set{' '}
                      <button
                        type="button"
                        onClick={() => setMapPickTarget(mapPickTarget === 'origin' ? 'destination' : 'origin')}
                        className="font-bold text-blue-600 underline"
                      >
                        {mapPickTarget === 'origin' ? 'Origin (From)' : 'Destination (To)'}
                      </button>
                    </p>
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
                  shortestPath={activeShortestItinerary}
                  onSelectRoute={setSelectedRouteId}
                  onSelectStop={handleMapSelectStop}
                />
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3.5 flex flex-col">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold flex items-center gap-1.5">
                    <Navigation className="w-4 h-4 text-blue-600" /> Shortest Path Diagnostics
                  </h3>
                  {routeSearching && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />}
                </div>

                <div className="space-y-2 text-xs">
                  <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-1.5">
                    <label className="block min-w-0">
                      <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> From
                      </span>
                      <select
                        value={originStop}
                        onChange={(e) => setOriginStop(e.target.value)}
                        className="mt-1 w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs font-semibold truncate"
                      >
                        {Object.values(network.nodes).map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.id} — {n.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setOriginStop(destStop);
                        setDestStop(originStop);
                      }}
                      className="p-2 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                    </button>
                    <label className="block min-w-0">
                      <span className="text-[11px] font-semibold text-rose-700 flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> To
                      </span>
                      <select
                        value={destStop}
                        onChange={(e) => setDestStop(e.target.value)}
                        className="mt-1 w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs font-semibold truncate"
                      >
                        {Object.values(network.nodes).map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.id} — {n.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-3 gap-1 pt-0.5">
                    {(['fastest', 'shortest', 'fewest_transfers'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setRouteOptMode(m);
                          setSelectedItineraryIdx(0);
                        }}
                        className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                          routeOptMode === m ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {m === 'fastest' ? 'Fastest' : m === 'shortest' ? 'Shortest km' : 'Min Xfer'}
                      </button>
                    ))}
                  </div>
                </div>

                {activeShortestItinerary ? (
                  <div className="space-y-3 flex-1 overflow-y-auto">
                    <div className="p-3 rounded-xl bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200 space-y-1.5">
                      <div className="text-[11px] font-semibold text-blue-700">Avg Travel Time</div>
                      <div className="flex items-baseline justify-between">
                        <div className="text-2xl font-extrabold text-slate-900">
                          {activeShortestItinerary.avg_travel_time_min} min
                        </div>
                        <div className="text-xs font-bold text-slate-700">
                          {activeShortestItinerary.total_dist_km} km · {activeShortestItinerary.transfers} xfer
                        </div>
                      </div>
                      <div className="text-[11px] text-emerald-700 font-semibold">
                        {activeShortestItinerary.time_saved_min >= 0
                          ? `-${activeShortestItinerary.time_saved_min}m vs manual baseline`
                          : `+${Math.abs(activeShortestItinerary.time_saved_min)}m vs manual baseline`}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {activeShortestItinerary.legs.map((leg, i) => (
                        <div key={`${leg.route_id}-${i}`} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs space-y-1">
                          <div className="flex justify-between font-bold text-blue-700">
                            <span>Leg {i + 1}: Route {leg.route_id}</span>
                            <span className="font-mono text-slate-700">{leg.total_min}m (hw {leg.headway_min}m)</span>
                          </div>
                          <div className="text-[11px] text-slate-600 font-mono">{leg.stops.join(' → ')}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                    {shortestResult?.error || 'Select Origin and Destination stops.'}
                  </div>
                )}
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

        {/* ================= QUANTUM OPTIMIZER & FARE TARIFF TAB ================= */}
        {tab === 'optimizer' && result && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-blue-600" /> Quantum &amp; Classical Algorithm Controls
                </h2>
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
                  {loading ? 'Running Quantum Optimization…' : 'Execute & Publish Quantum Schedule'}
                </button>
              </div>

              {/* Admin-Only Commuter Ticket Tariff Config */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Ticket className="w-4 h-4 text-emerald-600" /> Commuter Ticket Tariff Rules
                  </h3>
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">
                    Admin Only
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="block">
                    Base Fare (₹)
                    <input
                      type="number"
                      step="0.5"
                      value={fareConfig.base_fare_inr}
                      onChange={(e) => setFareConfig({ ...fareConfig, base_fare_inr: Number(e.target.value) })}
                      className="mt-1 w-full px-2 py-1 border rounded-lg"
                    />
                  </label>
                  <label className="block">
                    Rate / km (₹)
                    <input
                      type="number"
                      step="0.1"
                      value={fareConfig.per_km_inr}
                      onChange={(e) => setFareConfig({ ...fareConfig, per_km_inr: Number(e.target.value) })}
                      className="mt-1 w-full px-2 py-1 border rounded-lg"
                    />
                  </label>
                  <label className="block">
                    Min Ticket (₹)
                    <input
                      type="number"
                      value={fareConfig.min_fare_inr}
                      onChange={(e) => setFareConfig({ ...fareConfig, min_fare_inr: Number(e.target.value) })}
                      className="mt-1 w-full px-2 py-1 border rounded-lg"
                    />
                  </label>
                  <label className="block">
                    Max Cap (₹)
                    <input
                      type="number"
                      value={fareConfig.max_fare_inr}
                      onChange={(e) => setFareConfig({ ...fareConfig, max_fare_inr: Number(e.target.value) })}
                      className="mt-1 w-full px-2 py-1 border rounded-lg"
                    />
                  </label>
                  <label className="block">
                    AC/Exp Mult
                    <input
                      type="number"
                      step="0.05"
                      value={fareConfig.express_multiplier}
                      onChange={(e) => setFareConfig({ ...fareConfig, express_multiplier: Number(e.target.value) })}
                      className="mt-1 w-full px-2 py-1 border rounded-lg"
                    />
                  </label>
                  <label className="block">
                    Transfer Disc (%)
                    <input
                      type="number"
                      value={fareConfig.transfer_discount_pct}
                      onChange={(e) => setFareConfig({ ...fareConfig, transfer_discount_pct: Number(e.target.value) })}
                      className="mt-1 w-full px-2 py-1 border rounded-lg"
                    />
                  </label>
                </div>
                {fareSavedMsg && (
                  <div className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                    {fareSavedMsg}
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleSaveFare}
                  disabled={fareSaving}
                  className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 transition"
                >
                  <Save className="w-3.5 h-3.5" />
                  {fareSaving ? 'Saving Tariff…' : 'Save & Publish Fare Tariff'}
                </button>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="text-sm font-bold">QUBO Matrix &amp; Quantum Energy Convergence</h3>
                  <span className="text-xs font-mono text-indigo-700 font-semibold">
                    {result.quantum.total_qubits} Qubits · {result.quantum.quadratic_couplings} Couplings
                  </span>
                </div>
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

              {result.quantum.optimal_gammas.length > 0 && (
                <div className="bg-indigo-50 border border-indigo-100 rounded-2xl p-4 text-xs space-y-1">
                  <div className="font-bold text-indigo-900">Variational QAOA Parameters (Backend: {result.quantum.backend_used})</div>
                  <div className="font-mono text-indigo-800">
                    γ = [{result.quantum.optimal_gammas.join(', ')}] · β = [{result.quantum.optimal_betas.join(', ')}]
                  </div>
                </div>
              )}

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
          <div className="space-y-6">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold">Technical Corridors &amp; Headways ({datasetLabel})</h2>
                  <p className="text-xs text-slate-500">Upload a custom .csv, .json, or .geojson network file (Admin Only)</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={handleResetToVizag}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-semibold transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reset to Vizag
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
                      <th className="px-4 py-3">Stops</th>
                      <th className="px-4 py-3 text-right">Dist / Ride</th>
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
                          <td className="px-4 py-3">
                            <div className="font-bold">Route {r.id}</div>
                            <div className="text-[11px] text-slate-500">{r.name}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1">
                              {r.stops.map((sid, idx) => (
                                <React.Fragment key={`${sid}-${idx}`}>
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px] font-semibold text-slate-800">
                                    {sid}
                                  </span>
                                  {idx < r.stops.length - 1 && <ArrowRight className="w-3 h-3 text-slate-400" />}
                                </React.Fragment>
                              ))}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono">
                            <div className="font-semibold">{m?.dist_km ?? 0} km</div>
                            <div className="text-[11px] text-slate-500">{m?.one_way_min ?? 0} min</div>
                          </td>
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
};
