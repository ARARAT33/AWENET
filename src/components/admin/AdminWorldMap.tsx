import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { feature as topoToGeo } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import {
  Ban,
  Check,
  ChevronRight,
  Cloud,
  Crown,
  Eye,
  Flame,
  Globe,
  Layers,
  Lock,
  MessageCircle,
  Palette,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShoppingBag,
  Snowflake,
  Sparkles,
  Store,
  Sun,
  Trash2,
  Unlock,
  Leaf,
  Flower2,
  Droplets,
  ZoomIn
} from "lucide-react";
import {
  countryFlagEmoji,
  getCountryByCode,
  getCountryByNumericId
} from "../../core/worldCountries";
import {
  SEASONAL_UI_PRESETS,
  type GeoAccessMode,
  type GeoPolicyRecord
} from "../../core/geoControlEngine";

type BaseLayerId = "voyager" | "osm" | "positron" | "dark";

const BASE_LAYERS: Record<BaseLayerId, { label: string; url: string; attribution: string; bg: string }> = {
  voyager: {
    label: "OSM Light",
    url: "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; CARTO',
    bg: "#D8E8F4"
  },
  osm: {
    label: "OpenStreetMap",
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    bg: "#AAD3DF"
  },
  positron: {
    label: "Minimal Light",
    url: "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; CARTO',
    bg: "#E6EEF3"
  },
  dark: {
    label: "Dark Radar",
    url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; CARTO',
    bg: "#0B1320"
  }
};

const QUICK_VIEWS: Array<{ label: string; center: [number, number]; zoom: number }> = [
  { label: "World", center: [24, 14], zoom: 2 },
  { label: "Caucasus", center: [40.5, 44.8], zoom: 6 },
  { label: "Europe", center: [51, 14], zoom: 4 },
  { label: "Americas", center: [16, -78], zoom: 3 },
  { label: "Asia", center: [31, 96], zoom: 3 },
  { label: "Africa", center: [6, 22], zoom: 3 },
  { label: "Oceania", center: [-25, 138], zoom: 4 }
];

const CORE_HUBS: Array<{ name: string; code: string; lat: number; lng: number; role: string }> = [
  { name: "Yerevan Core (AM)", code: "AM", lat: 40.18, lng: 44.51, role: "Primary Mesh" },
  { name: "Frankfurt Hub (DE)", code: "DE", lat: 50.11, lng: 8.68, role: "EU Relay" },
  { name: "Ashburn Relay (US)", code: "US", lat: 39.04, lng: -77.49, role: "NA Relay" },
  { name: "Tokyo Edge (JP)", code: "JP", lat: 35.68, lng: 139.69, role: "APAC Edge" },
  { name: "Singapore Edge (SG)", code: "SG", lat: 1.35, lng: 103.82, role: "SEA Relay" },
  { name: "Dubai Node (AE)", code: "AE", lat: 25.2, lng: 55.27, role: "MENA Relay" },
  { name: "London Edge (GB)", code: "GB", lat: 51.51, lng: -0.13, role: "UK Edge" },
  { name: "São Paulo Edge (BR)", code: "BR", lat: -23.55, lng: -46.63, role: "SA Edge" },
  { name: "Sydney Edge (AU)", code: "AU", lat: -33.87, lng: 151.21, role: "OC Edge" }
];

export interface CountryQuickAction {
  type:
    | "select"
    | "preview"
    | "set_mode"
    | "quarantine"
    | "toggle_restriction"
    | "apply_theme"
    | "reset_theme"
    | "reset_policy"
    | "broadcast";
  code: string;
  name: string;
  continentCode: string;
  mode?: GeoAccessMode;
  restrictionKey?: "disableApps" | "disablePublishing" | "disableStore" | "disableMessenger" | "disableCloud";
  presetId?: string;
}

interface CountryProps {
  isoCode: string;
  name: string;
  continentCode: string;
  rawName: string;
}

interface ContextMenuState {
  x: number;
  y: number;
  code: string;
  name: string;
  continentCode: string;
  bounds: L.LatLngBounds | null;
}

type FilterMode = "all" | "rules" | "blocked" | "vip" | "seasonal";

function getCountryStyle(
  isoCode: string,
  isSelected: boolean,
  policy: GeoPolicyRecord | undefined,
  filterMode: FilterMode,
  isDarkBase: boolean
): L.PathOptions {
  const hasPolicy = Boolean(policy);
  const isBlocked = policy?.accessMode === "block_requests";
  const isReadOnly = policy?.accessMode === "read_only";
  const isVip = policy?.accessMode === "privileged_vip";
  const hasTheme = Boolean(policy && policy.uiTheme.presetId !== "default");

  const dimmedByFilter =
    filterMode === "rules"
      ? !hasPolicy
      : filterMode === "blocked"
        ? !isBlocked
        : filterMode === "vip"
          ? !isVip
          : filterMode === "seasonal"
            ? !hasTheme
            : false;

  if (isSelected) {
    return {
      color: "#0F172A",
      weight: 2.6,
      fillColor: isBlocked ? "#F43F5E" : isVip ? "#F59E0B" : hasTheme ? policy!.uiTheme.accentHex : "#2563EB",
      fillOpacity: 0.42
    };
  }

  if (isBlocked) {
    return {
      color: "#BE123C",
      weight: 1.6,
      fillColor: "#F43F5E",
      fillOpacity: dimmedByFilter ? 0.08 : 0.46
    };
  }

  if (isReadOnly) {
    return {
      color: "#B45309",
      weight: 1.5,
      fillColor: "#F59E0B",
      fillOpacity: dimmedByFilter ? 0.06 : 0.36
    };
  }

  if (isVip) {
    return {
      color: "#92400E",
      weight: 1.5,
      fillColor: "#F5C563",
      fillOpacity: dimmedByFilter ? 0.06 : 0.4
    };
  }

  if (hasTheme) {
    return {
      color: policy!.uiTheme.accentHex,
      weight: 1.5,
      fillColor: policy!.uiTheme.accentHex,
      fillOpacity: dimmedByFilter ? 0.06 : 0.32
    };
  }

  if (hasPolicy) {
    return {
      color: "#0284C7",
      weight: 1.3,
      fillColor: "#38BDF8",
      fillOpacity: dimmedByFilter ? 0.05 : 0.24
    };
  }

  return {
    color: isDarkBase ? "#475569" : "#64748B",
    weight: 0.7,
    fillColor: isDarkBase ? "#1E293B" : "#94A3B8",
    fillOpacity: dimmedByFilter ? 0.02 : isDarkBase ? 0.14 : 0.08
  };
}

function modeBadge(policy: GeoPolicyRecord | undefined): { label: string; cls: string } {
  if (!policy) return { label: "Global Default", cls: "bg-slate-100 text-slate-600 border-slate-200" };
  if (policy.accessMode === "block_requests")
    return { label: "Blocked (451)", cls: "bg-rose-50 text-rose-700 border-rose-200" };
  if (policy.accessMode === "read_only")
    return { label: "Read-Only", cls: "bg-amber-50 text-amber-700 border-amber-200" };
  if (policy.accessMode === "privileged_vip")
    return { label: "Privileged VIP", cls: "bg-yellow-50 text-amber-800 border-yellow-300" };
  return { label: "Allowed", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" };
}

function seasonIcon(id: string) {
  switch (id) {
    case "winter":
      return Snowflake;
    case "spring":
      return Flower2;
    case "summer":
      return Sun;
    case "autumn":
      return Leaf;
    case "new_year":
      return Sparkles;
    case "vardavar":
      return Droplets;
    case "armenian_heritage":
      return Flame;
    default:
      return Palette;
  }
}

export function AdminWorldMap({
  selectedCode,
  policies,
  stats,
  onSelectCountry,
  onQuickAction
}: {
  selectedCode: string;
  policies: GeoPolicyRecord[];
  stats: Record<string, { allowed: number; blocked: number; restricted: number }>;
  onSelectCountry: (code: string) => void;
  onQuickAction: (action: CountryQuickAction) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const geoLayerRef = useRef<L.GeoJSON | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const boundsByCodeRef = useRef<Map<string, L.LatLngBounds>>(new Map());

  const [baseLayer, setBaseLayer] = useState<BaseLayerId>("voyager");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [loadingCountries, setLoadingCountries] = useState(true);
  const [countryCount, setCountryCount] = useState(0);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [menuSection, setMenuSection] = useState<"main" | "locks" | "themes">("main");
  const [geoCollection, setGeoCollection] = useState<FeatureCollection<Geometry, CountryProps> | null>(null);

  const policyMap = useMemo(() => {
    const m = new Map<string, GeoPolicyRecord>();
    for (const p of policies) m.set(p.regionCode.toUpperCase(), p);
    return m;
  }, [policies]);

  const policyMapRef = useRef(policyMap);
  policyMapRef.current = policyMap;
  const selectedRef = useRef(selectedCode);
  selectedRef.current = selectedCode;
  const statsRef = useRef(stats);
  statsRef.current = stats;
  const filterRef = useRef(filterMode);
  filterRef.current = filterMode;
  const baseLayerRef = useRef(baseLayer);
  baseLayerRef.current = baseLayer;
  const onSelectRef = useRef(onSelectCountry);
  onSelectRef.current = onSelectCountry;

  // Lazy-load high-resolution Natural Earth 50m world countries (all 241 countries/territories!)
  useEffect(() => {
    let cancelled = false;
    setLoadingCountries(true);
    import("world-atlas/countries-50m.json")
      .then(mod => {
        if (cancelled) return;
        const topology = (mod.default || mod) as unknown as Topology<{
          countries: GeometryCollection<{ name?: string }>;
        }>;
        const rawFc = topoToGeo(topology, topology.objects.countries) as FeatureCollection<
          Geometry,
          { name?: string }
        >;

        const features: Array<Feature<Geometry, CountryProps>> = [];
        const seenCodes = new Set<string>();
        for (const f of rawFc.features) {
          const rawName = String(f.properties?.name || "Unknown");
          const meta = getCountryByNumericId(f.id as string | number | undefined, rawName);
          const isoCode =
            meta?.code ||
            (typeof f.id === "string" && f.id.length === 2
              ? f.id.toUpperCase()
              : rawName.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase() || "XX");
          const name = meta?.name || rawName;
          const continentCode = meta?.continentCode || "GLOBAL";
          seenCodes.add(isoCode);
          features.push({
            type: "Feature",
            id: f.id,
            geometry: f.geometry,
            properties: { isoCode, name, continentCode, rawName }
          });
        }
        setCountryCount(seenCodes.size);
        setGeoCollection({ type: "FeatureCollection", features });
        setLoadingCountries(false);
      })
      .catch(() => {
        if (!cancelled) setLoadingCountries(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Initialize Leaflet OpenStreetMap once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [26, 18],
      zoom: 2,
      minZoom: 1.5,
      maxZoom: 12,
      worldCopyJump: true,
      preferCanvas: true,
      zoomControl: true
    });

    const initial = BASE_LAYERS.voyager;
    tileLayerRef.current = L.tileLayer(initial.url, {
      attribution: initial.attribution,
      maxZoom: 18,
      subdomains: "abc"
    }).addTo(map);

    markersLayerRef.current = L.layerGroup().addTo(map);

    // Suppress native browser menu on map canvas so our custom English menu always wins
    const el = containerRef.current;
    const handleNativeCtx = (e: MouseEvent) => e.preventDefault();
    el.addEventListener("contextmenu", handleNativeCtx);

    map.on("click", () => setContextMenu(null));
    map.on("movestart", () => setContextMenu(null));
    map.on("zoomstart", () => setContextMenu(null));

    mapRef.current = map;

    return () => {
      el.removeEventListener("contextmenu", handleNativeCtx);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      geoLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Switch OpenStreetMap tile layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = BASE_LAYERS[baseLayer];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: 18,
      subdomains: "abc"
    }).addTo(map);
    tileLayerRef.current.bringToBack();
  }, [baseLayer]);

  // Mount interactive GeoJSON polygons for all 241 world countries
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !geoCollection) return;

    if (geoLayerRef.current) {
      map.removeLayer(geoLayerRef.current);
    }
    boundsByCodeRef.current.clear();

    const layer = L.geoJSON<CountryProps>(geoCollection, {
      style: feature => {
        const props = feature?.properties;
        const code = props?.isoCode || "";
        return getCountryStyle(
          code,
          code === selectedRef.current.toUpperCase(),
          policyMapRef.current.get(code),
          filterRef.current,
          baseLayerRef.current === "dark"
        );
      },
      onEachFeature: (feature, leafletLayer) => {
        const props = feature.properties;
        if (!props) return;
        try {
          if ("getBounds" in leafletLayer && typeof leafletLayer.getBounds === "function") {
            const b = leafletLayer.getBounds();
            const existing = boundsByCodeRef.current.get(props.isoCode);
            if (existing) existing.extend(b);
            else boundsByCodeRef.current.set(props.isoCode, b);
          }
        } catch {
          // ignore invalid bounds
        }

        leafletLayer.bindTooltip("", {
          sticky: true,
          direction: "top",
          opacity: 0.96,
          className: "aw-osm-tooltip"
        });

        leafletLayer.on("mouseover", () => {
          const p = policyMapRef.current.get(props.isoCode);
          const s = statsRef.current[props.isoCode];
          const flag = countryFlagEmoji(props.isoCode);
          const modeLabel = p ? p.accessMode.replace(/_/g, " ").toUpperCase() : "GLOBAL DEFAULT";
          const themeLabel =
            p && p.uiTheme.presetId !== "default"
              ? `${p.uiTheme.customName || p.uiTheme.presetId} (${p.uiTheme.particleEffect})`
              : "Standard";
          const blockedHits = s?.blocked ?? 0;

          leafletLayer.setTooltipContent(
            `<div style="font-family: 'DM Sans', sans-serif; min-width: 170px; padding: 2px 2px;">
              <div style="font-weight: 700; font-size: 12.5px; color: #0F172A; display: flex; align-items: center; gap: 6px;">
                <span style="font-size: 15px;">${flag}</span>
                <span>${props.name}</span>
                <span style="font-family: 'JetBrains Mono', monospace; font-size: 10px; color: #64748B;">${props.isoCode}</span>
              </div>
              <div style="margin-top: 4px; font-size: 10.5px; color: #334155;">
                Mode: <strong>${modeLabel}</strong>
              </div>
              <div style="font-size: 10.5px; color: #475569;">
                Theme: <strong>${themeLabel}</strong>
              </div>
              ${
                blockedHits > 0
                  ? `<div style="font-size: 10.5px; color: #BE123C;">Blocked Hits: <strong>${blockedHits}</strong></div>`
                  : ""
              }
              <div style="margin-top: 4px; font-size: 9.5px; color: #64748B; border-top: 1px solid #E2E8F0; padding-top: 3px;">
                Left-click: Inspect &bull; Right-click: Country Actions
              </div>
            </div>`
          );

          if ("setStyle" in leafletLayer && typeof leafletLayer.setStyle === "function") {
            (leafletLayer as L.Path).setStyle({ weight: 2.3, color: "#0F172A", fillOpacity: 0.45 });
          }
        });

        leafletLayer.on("mouseout", () => {
          layer.resetStyle(leafletLayer);
        });

        leafletLayer.on("click", (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          setContextMenu(null);
          onSelectRef.current(props.isoCode);
        });

        leafletLayer.on("contextmenu", (e: L.LeafletMouseEvent) => {
          L.DomEvent.preventDefault(e.originalEvent);
          L.DomEvent.stopPropagation(e);
          onSelectRef.current(props.isoCode);
          setMenuSection("main");

          const vw = window.innerWidth;
          const vh = window.innerHeight;
          const menuW = 285;
          const menuH = 440;
          const clientX = e.originalEvent.clientX;
          const clientY = e.originalEvent.clientY;
          const clampedX = Math.max(12, Math.min(vw - menuW - 12, clientX));
          const clampedY = Math.max(12, Math.min(vh - menuH - 12, clientY));

          setContextMenu({
            x: clampedX,
            y: clampedY,
            code: props.isoCode,
            name: props.name,
            continentCode: props.continentCode,
            bounds: boundsByCodeRef.current.get(props.isoCode) || null
          });
        });
      }
    }).addTo(map);

    geoLayerRef.current = layer;

    // Render live core relay markers on real coordinates
    if (markersLayerRef.current) {
      markersLayerRef.current.clearLayers();
      for (const hub of CORE_HUBS) {
        const pol = policyMapRef.current.get(hub.code);
        const dotColor =
          pol?.accessMode === "block_requests"
            ? "#F43F5E"
            : pol?.accessMode === "privileged_vip"
              ? "#F59E0B"
              : "#0E8F63";
        const marker = L.circleMarker([hub.lat, hub.lng], {
          radius: 5,
          color: "#FFFFFF",
          weight: 1.5,
          fillColor: dotColor,
          fillOpacity: 0.95
        }).bindTooltip(`<strong>${hub.name}</strong><br/>${hub.role}`, { direction: "top" });
        marker.on("click", () => onSelectRef.current(hub.code));
        marker.addTo(markersLayerRef.current);
      }
    }
  }, [geoCollection]);

  // Re-style country polygons instantaneously whenever policies, selection, filter, or base map changes
  useEffect(() => {
    const layer = geoLayerRef.current;
    if (!layer) return;
    layer.setStyle(feature => {
      const code = (feature?.properties as CountryProps | undefined)?.isoCode || "";
      return getCountryStyle(
        code,
        code === selectedCode.toUpperCase(),
        policyMap.get(code),
        filterMode,
        baseLayer === "dark"
      );
    });
  }, [baseLayer, filterMode, policyMap, selectedCode]);

  // Close context menu on Escape or window scroll
  useEffect(() => {
    if (!contextMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    const onResize = () => setContextMenu(null);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [contextMenu]);

  const flyToCountry = useCallback((code: string) => {
    const map = mapRef.current;
    if (!map) return;
    const b = boundsByCodeRef.current.get(code.toUpperCase());
    if (b && b.isValid()) {
      map.flyToBounds(b, { padding: [36, 36], maxZoom: 6, duration: 0.65 });
    }
  }, []);

  const searchResults = useMemo(() => {
    if (!geoCollection || !searchQuery.trim()) return [];
    const q = searchQuery.trim().toLowerCase();
    const unique = new Map<string, CountryProps>();
    for (const f of geoCollection.features) {
      const p = f.properties;
      if (
        p.name.toLowerCase().includes(q) ||
        p.isoCode.toLowerCase().includes(q) ||
        p.rawName.toLowerCase().includes(q)
      ) {
        if (!unique.has(p.isoCode)) unique.set(p.isoCode, p);
      }
    }
    return Array.from(unique.values()).slice(0, 12);
  }, [geoCollection, searchQuery]);

  const ctxPolicy = contextMenu ? policyMap.get(contextMenu.code.toUpperCase()) : undefined;
  const ctxCountryInfo = contextMenu ? getCountryByCode(contextMenu.code) : null;

  const fireAction = (action: CountryQuickAction) => {
    setContextMenu(null);
    onQuickAction(action);
  };

  const blockedCount = policies.filter(p => p.accessMode === "block_requests").length;
  const vipCount = policies.filter(p => p.accessMode === "privileged_vip").length;
  const seasonalCount = policies.filter(p => p.uiTheme.presetId !== "default").length;

  return (
    <div className="space-y-3">
      {/* Map Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        {/* Search all 241 countries */}
        <div className="relative min-w-[230px] flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7E92A8]" />
          <input
            value={searchQuery}
            onFocus={() => setSearchOpen(true)}
            onBlur={() => setTimeout(() => setSearchOpen(false), 160)}
            onChange={e => {
              setSearchQuery(e.target.value);
              setSearchOpen(true);
            }}
            placeholder={`Search all ${countryCount || 241} countries (e.g. Armenia, Japan, US)…`}
            className="w-full rounded-xl border border-[#223042] bg-[#0D141D] py-2 pl-9 pr-3 text-xs text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
          />
          {searchOpen && searchResults.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-[1200] mt-1 max-h-64 overflow-y-auto rounded-xl border border-[#223042] bg-white p-1 shadow-xl">
              {searchResults.map(item => {
                const pol = policyMap.get(item.isoCode);
                const badge = modeBadge(pol);
                return (
                  <button
                    key={item.isoCode}
                    type="button"
                    onMouseDown={() => {
                      onSelectCountry(item.isoCode);
                      flyToCountry(item.isoCode);
                      setSearchQuery("");
                      setSearchOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-800 hover:bg-slate-100"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="text-base leading-none">{countryFlagEmoji(item.isoCode)}</span>
                      <span className="truncate font-semibold">{item.name}</span>
                      <span className="font-mono text-[10px] text-slate-500">{item.isoCode}</span>
                    </span>
                    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Base Tile Switcher */}
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#223042] bg-[#0D141D] p-1">
          <Layers className="mx-1.5 h-3.5 w-3.5 text-[#7E92A8]" />
          {(Object.keys(BASE_LAYERS) as BaseLayerId[]).map(id => (
            <button
              key={id}
              type="button"
              onClick={() => setBaseLayer(id)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                baseLayer === id
                  ? "bg-[#DFC07A] text-[#0B1017]"
                  : "text-[#8FA2B7] hover:text-[#ECF1F7]"
              }`}
            >
              {BASE_LAYERS[id].label}
            </button>
          ))}
        </div>
      </div>

      {/* Filter & Quick Region Focus Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: `All (${countryCount || 241})` },
              { id: "rules", label: `Active Rules (${policies.length})` },
              { id: "blocked", label: `Blocked (${blockedCount})` },
              { id: "vip", label: `VIP (${vipCount})` },
              { id: "seasonal", label: `Seasonal UI (${seasonalCount})` }
            ] as Array<{ id: FilterMode; label: string }>
          ).map(pill => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilterMode(pill.id)}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                filterMode === pill.id
                  ? "border-[#DFC07A] bg-[#DFC07A]/15 text-[#DFC07A]"
                  : "border-[#223042] bg-[#0D141D] text-[#8FA2B7] hover:text-[#ECF1F7]"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {QUICK_VIEWS.map(v => (
            <button
              key={v.label}
              type="button"
              onClick={() => mapRef.current?.flyTo(v.center, v.zoom, { duration: 0.55 })}
              className="rounded-lg border border-[#223042] bg-[#0D141D] px-2 py-1 text-[10.5px] font-semibold text-[#9EB0C3] hover:border-[#DFC07A] hover:text-[#DFC07A]"
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {/* Leaflet OpenStreetMap Canvas */}
      <div
        className="relative overflow-hidden rounded-2xl border border-[#223042] shadow-sm"
        style={{ backgroundColor: BASE_LAYERS[baseLayer].bg }}
      >
        <div ref={containerRef} className="h-[480px] w-full sm:h-[540px]" />

        {loadingCountries && (
          <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center bg-white/60 backdrop-blur-xs">
            <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-md">
              <RefreshCw className="h-4 w-4 animate-spin text-sky-600" />
              Loading all world country boundaries onto OpenStreetMap…
            </div>
          </div>
        )}

        {/* Map Legend Overlay */}
        <div className="pointer-events-none absolute bottom-3 left-3 z-[450] flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/90 bg-white/92 px-3 py-1.5 text-[10.5px] font-medium text-slate-700 shadow-sm backdrop-blur-md">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> Blocked
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Read-Only
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-yellow-400" /> VIP
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Seasonal / Custom UI
          </span>
          <span className="hidden sm:inline border-l border-slate-300 pl-2 text-slate-500">
            Right-click any country for English actions menu
          </span>
        </div>
      </div>

      {/* Special English-Language Right-Click Context Menu for Countries */}
      {contextMenu && (
        <div
          className="fixed inset-0 z-[2000]"
          onClick={() => setContextMenu(null)}
          onContextMenu={e => {
            e.preventDefault();
            setContextMenu(null);
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{ left: contextMenu.x, top: contextMenu.y }}
            className="fixed w-[285px] overflow-hidden rounded-2xl border border-slate-200 bg-white/98 text-slate-800 shadow-[0_24px_60px_rgba(15,23,42,0.24)] backdrop-blur-xl"
            role="menu"
            aria-label={`Actions for ${contextMenu.name}`}
          >
            {/* Header */}
            <div className="border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white px-3.5 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-2xl leading-none">{countryFlagEmoji(contextMenu.code)}</span>
                  <div className="min-w-0">
                    <div className="truncate font-display text-sm font-bold text-slate-900">
                      {contextMenu.name}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10.5px] font-mono text-slate-500">
                      <span>{contextMenu.code}</span>
                      <span>·</span>
                      <span>{contextMenu.continentCode}</span>
                      {ctxCountryInfo?.nameHy && ctxCountryInfo.nameHy !== contextMenu.name && (
                        <>
                          <span>·</span>
                          <span className="truncate font-sans">{ctxCountryInfo.nameHy}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9.5px] font-bold ${modeBadge(ctxPolicy).cls}`}>
                  {modeBadge(ctxPolicy).label}
                </span>
              </div>

              {/* Section tabs inside menu */}
              <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-0.5 text-[10.5px] font-semibold">
                <button
                  type="button"
                  onClick={() => setMenuSection("main")}
                  className={`rounded-md py-1 transition-colors ${menuSection === "main" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
                >
                  Controls
                </button>
                <button
                  type="button"
                  onClick={() => setMenuSection("locks")}
                  className={`rounded-md py-1 transition-colors ${menuSection === "locks" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
                >
                  Locks
                </button>
                <button
                  type="button"
                  onClick={() => setMenuSection("themes")}
                  className={`rounded-md py-1 transition-colors ${menuSection === "themes" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
                >
                  Themes
                </button>
              </div>
            </div>

            <div className="max-h-[340px] overflow-y-auto p-1.5 text-xs">
              {menuSection === "main" && (
                <div className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() =>
                      fireAction({
                        type: "select",
                        code: contextMenu.code,
                        name: contextMenu.name,
                        continentCode: contextMenu.continentCode
                      })
                    }
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left font-medium hover:bg-slate-100"
                  >
                    <span className="flex items-center gap-2.5">
                      <Server className="h-3.5 w-3.5 text-sky-600" />
                      Inspect Nodes, Sites &amp; Logs
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (contextMenu.bounds?.isValid()) {
                        mapRef.current?.flyToBounds(contextMenu.bounds, { padding: [40, 40], maxZoom: 6, duration: 0.6 });
                      }
                      setContextMenu(null);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left font-medium hover:bg-slate-100"
                  >
                    <ZoomIn className="h-3.5 w-3.5 text-slate-600" />
                    Zoom &amp; Focus on Country
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      fireAction({
                        type: "preview",
                        code: contextMenu.code,
                        name: contextMenu.name,
                        continentCode: contextMenu.continentCode
                      })
                    }
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left font-medium hover:bg-emerald-50 hover:text-emerald-800"
                  >
                    <Eye className="h-3.5 w-3.5 text-emerald-600" />
                    Preview Country UI on My Screen
                  </button>

                  <div className="my-1 border-t border-slate-100" />
                  <div className="px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                    Network Access Policy
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      fireAction({
                        type: "set_mode",
                        code: contextMenu.code,
                        name: contextMenu.name,
                        continentCode: contextMenu.continentCode,
                        mode: "allow"
                      })
                    }
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left font-medium hover:bg-emerald-50 hover:text-emerald-800"
                  >
                    <span className="flex items-center gap-2.5">
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Allow Normal Access
                    </span>
                    {ctxPolicy?.accessMode === "allow" && <span className="text-[10px] font-bold text-emerald-600">Active</span>}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      fireAction({
                        type: "set_mode",
                        code: contextMenu.code,
                        name: contextMenu.name,
                        continentCode: contextMenu.continentCode,
                        mode: "privileged_vip"
                      })
                    }
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left font-medium hover:bg-amber-50 hover:text-amber-900"
                  >
                    <span className="flex items-center gap-2.5">
                      <Crown className="h-3.5 w-3.5 text-amber-600" />
                      Grant VIP Perks (25% Fee Off)
                    </span>
                    {ctxPolicy?.accessMode === "privileged_vip" && <span className="text-[10px] font-bold text-amber-600">Active</span>}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      fireAction({
                        type: "set_mode",
                        code: contextMenu.code,
                        name: contextMenu.name,
                        continentCode: contextMenu.continentCode,
                        mode: "read_only"
                      })
                    }
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left font-medium hover:bg-amber-50 hover:text-amber-900"
                  >
                    <span className="flex items-center gap-2.5">
                      <Lock className="h-3.5 w-3.5 text-amber-600" />
                      Enable Read-Only Mode
                    </span>
                    {ctxPolicy?.accessMode === "read_only" && <span className="text-[10px] font-bold text-amber-600">Active</span>}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      fireAction({
                        type: "set_mode",
                        code: contextMenu.code,
                        name: contextMenu.name,
                        continentCode: contextMenu.continentCode,
                        mode: "block_requests"
                      })
                    }
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left font-semibold text-rose-700 hover:bg-rose-50"
                  >
                    <span className="flex items-center gap-2.5">
                      <Ban className="h-3.5 w-3.5 text-rose-600" />
                      Block All Requests (HTTP 451)
                    </span>
                    {ctxPolicy?.accessMode === "block_requests" && <span className="text-[10px] font-bold text-rose-600">Active</span>}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      fireAction({
                        type: "quarantine",
                        code: contextMenu.code,
                        name: contextMenu.name,
                        continentCode: contextMenu.continentCode
                      })
                    }
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left font-semibold text-rose-800 hover:bg-rose-100/80"
                  >
                    <ShieldAlert className="h-3.5 w-3.5 text-rose-700" />
                    Full Quarantine (Block + Lock All)
                  </button>

                  <div className="my-1 border-t border-slate-100" />

                  <button
                    type="button"
                    onClick={() =>
                      fireAction({
                        type: "broadcast",
                        code: contextMenu.code,
                        name: contextMenu.name,
                        continentCode: contextMenu.continentCode
                      })
                    }
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left font-medium hover:bg-sky-50 hover:text-sky-800"
                  >
                    <Globe className="h-3.5 w-3.5 text-sky-600" />
                    Send Banner Notice to Country
                  </button>

                  {ctxPolicy && (
                    <button
                      type="button"
                      onClick={() =>
                        fireAction({
                          type: "reset_policy",
                          code: contextMenu.code,
                          name: contextMenu.name,
                          continentCode: contextMenu.continentCode
                        })
                      }
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left font-medium text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Reset Country to Global Default
                    </button>
                  )}
                </div>
              )}

              {menuSection === "locks" && (
                <div className="space-y-0.5">
                  <div className="px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                    Toggle Feature Locks for {contextMenu.code}
                  </div>
                  {(
                    [
                      { key: "disableMessenger", label: "Messenger Messaging", icon: MessageCircle },
                      { key: "disableStore", label: "Marketplace Orders", icon: Store },
                      { key: "disablePublishing", label: "Site Publishing", icon: Globe },
                      { key: "disableApps", label: "App Store Installs", icon: ShoppingBag },
                      { key: "disableCloud", label: "Cloud Deployments", icon: Cloud }
                    ] as const
                  ).map(item => {
                    const locked = Boolean(ctxPolicy?.restrictions?.[item.key]);
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() =>
                          fireAction({
                            type: "toggle_restriction",
                            code: contextMenu.code,
                            name: contextMenu.name,
                            continentCode: contextMenu.continentCode,
                            restrictionKey: item.key
                          })
                        }
                        className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left font-medium hover:bg-slate-100"
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon className={`h-3.5 w-3.5 ${locked ? "text-rose-600" : "text-slate-600"}`} />
                          {locked ? `Unlock ${item.label}` : `Lock ${item.label}`}
                        </span>
                        {locked ? (
                          <Lock className="h-3.5 w-3.5 text-rose-600" />
                        ) : (
                          <Unlock className="h-3.5 w-3.5 text-emerald-600" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {menuSection === "themes" && (
                <div className="space-y-0.5">
                  <div className="px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                    Assign Seasonal UI &amp; App Icon to {contextMenu.code}
                  </div>
                  {SEASONAL_UI_PRESETS.filter(p => p.id !== "default").map(p => {
                    const Icon = seasonIcon(p.id);
                    const active = ctxPolicy?.uiTheme?.presetId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          fireAction({
                            type: "apply_theme",
                            code: contextMenu.code,
                            name: contextMenu.name,
                            continentCode: contextMenu.continentCode,
                            presetId: p.id
                          })
                        }
                        className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left font-medium hover:bg-slate-100"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border"
                            style={{ backgroundColor: p.canvasBgHex, borderColor: `${p.accentHex}55` }}
                          >
                            <Icon className="h-3 w-3" />
                          </span>
                          <span className="truncate">{p.label.replace(/\s*\([^)]*\)/, "")}</span>
                        </span>
                        <span
                          className={`shrink-0 h-2.5 w-2.5 rounded-full ${active ? "ring-2 ring-slate-900 ring-offset-1" : ""}`}
                          style={{ backgroundColor: p.accentHex }}
                        />
                      </button>
                    );
                  })}
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={() =>
                      fireAction({
                        type: "reset_theme",
                        code: contextMenu.code,
                        name: contextMenu.name,
                        continentCode: contextMenu.continentCode
                      })
                    }
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left font-medium text-slate-600 hover:bg-slate-100"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Reset Theme to Default
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
