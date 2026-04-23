import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import rawData from "../stahlberater_data.json";
import rawFields from "../stahlberater_fields.json";

type RawSteel = Record<string, unknown>;

type RatingKey = "machinability" | "toughness" | "wear" | "corrosion";
type DetailTab = "properties" | "analysis" | "shop" | "alternatives" | "datasheet";
type SideMode = "detail" | "filter";

type RatingSet = Record<RatingKey, number | null>;
type RatingScoreSet = Record<RatingKey, number>;

interface ShopOption {
  key: string;
  label: string;
  url: string;
}

interface ChemistryEntry {
  element: string;
  min: number | null;
  max: number | null;
  display: string;
}

interface HeatStep {
  label: string;
  value: string;
  note?: string;
}

interface SteelMaterial {
  id: number;
  index: number;
  primary: string;
  title: string;
  shortName: string;
  category: string;
  categoryTags: string[];
  info: string;
  description: string;
  applications: string;
  keywords: string;
  similarity: string;
  substitute: string;
  deliveryHardness: number | null;
  tensileDelivery: number | null;
  workHardness: number | null;
  tensileWork: number | null;
  tempFrom: number | null;
  tempTo: number | null;
  ratingsRaw: RatingSet;
  ratings: RatingScoreSet;
  chemistry: ChemistryEntry[];
  heatTreatment: HeatStep[];
  shopOptions: ShopOption[];
  datasheetUrl: string;
  metaUrl: string;
  searchText: string;
}

interface FilterState {
  deliveryHardnessMax: number;
  tensileDeliveryMin: number;
  workHardnessMin: number;
  workTemperatureMin: number;
  ratings: RatingScoreSet;
  category: string;
  shopOnly: boolean;
  datasheetOnly: boolean;
}

interface RankedMaterial {
  material: SteelMaterial;
  score: number;
  textScore: number;
}

interface MatrixPosition {
  row: number;
  column: number;
  family: "tool" | "hss" | "stainless" | "case";
}

const ratingMeta: Record<RatingKey, { label: string; short: string }> = {
  machinability: { label: "Zerspanbarkeit", short: "Zerspan." },
  toughness: { label: "Zähigkeit", short: "Zähig." },
  wear: { label: "Verschleiß", short: "Verschl." },
  corrosion: { label: "Korrosion", short: "Korr." },
};

const elementOrder = ["C", "Si", "Mn", "Cr", "Mo", "Ni", "V", "W", "Co", "Al", "Cu", "N", "P", "S", "Ti"];

const numberFormat = new Intl.NumberFormat("de-DE", {
  maximumFractionDigits: 2,
});

const rawRows = Array.isArray(rawData) ? (rawData as RawSteel[]) : [];
const fieldRows = Array.isArray(rawFields) ? rawFields : [];
const abramsLogoUrl = "https://de.abrams-industries.com/wp-content/uploads/sites/2/2020/06/Premium-stahl.png";

function cleanText(value: unknown): string {
  return String(value ?? "")
    .replace(/\\n/g, " ")
    .replace(/\n/g, " ")
    .replace(/¡C/g, "°C")
    .replace(/\s+/g, " ")
    .trim();
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const normalized = String(value).replace(",", ".").trim();
  if (normalized === "") {
    return null;
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatNumber(value: number | null, suffix = ""): string {
  if (value === null || Number.isNaN(value)) {
    return "n/a";
  }

  return `${numberFormat.format(value)}${suffix}`;
}

function formatRange(min: number | null, max: number | null, suffix = ""): string {
  if (min === null && max === null) {
    return "n/a";
  }

  if (min !== null && max !== null) {
    if (min === max) {
      return formatNumber(min, suffix);
    }

    if (min === 0) {
      return `bis ${formatNumber(max, suffix)}`;
    }

    return `${formatNumber(min)} bis ${formatNumber(max, suffix)}`;
  }

  if (max !== null) {
    return `bis ${formatNumber(max, suffix)}`;
  }

  return `ab ${formatNumber(min, suffix)}`;
}

function externalUrl(value: unknown): string {
  const url = cleanText(value);
  return /^https?:\/\//i.test(url) ? url : "";
}

function ratingScore(value: unknown): number {
  const raw = toNumber(value);
  if (raw === null) {
    return 1;
  }

  // The legacy data uses 1 as the strongest rating and 6 as the weakest.
  return Math.max(1, Math.min(6, 7 - Math.round(raw)));
}

function categoryTags(value: string): string[] {
  const tags = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((tag) =>
      tag
        .replace("Kaltarbeitsstahlltarbeitsstahl", "Kaltarbeitsstahl")
        .replace("Warmarbeitsstahl ", "Warmarbeitsstahl")
        .trim(),
    );

  return tags.length > 0 ? Array.from(new Set(tags)) : ["Unklassifiziert"];
}

function chemistryDisplay(min: number | null, max: number | null): string {
  if ((min === null || min === 0) && (max === null || max === 0)) {
    return "";
  }

  if (min !== null && min > 0 && max !== null && max > 0) {
    return min === max ? `${formatNumber(min)}%` : `${formatNumber(min)}-${formatNumber(max)}%`;
  }

  if (max !== null && max > 0) {
    return `≤ ${formatNumber(max)}%`;
  }

  if (min !== null && min > 0) {
    return `≥ ${formatNumber(min)}%`;
  }

  return "";
}

function getChemistry(raw: RawSteel): ChemistryEntry[] {
  return elementOrder
    .map((element) => {
      const min = toNumber(raw[`${element}_min`]);
      const max = toNumber(raw[`${element}_max`]);
      const display = chemistryDisplay(min, max);
      return display ? { element, min, max, display } : null;
    })
    .filter((entry): entry is ChemistryEntry => Boolean(entry));
}

function getHeatTreatment(raw: RawSteel): HeatStep[] {
  const steps: HeatStep[] = [
    {
      label: "Härten",
      value: formatRange(toNumber(raw.Haerten_von), toNumber(raw.Haerten_bis), " °C"),
      note: [raw.Abschrecken_1, raw.Abschrecken_2, raw.Abschrecken_3, raw.Abschrecken_4]
        .map(cleanText)
        .filter(Boolean)
        .join(" · "),
    },
    {
      label: "Weichglühen",
      value: formatRange(toNumber(raw.Weichgluehen_von), toNumber(raw.Weichgluehen_bis), " °C"),
      note: [raw.Weichgluehen_Abkuehlen1, raw.Weichgluehen_Abkuehlen2].map(cleanText).filter(Boolean).join(" · "),
    },
    {
      label: "Spannungsarmglühen",
      value: formatRange(toNumber(raw.Spannungsarmgluehen_von), toNumber(raw.Spannungsarmgluehen_bis), " °C"),
      note: cleanText(raw.Spannungsarm_Abkuehlen),
    },
  ];

  return steps.filter((step) => step.value !== "n/a" || step.note);
}

function shopLabel(baseKey: string, rawValue: unknown): string {
  const value = cleanText(rawValue);
  const pretty = baseKey
    .replace(/^Eco_Praez/, "Eco Präzision")
    .replace(/^Hart_Praez/, "Hart Präzision")
    .replace(/^Flach/, "Flachstahl")
    .replace(/^Rund_geschaelt/, "Rund geschält")
    .replace(/^Rund_schwarz/, "Rund schwarz")
    .replace(/^Rund_ueberdreht/, "Rund überdreht")
    .replace(/^Rund_blank/, "Rund blank")
    .replace(/^Rund_ISO/, "Rund ISO")
    .replace(/^Erodierblock/, "Erodierblock")
    .replace(/^P_Plate/, "P-Plate")
    .replace(/_mit$/, " mit Aufmaß")
    .replace(/_ohne$/, " ohne Aufmaß")
    .replace(/_/g, " ");

  if (!value || value === "0") {
    return pretty;
  }

  return /^\d+(\.\d+)?$/.test(value) ? `${pretty} · ${value} mm` : `${pretty} · ${value}`;
}

function getShopOptions(raw: RawSteel): ShopOption[] {
  return Object.keys(raw)
    .filter((key) => key.endsWith("Link"))
    .map((key) => {
      const url = externalUrl(raw[key]);
      if (!url) {
        return null;
      }

      const baseKey = key.replace(/Link$/, "");
      return {
        key,
        label: shopLabel(baseKey, raw[baseKey]),
        url,
      };
    })
    .filter((option): option is ShopOption => Boolean(option));
}

function normalizeMaterial(raw: RawSteel, index: number): SteelMaterial {
  const primary = cleanText(raw.Kloetzchenbezeichnung_1_Zeile) || cleanText(raw.Werkstoffnummer).replace(/^PREMIUM\s+/i, "");
  const title = cleanText(raw.Werkstoffnummer) || (primary ? `PREMIUM ${primary}` : `Werkstoff ${index + 1}`);
  const shortName = cleanText(raw.Kloetzchenbezeichnung_2_Zeile) || cleanText(raw.Kurzname);
  const category = cleanText(raw.Z3) || "Unklassifiziert";
  const description = cleanText(raw.Eigenschaften1);
  const applications = cleanText(raw.Eigenschaften2) || cleanText(raw.Basisdaten_Anwendung);
  const similarity = cleanText(raw.Aehnlichkeit);
  const substitute = cleanText(raw.Substitut);
  const keywordSource = [
    primary,
    title,
    shortName,
    category,
    cleanText(raw.Info),
    description,
    applications,
    cleanText(raw.Eigenschaften3),
    cleanText(raw.Z4),
    similarity,
    substitute,
  ].join(" ");

  const ratingsRaw: RatingSet = {
    machinability: toNumber(raw.Zerspanbarkeit_APS),
    toughness: toNumber(raw.Zaehigkeit),
    wear: toNumber(raw.Verschleissbestaendigkeit),
    corrosion: toNumber(raw.Korrosionsbestaendigkeit),
  };

  const ratings: RatingScoreSet = {
    machinability: ratingScore(raw.Zerspanbarkeit_APS),
    toughness: ratingScore(raw.Zaehigkeit),
    wear: ratingScore(raw.Verschleissbestaendigkeit),
    corrosion: ratingScore(raw.Korrosionsbestaendigkeit),
  };

  return {
    id: toNumber(raw.Werkstoff_ID) ?? index + 1,
    index,
    primary: primary || title,
    title,
    shortName,
    category,
    categoryTags: categoryTags(category),
    info: cleanText(raw.Info),
    description,
    applications,
    keywords: cleanText(raw.Eigenschaften3),
    similarity,
    substitute,
    deliveryHardness: toNumber(raw.Lieferhaerte),
    tensileDelivery: toNumber(raw.Zugfestigkeit_Lieferhaerte),
    workHardness: toNumber(raw.Arbeitshaerte),
    tensileWork: toNumber(raw.Zugfestigkeit_Arbeitshaerte),
    tempFrom: toNumber(raw.Arbeitstemperatur_von),
    tempTo: toNumber(raw.Arbeitstemperatur_bis),
    ratingsRaw,
    ratings,
    chemistry: getChemistry(raw),
    heatTreatment: getHeatTreatment(raw),
    shopOptions: getShopOptions(raw),
    datasheetUrl: externalUrl(raw.Datenblatt),
    metaUrl: externalUrl(raw.MetaURL),
    searchText: keywordSource.toLowerCase(),
  };
}

const materials = rawRows.map(normalizeMaterial).filter((material) => material.primary);

function rangeOf(getValue: (material: SteelMaterial) => number | null, fallbackMin = 0, fallbackMax = 100): { min: number; max: number } {
  const values = materials.map(getValue).filter((value): value is number => value !== null && Number.isFinite(value));
  if (values.length === 0) {
    return { min: fallbackMin, max: fallbackMax };
  }

  return {
    min: Math.floor(Math.min(...values)),
    max: Math.ceil(Math.max(...values)),
  };
}

const ranges = {
  deliveryHardness: rangeOf((material) => material.deliveryHardness, 0, 500),
  tensileDelivery: rangeOf((material) => material.tensileDelivery, 0, 1500),
  workHardness: rangeOf((material) => material.workHardness, 0, 70),
  workTemperature: rangeOf((material) => material.tempTo, 0, 1100),
};

const defaultFilters: FilterState = {
  deliveryHardnessMax: ranges.deliveryHardness.max,
  tensileDeliveryMin: ranges.tensileDelivery.min,
  workHardnessMin: ranges.workHardness.min,
  workTemperatureMin: ranges.workTemperature.min,
  ratings: {
    machinability: 1,
    toughness: 1,
    wear: 1,
    corrosion: 1,
  },
  category: "Alle",
  shopOnly: false,
  datasheetOnly: false,
};

const allCategories = Array.from(new Set(materials.flatMap((material) => material.categoryTags))).sort((a, b) =>
  a.localeCompare(b, "de"),
);

const legacyMatrixRows = [
  ["", "", "", "", "", "", "", "", "1.8550"],
  ["", "", "", "", "", "", "", "", "1.8519"],
  ["", "", "", "", "", "", "", "", "1.7227"],
  ["1.2990 mod.", "1.2714+QT", "1.2361", "1.2312", "", "", "1.4841", "1.4122", "1.7227+QT"],
  ["1.2842", "1.2709 ESU", "1.2360", "1.2311", "1.2083 ESU", "", "1.4571", "1.4112", "1.7225"],
  ["1.2510", "1.2550", "1.2358", "1.2294", "1.2080 mod.", "", "1.4418", "1.4104", "1.7225+QT"],
  ["1.2826", "1.2436", "1.2344", "1.2210", "1.2067", "", "1.4404", "1.4057", "1.7147"],
  ["1.2767", "1.2379", "1.2344 ESU", "1.2162", "1.1730", "HSS 1.3343", "1.4401", "1.4034", "1.7131"],
  ["1.2767 ESU", "1.2367", "1.2343", "1.2099", "1.0570", "HSS PM 30", "1.4305", "1.4031", "1.6587"],
  ["1.2738", "1.2365", "1.2343 ESU", "1.2085", "Toolox 33", "HSS PM 23", "1.4301", "1.4021", "1.6582"],
  ["1.2714", "1.2363", "1.2316", "1.2083", "Toolox 44", "HSS PM 4", "1.4125", "1.4006", "1.6580"],
];

function matrixFamily(column: number): MatrixPosition["family"] {
  if (column === 6) return "hss";
  if (column === 7 || column === 8) return "stainless";
  if (column === 9) return "case";
  return "tool";
}

const legacyMatrixPositions = new Map<string, MatrixPosition>();
legacyMatrixRows.forEach((row, rowIndex) => {
  row.forEach((primary, columnIndex) => {
    if (!primary) return;
    const column = columnIndex + 1;
    legacyMatrixPositions.set(primary, {
      row: rowIndex + 1,
      column,
      family: matrixFamily(column),
    });
  });
});

function averageRating(material: SteelMaterial): number {
  const values = Object.values(material.ratings);
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function scoreText(material: SteelMaterial, query: string): number {
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return 0;
  }

  let score = 0;
  const primary = material.primary.toLowerCase();
  const shortName = material.shortName.toLowerCase();

  for (const token of tokens) {
    if (primary === token || shortName === token) {
      score += 34;
    } else if (primary.startsWith(token) || shortName.startsWith(token)) {
      score += 24;
    } else if (primary.includes(token) || shortName.includes(token)) {
      score += 18;
    } else if (material.searchText.includes(token)) {
      score += 9;
    }
  }

  if (tokens.every((token) => material.searchText.includes(token))) {
    score += 12;
  }

  return score;
}

function hasActiveFilters(filters: FilterState): boolean {
  return (
    filters.deliveryHardnessMax !== defaultFilters.deliveryHardnessMax ||
    filters.tensileDeliveryMin !== defaultFilters.tensileDeliveryMin ||
    filters.workHardnessMin !== defaultFilters.workHardnessMin ||
    filters.workTemperatureMin !== defaultFilters.workTemperatureMin ||
    filters.category !== defaultFilters.category ||
    filters.shopOnly ||
    filters.datasheetOnly ||
    Object.keys(filters.ratings).some((key) => filters.ratings[key as RatingKey] !== defaultFilters.ratings[key as RatingKey])
  );
}

function activeFilterCount(filters: FilterState): number {
  let count = 0;
  if (filters.deliveryHardnessMax !== defaultFilters.deliveryHardnessMax) count += 1;
  if (filters.tensileDeliveryMin !== defaultFilters.tensileDeliveryMin) count += 1;
  if (filters.workHardnessMin !== defaultFilters.workHardnessMin) count += 1;
  if (filters.workTemperatureMin !== defaultFilters.workTemperatureMin) count += 1;
  if (filters.category !== defaultFilters.category) count += 1;
  if (filters.shopOnly) count += 1;
  if (filters.datasheetOnly) count += 1;
  count += Object.keys(filters.ratings).filter(
    (key) => filters.ratings[key as RatingKey] !== defaultFilters.ratings[key as RatingKey],
  ).length;
  return count;
}

function passesFilters(material: SteelMaterial, filters: FilterState): boolean {
  if (filters.category !== "Alle" && !material.categoryTags.includes(filters.category)) {
    return false;
  }

  if (filters.shopOnly && material.shopOptions.length === 0) {
    return false;
  }

  if (filters.datasheetOnly && !material.datasheetUrl) {
    return false;
  }

  if (material.deliveryHardness === null || material.deliveryHardness > filters.deliveryHardnessMax) {
    return false;
  }

  if (material.tensileDelivery === null || material.tensileDelivery < filters.tensileDeliveryMin) {
    return false;
  }

  if (material.workHardness === null || material.workHardness < filters.workHardnessMin) {
    return false;
  }

  if (material.tempTo === null || material.tempTo < filters.workTemperatureMin) {
    return false;
  }

  return (Object.keys(filters.ratings) as RatingKey[]).every((key) => material.ratings[key] >= filters.ratings[key]);
}

function rankMaterial(material: SteelMaterial, filters: FilterState, query: string): RankedMaterial | null {
  const textScore = scoreText(material, query);
  const hasQuery = query.trim().length > 0;

  if (hasQuery && textScore === 0) {
    return null;
  }

  if (!passesFilters(material, filters)) {
    return null;
  }

  const ratingBonus = averageRating(material) * 7;
  const hardnessFit =
    filters.deliveryHardnessMax === defaultFilters.deliveryHardnessMax
      ? 0
      : Math.max(0, 10 - Math.abs((material.deliveryHardness ?? 0) - filters.deliveryHardnessMax) / 20);
  const strengthFit =
    filters.tensileDeliveryMin === defaultFilters.tensileDeliveryMin
      ? 0
      : Math.min(12, ((material.tensileDelivery ?? 0) - filters.tensileDeliveryMin) / 35);
  const temperatureFit =
    filters.workTemperatureMin === defaultFilters.workTemperatureMin
      ? 0
      : Math.min(10, ((material.tempTo ?? 0) - filters.workTemperatureMin) / 45);

  const score = Math.max(1, Math.min(99, Math.round(34 + textScore + ratingBonus + hardnessFit + strengthFit + temperatureFit)));

  return { material, score, textScore };
}

function getRankedMaterials(query: string, filters: FilterState): RankedMaterial[] {
  const active = hasActiveFilters(filters) || query.trim().length > 0;
  return materials
    .map((material) => rankMaterial(material, filters, query))
    .filter((entry): entry is RankedMaterial => Boolean(entry))
    .sort((a, b) => {
      if (!active) {
        return a.material.index - b.material.index;
      }

      return b.score - a.score || b.textScore - a.textScore || a.material.index - b.material.index;
    });
}

function metricLabel(value: number | null, unit: string): string {
  return value === null ? "n/a" : `${numberFormat.format(value)} ${unit}`;
}

function App() {
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<FilterState>(defaultFilters);
  const [selectedId, setSelectedId] = useState<number | null>(materials[0]?.id ?? null);
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [detailTab, setDetailTab] = useState<DetailTab>("properties");
  const [sideMode, setSideMode] = useState<SideMode>("detail");
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const ranked = useMemo(() => getRankedMaterials(query, filters), [query, filters]);
  const selectedMaterial = useMemo(
    () => materials.find((material) => material.id === selectedId) ?? ranked[0]?.material ?? null,
    [ranked, selectedId],
  );
  const compareMaterials = useMemo(
    () => compareIds.map((id) => materials.find((material) => material.id === id)).filter((item): item is SteelMaterial => Boolean(item)),
    [compareIds],
  );

  useEffect(() => {
    if (ranked.length > 0 && selectedId !== null && !ranked.some((entry) => entry.material.id === selectedId)) {
      setSelectedId(ranked[0].material.id);
    }
  }, [ranked, selectedId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping = Boolean(target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }

      if (event.key === "/" && !isTyping) {
        event.preventDefault();
        searchRef.current?.focus();
      }

      if (event.key === "Escape") {
        setMobileFiltersOpen(false);
        setMobileDetailOpen(false);
        if (sideMode === "detail") {
          setSideMode("filter");
        }
      }

      if (!isTyping && (event.key === "ArrowDown" || event.key === "ArrowUp") && ranked.length > 0) {
        event.preventDefault();
        const currentIndex = ranked.findIndex((entry) => entry.material.id === selectedId);
        const direction = event.key === "ArrowDown" ? 1 : -1;
        const nextIndex = currentIndex === -1 ? 0 : Math.max(0, Math.min(ranked.length - 1, currentIndex + direction));
        setSelectedId(ranked[nextIndex].material.id);
        setSideMode("detail");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ranked, selectedId, sideMode]);

  const selectMaterial = (material: SteelMaterial) => {
    setSelectedId(material.id);
    setDetailTab("properties");
    setSideMode("detail");
    setMobileFiltersOpen(false);
    setMobileDetailOpen(true);
  };

  const resetFilters = () => {
    setFilters(defaultFilters);
    setQuery("");
    searchRef.current?.focus();
  };

  const toggleCompare = (id: number) => {
    setCompareIds((current) => {
      if (current.includes(id)) {
        return current.filter((item) => item !== id);
      }

      if (current.length >= 4) {
        return current;
      }

      return [...current, id];
    });
  };

  const activeCount = activeFilterCount(filters);
  const hasDataError = !Array.isArray(rawData) || materials.length === 0;

  if (hasDataError) {
    return (
      <main className="error-screen">
        <div>
          <p className="eyebrow">Datenfehler</p>
          <h1>Stahlberater konnte nicht geladen werden.</h1>
          <p>Bitte pruefe, ob `stahlberater_data.json` ein Array mit Werkstoffen enthaelt.</p>
        </div>
      </main>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img className="brand-logo" src={abramsLogoUrl} alt="ABRAMS Premium Stahl" />
          <div>
            <span>ABRAMS</span>
            <strong>Stahlberater</strong>
          </div>
        </div>

        <div className="search-wrap">
          <span className="search-icon" aria-hidden="true">
            ⌕
          </span>
          <input
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Werkstoff, Kurzname, Anwendung oder Eigenschaft suchen"
            aria-label="Werkstoffe suchen"
          />
          {query && (
            <button className="icon-button" type="button" onClick={() => setQuery("")} aria-label="Suche leeren" title="Suche leeren">
              ×
            </button>
          )}
        </div>

        <div className="top-actions">
          <button className="ghost-button mobile-only" type="button" onClick={() => setMobileFiltersOpen(true)}>
            Filter {activeCount > 0 ? `(${activeCount})` : ""}
          </button>
          <button className="ghost-button" type="button" onClick={resetFilters}>
            Zurücksetzen
          </button>
        </div>
      </header>

      <section className="status-strip" aria-label="Datenstatus">
        <div>
          <strong>{ranked.length}</strong>
          <span>Treffer</span>
        </div>
        <div>
          <strong>{materials.length}</strong>
          <span>Werkstoffe</span>
        </div>
        <div>
          <strong>{fieldRows.length}</strong>
          <span>Datenfelder</span>
        </div>
        <div>
          <strong>{compareIds.length}/4</strong>
          <span>Vergleich</span>
        </div>
      </section>

      <main className="advisor-layout">
        <section className="results-pane" aria-label="Werkstoffliste">
          <div className="section-head">
            <div>
              <p className="eyebrow">Material finden</p>
              <h1>Passende Stähle nach Einsatz, Härte und Leistung</h1>
            </div>
            <div className="active-filter-row">
              {activeCount === 0 && !query ? (
                <span className="chip muted">Alle Werkstoffe</span>
              ) : (
                <>
                  {query && <span className="chip">Suche: {query}</span>}
                  {activeCount > 0 && <span className="chip">{activeCount} Filter aktiv</span>}
                </>
              )}
            </div>
          </div>

          {ranked.length === 0 ? (
            <EmptyState resetFilters={resetFilters} />
          ) : (
            <MaterialMatrix
              ranked={ranked}
              selectedId={selectedMaterial?.id ?? null}
              compareIds={compareIds}
              showScore={activeCount > 0 || query.trim().length > 0}
              onSelect={selectMaterial}
              onToggleCompare={toggleCompare}
            />
          )}

          {compareMaterials.length > 0 && (
            <CompareDock
              materials={compareMaterials}
              onRemove={(id) => toggleCompare(id)}
              onClear={() => setCompareIds([])}
              onSelect={selectMaterial}
            />
          )}
        </section>

        <aside className={`side-panel ${mobileDetailOpen ? "mobile-open" : ""}`} aria-label="Eigenschaften und Filter">
          <div className="panel-toggle" role="tablist" aria-label="Seitenpanel">
            <button type="button" className={sideMode === "detail" ? "active" : ""} onClick={() => setSideMode("detail")}>
              Details
            </button>
            <button type="button" className={sideMode === "filter" ? "active" : ""} onClick={() => setSideMode("filter")}>
              Filter
            </button>
          </div>

          {sideMode === "filter" ? (
            <FilterPanel filters={filters} setFilters={setFilters} resetFilters={resetFilters} />
          ) : (
            <DetailPanel
              material={selectedMaterial}
              detailTab={detailTab}
              setDetailTab={setDetailTab}
              onShowFilters={() => setSideMode("filter")}
              onClose={() => {
                setMobileDetailOpen(false);
                setSideMode("filter");
              }}
            />
          )}
        </aside>
      </main>

      <div className={`mobile-filter-sheet ${mobileFiltersOpen ? "open" : ""}`} aria-hidden={!mobileFiltersOpen}>
        <div className="sheet-backdrop" onClick={() => setMobileFiltersOpen(false)} />
        <div className="sheet-panel" role="dialog" aria-modal="true" aria-label="Filter">
          <div className="sheet-head">
            <strong>Filter</strong>
            <button className="icon-button" type="button" onClick={() => setMobileFiltersOpen(false)} aria-label="Filter schließen">
              ×
            </button>
          </div>
          <FilterPanel filters={filters} setFilters={setFilters} resetFilters={resetFilters} compact />
        </div>
      </div>
    </div>
  );
}

function MaterialMatrix({
  ranked,
  selectedId,
  compareIds,
  showScore,
  onSelect,
  onToggleCompare,
}: {
  ranked: RankedMaterial[];
  selectedId: number | null;
  compareIds: number[];
  showScore: boolean;
  onSelect: (material: SteelMaterial) => void;
  onToggleCompare: (id: number) => void;
}) {
  const fallbackStartRow = legacyMatrixRows.length + 1;

  return (
    <div className="matrix-shell" aria-label="Sortierte Werkstoffmatrix">
      <div className="matrix-rail">
        <span>Werkzeug & Formen</span>
        <span>HSS</span>
        <span>Rostfrei</span>
        <span>Vergütung & Einsatz</span>
      </div>
      <div className="steel-matrix">
        {ranked.map(({ material, score }, fallbackIndex) => {
          const position = legacyMatrixPositions.get(material.primary) ?? {
            row: fallbackStartRow + Math.floor(fallbackIndex / 9),
            column: (fallbackIndex % 9) + 1,
            family: matrixFamily((fallbackIndex % 9) + 1),
          };
          const compared = compareIds.includes(material.id);
          const compareDisabled = !compared && compareIds.length >= 4;
          const style = {
            gridColumn: position.column,
            gridRow: position.row,
            order: position.row * 10 + position.column,
          } satisfies CSSProperties;

          return (
            <MatrixTile
              key={material.id}
              material={material}
              position={position}
              score={score}
              showScore={showScore}
              selected={selectedId === material.id}
              compared={compared}
              compareDisabled={compareDisabled}
              style={style}
              onSelect={() => onSelect(material)}
              onToggleCompare={() => onToggleCompare(material.id)}
            />
          );
        })}
      </div>
    </div>
  );
}

function MatrixTile({
  material,
  position,
  score,
  showScore,
  selected,
  compared,
  compareDisabled,
  style,
  onSelect,
  onToggleCompare,
}: {
  material: SteelMaterial;
  position: MatrixPosition;
  score: number;
  showScore: boolean;
  selected: boolean;
  compared: boolean;
  compareDisabled: boolean;
  style: CSSProperties;
  onSelect: () => void;
  onToggleCompare: () => void;
}) {
  return (
    <article
      className={`matrix-tile family-${position.family} ${selected ? "selected" : ""} ${compared ? "compared" : ""}`}
      style={style}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      aria-pressed={selected}
      title={`${material.title} · ${material.shortName || material.info}`}
    >
      {showScore && <span className="tile-score">{score}%</span>}
      <h2>{material.primary}</h2>
      <p>{material.shortName || material.info || "Werkstoff"}</p>
      <button
        className="tile-compare"
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onToggleCompare();
        }}
        disabled={compareDisabled}
        aria-pressed={compared}
        aria-label={`${material.primary} vergleichen`}
        title={compareDisabled ? "Maximal 4 Werkstoffe im Vergleich" : "Vergleich umschalten"}
      >
        {compared ? "✓" : "+"}
      </button>
    </article>
  );
}

function EmptyState({ resetFilters }: { resetFilters: () => void }) {
  return (
    <div className="empty-state">
      <p className="eyebrow">Kein Treffer</p>
      <h2>Keine Legierung passt zu den aktuellen Vorgaben.</h2>
      <p>Reduziere einzelne Mindestwerte oder starte mit einer breiteren Suche.</p>
      <button className="primary-button" type="button" onClick={resetFilters}>
        Filter zurücksetzen
      </button>
    </div>
  );
}

function MaterialCard({
  material,
  score,
  selected,
  compared,
  compareDisabled,
  onSelect,
  onToggleCompare,
}: {
  material: SteelMaterial;
  score: number;
  selected: boolean;
  compared: boolean;
  compareDisabled: boolean;
  onSelect: () => void;
  onToggleCompare: () => void;
}) {
  return (
    <article
      className={`material-card ${selected ? "selected" : ""}`}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      aria-pressed={selected}
    >
      <div className="card-top">
        <div>
          <h2>{material.primary}</h2>
          <p>{material.shortName || material.info || "Spezialstahl"}</p>
        </div>
        <span className="match-badge">{score}%</span>
      </div>

      <p className="card-category">{material.categoryTags.slice(0, 2).join(" · ")}</p>

      <div className="metric-grid">
        <MetricPill label="Zug" value={metricLabel(material.tensileDelivery, "N/mm²")} />
        <MetricPill label="HRC" value={metricLabel(material.workHardness, "HRC")} />
        <MetricPill label="Temp." value={metricLabel(material.tempTo, "°C")} />
      </div>

      <div className="rating-line">
        <RatingDots value={material.ratings.machinability} label="Zerspanbarkeit" compact />
        <RatingDots value={material.ratings.wear} label="Verschleiß" compact />
      </div>

      <button
        className={`compare-button ${compared ? "active" : ""}`}
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onToggleCompare();
        }}
        disabled={compareDisabled}
        aria-pressed={compared}
        title={compareDisabled ? "Maximal 4 Werkstoffe im Vergleich" : "Vergleich umschalten"}
      >
        {compared ? "✓ Vergleich" : "+ Vergleich"}
      </button>
    </article>
  );
}

function MetricPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric-pill">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function RatingDots({ value, label, compact = false }: { value: number; label: string; compact?: boolean }) {
  return (
    <div className={`rating-dots ${compact ? "compact" : ""}`} aria-label={`${label}: ${value} von 6`}>
      {!compact && <span>{label}</span>}
      <div>
        {Array.from({ length: 6 }, (_, index) => (
          <i key={index} className={index < value ? "filled" : ""} />
        ))}
      </div>
    </div>
  );
}

function FilterPanel({
  filters,
  setFilters,
  resetFilters,
  compact = false,
}: {
  filters: FilterState;
  setFilters: (filters: FilterState | ((current: FilterState) => FilterState)) => void;
  resetFilters: () => void;
  compact?: boolean;
}) {
  const setValue = <K extends keyof FilterState>(key: K, value: FilterState[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const setRating = (key: RatingKey, value: number) => {
    setFilters((current) => ({
      ...current,
      ratings: {
        ...current.ratings,
        [key]: value,
      },
    }));
  };

  return (
    <div className={`filter-panel ${compact ? "compact" : ""}`}>
      <div className="panel-head">
        <div>
          <p className="eyebrow">Eigenschaften</p>
          <h2>Suchprofil</h2>
        </div>
        <button className="icon-button" type="button" onClick={resetFilters} aria-label="Filter zuruecksetzen" title="Filter zuruecksetzen">
          ↺
        </button>
      </div>

      <label className="field-label">
        Kategorie
        <select value={filters.category} onChange={(event) => setValue("category", event.target.value)}>
          <option>Alle</option>
          {allCategories.map((category) => (
            <option key={category}>{category}</option>
          ))}
        </select>
      </label>

      <RangeControl
        label="Lieferhärte max."
        value={filters.deliveryHardnessMax}
        min={ranges.deliveryHardness.min}
        max={ranges.deliveryHardness.max}
        unit="HB"
        onChange={(value) => setValue("deliveryHardnessMax", value)}
      />
      <RangeControl
        label="Zugfestigkeit min."
        value={filters.tensileDeliveryMin}
        min={ranges.tensileDelivery.min}
        max={ranges.tensileDelivery.max}
        unit="N/mm²"
        step={5}
        onChange={(value) => setValue("tensileDeliveryMin", value)}
      />
      <RangeControl
        label="Arbeitshärte min."
        value={filters.workHardnessMin}
        min={ranges.workHardness.min}
        max={ranges.workHardness.max}
        unit="HRC"
        onChange={(value) => setValue("workHardnessMin", value)}
      />
      <RangeControl
        label="Arbeitstemperatur min."
        value={filters.workTemperatureMin}
        min={ranges.workTemperature.min}
        max={ranges.workTemperature.max}
        unit="°C"
        step={10}
        onChange={(value) => setValue("workTemperatureMin", value)}
      />

      <div className="rating-controls">
        {(Object.keys(ratingMeta) as RatingKey[]).map((key) => (
          <RangeControl
            key={key}
            label={`${ratingMeta[key].label} min.`}
            value={filters.ratings[key]}
            min={1}
            max={6}
            unit="/6"
            onChange={(value) => setRating(key, value)}
          />
        ))}
      </div>

      <div className="switch-grid">
        <label className="switch">
          <input type="checkbox" checked={filters.shopOnly} onChange={(event) => setValue("shopOnly", event.target.checked)} />
          <span>Shop verfügbar</span>
        </label>
        <label className="switch">
          <input
            type="checkbox"
            checked={filters.datasheetOnly}
            onChange={(event) => setValue("datasheetOnly", event.target.checked)}
          />
          <span>Datenblatt</span>
        </label>
      </div>
    </div>
  );
}

function RangeControl({
  label,
  value,
  min,
  max,
  unit,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="range-control">
      <span>
        {label}
        <strong>
          {numberFormat.format(value)} {unit}
        </strong>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function DetailPanel({
  material,
  detailTab,
  setDetailTab,
  onShowFilters,
  onClose,
}: {
  material: SteelMaterial | null;
  detailTab: DetailTab;
  setDetailTab: (tab: DetailTab) => void;
  onShowFilters: () => void;
  onClose: () => void;
}) {
  if (!material) {
    return (
      <div className="detail-panel empty">
        <p className="eyebrow">Details</p>
        <h2>Kein Werkstoff ausgewählt</h2>
        <button className="primary-button" type="button" onClick={onShowFilters}>
          Filter öffnen
        </button>
      </div>
    );
  }

  return (
    <div className="detail-panel">
      <div className="detail-hero">
        <div>
          <p className="eyebrow">Premium Stahl</p>
          <h2>{material.title}</h2>
          <p>{material.shortName || material.info}</p>
        </div>
        <div className="detail-actions">
          <button className="icon-button" type="button" onClick={onShowFilters} aria-label="Filter anzeigen" title="Filter anzeigen">
            ⚙
          </button>
          <button className="icon-button close-detail" type="button" onClick={onClose} aria-label="Details schließen" title="Details schließen">
            ×
          </button>
        </div>
      </div>

      <div className="detail-metrics">
        <MetricPill label="Lieferhärte" value={metricLabel(material.deliveryHardness, "HB")} />
        <MetricPill label="Zugfestigkeit" value={metricLabel(material.tensileDelivery, "N/mm²")} />
        <MetricPill label="Arbeitshärte" value={metricLabel(material.workHardness, "HRC")} />
        <MetricPill label="Temperatur" value={formatRange(material.tempFrom, material.tempTo, " °C")} />
      </div>

      <div className="tabs" role="tablist" aria-label="Detailbereiche">
        <TabButton id="properties" label="Eigenschaften" active={detailTab === "properties"} onClick={setDetailTab} />
        <TabButton id="analysis" label="Analyse" active={detailTab === "analysis"} onClick={setDetailTab} />
        <TabButton id="shop" label="Ausführungen" active={detailTab === "shop"} onClick={setDetailTab} />
        <TabButton id="alternatives" label="Alternativen" active={detailTab === "alternatives"} onClick={setDetailTab} />
        <TabButton id="datasheet" label="PDF" active={detailTab === "datasheet"} onClick={setDetailTab} />
      </div>

      <div className="tab-body">
        {detailTab === "properties" && <PropertiesTab material={material} />}
        {detailTab === "analysis" && <AnalysisTab material={material} />}
        {detailTab === "shop" && <ShopTab material={material} />}
        {detailTab === "alternatives" && <AlternativesTab material={material} />}
        {detailTab === "datasheet" && <DatasheetTab material={material} />}
      </div>
    </div>
  );
}

function TabButton({
  id,
  label,
  active,
  onClick,
}: {
  id: DetailTab;
  label: string;
  active: boolean;
  onClick: (id: DetailTab) => void;
}) {
  return (
    <button type="button" className={active ? "active" : ""} onClick={() => onClick(id)} role="tab" aria-selected={active}>
      {label}
    </button>
  );
}

function PropertiesTab({ material }: { material: SteelMaterial }) {
  return (
    <div className="stack">
      <div className="rating-grid">
        {(Object.keys(ratingMeta) as RatingKey[]).map((key) => (
          <RatingDots key={key} value={material.ratings[key]} label={ratingMeta[key].label} />
        ))}
      </div>

      <InfoBlock title="Technische Eigenschaften" body={material.description || material.info || "Keine Beschreibung vorhanden."} />
      <InfoBlock title="Anwendungen" body={material.applications || "Keine Anwendungen hinterlegt."} />
    </div>
  );
}

function AnalysisTab({ material }: { material: SteelMaterial }) {
  return (
    <div className="stack">
      <div className="chemistry-grid">
        {material.chemistry.length > 0 ? (
          material.chemistry.map((entry) => (
            <div key={entry.element} className="chemistry-chip">
              <strong>{entry.element}</strong>
              <span>{entry.display}</span>
            </div>
          ))
        ) : (
          <p className="soft-text">Keine chemische Analyse hinterlegt.</p>
        )}
      </div>

      <div className="heat-list">
        {material.heatTreatment.map((step) => (
          <div key={step.label}>
            <span>{step.label}</span>
            <strong>{step.value}</strong>
            {step.note && <small>{step.note}</small>}
          </div>
        ))}
      </div>
    </div>
  );
}

function ShopTab({ material }: { material: SteelMaterial }) {
  if (material.shopOptions.length === 0) {
    return (
      <div className="empty-mini">
        <h3>Keine Shop-Ausführung verknüpft</h3>
        <p>Für diesen Werkstoff liegt in den Daten keine Kategorie-URL vor.</p>
      </div>
    );
  }

  return (
    <div className="link-list">
      {material.shopOptions.map((option) => (
        <a key={option.key} href={option.url} target="_blank" rel="noreferrer">
          <span>{option.label}</span>
          <strong>Shop öffnen</strong>
        </a>
      ))}
    </div>
  );
}

function AlternativesTab({ material }: { material: SteelMaterial }) {
  return (
    <div className="stack">
      <InfoBlock title="Ähnlichkeit" body={material.similarity || "Keine ähnlichen Werkstoffe hinterlegt."} />
      <InfoBlock title="Substitut" body={material.substitute || "Kein Substitut hinterlegt."} />
      <div className="tag-cloud">
        {material.categoryTags.map((tag) => (
          <span key={tag}>{tag}</span>
        ))}
      </div>
      {material.keywords && <InfoBlock title="Suchbasis" body={material.keywords} />}
    </div>
  );
}

function DatasheetTab({ material }: { material: SteelMaterial }) {
  return (
    <div className="stack">
      <div className="cta-grid">
        {material.datasheetUrl ? (
          <a className="primary-link" href={material.datasheetUrl} target="_blank" rel="noreferrer">
            Datenblatt öffnen
          </a>
        ) : (
          <span className="disabled-link">Kein Datenblatt</span>
        )}
        {material.metaUrl ? (
          <a className="secondary-link" href={material.metaUrl} target="_blank" rel="noreferrer">
            Materialseite öffnen
          </a>
        ) : (
          <span className="disabled-link">Keine Materialseite</span>
        )}
      </div>
      <div className="data-note">
        <strong>Datenstand</strong>
        <span>
          {fieldRows.length} Felder aus JSON/Excel-Export · Werkstoff-ID {material.id}
        </span>
      </div>
    </div>
  );
}

function InfoBlock({ title, body }: { title: string; body: string }) {
  return (
    <section className="info-block">
      <h3>{title}</h3>
      <p>{body}</p>
    </section>
  );
}

function CompareDock({
  materials,
  onRemove,
  onClear,
  onSelect,
}: {
  materials: SteelMaterial[];
  onRemove: (id: number) => void;
  onClear: () => void;
  onSelect: (material: SteelMaterial) => void;
}) {
  return (
    <section className="compare-dock" aria-label="Werkstoffe vergleichen">
      <div className="compare-head">
        <div>
          <p className="eyebrow">Vergleich</p>
          <h2>{materials.length} Werkstoff{materials.length === 1 ? "" : "e"}</h2>
        </div>
        <button className="ghost-button" type="button" onClick={onClear}>
          Leeren
        </button>
      </div>
      <div className="compare-table">
        {materials.map((material) => (
          <article key={material.id}>
            <button className="remove-button" type="button" onClick={() => onRemove(material.id)} aria-label={`${material.primary} entfernen`}>
              ×
            </button>
            <button className="compare-title" type="button" onClick={() => onSelect(material)}>
              <strong>{material.primary}</strong>
              <span>{material.shortName}</span>
            </button>
            <MetricPill label="Zug" value={metricLabel(material.tensileDelivery, "N/mm²")} />
            <MetricPill label="HRC" value={metricLabel(material.workHardness, "HRC")} />
            <RatingDots value={material.ratings.machinability} label={ratingMeta.machinability.short} />
            <RatingDots value={material.ratings.toughness} label={ratingMeta.toughness.short} />
          </article>
        ))}
      </div>
    </section>
  );
}

export default App;
