import { useMemo, useState, type ReactNode } from "react";
import {
  armyHealth,
  armyPosition,
  armySpeedKmh,
  arrivalTime,
  atWar,
  BUILDING_IDS,
  conditionOf,
  CONVOY,
  fleetHealth,
  fleetPosition,
  fleetSpeedKmh,
  NAVAL,
  seaZoneAt,
  squadronHealth,
  squadronPosition,
  squadronSpeedKmh,
  voyageArrival,
  destination,
  effectiveBuildings,
  formatGameTime,
  healthSpeedFactor,
  MOVEMENT,
  productionType,
  provinceIdAt,
  provinceProductionPerDay,
  UNIT_TYPES,
  WORK_NAMES,
  type Army,
  type BuildingId,
  type GameState,
  type LngLat,
  type ResourceId,
  type UnitTypeId,
  provinceResource,
} from "@waw/shared";
import type { LoadedMap } from "./map/loadMap.js";
import { CategoryIcon, type CategoryIconId } from "./ui/CategoryIcon.js";
import { formatAmount, realKmh } from "./ui/format.js";
import { ResourceIcon } from "./ui/ResourceIcon.js";

// Liste della nazione (30/11/2026, come nel gioco di riferimento): tutte le forze (armate, aerei, navi) e tutte le province in una tabella
// ordinabile per colonna; toccando una riga si va sul posto e la si seleziona.

export type ListKind = "armies" | "provinces";

// --- Tabella ordinabile ----------------------------------------------------

interface Column<T> {
  id: string;
  label: string;
  title?: string;
  /** Valore per ordinare (assente: colonna non ordinabile). */
  sort?(row: T): number | string;
  cell(row: T): ReactNode;
  /** Allineata a sinistra (testo) invece che a destra (numeri). */
  left?: boolean;
}

function SortableTable<T>({ rows, columns, rowKey, initial, onRow }: { rows: T[]; columns: Column<T>[]; rowKey(row: T): string; initial: { id: string; desc: boolean }; onRow(row: T): void }) {
  const [sort, setSort] = useState(initial);
  const sorted = useMemo(() => {
    const col = columns.find((c) => c.id === sort.id);
    if (!col?.sort) return rows;
    const key = col.sort;
    return [...rows].sort((a, b) => {
      const x = key(a);
      const y = key(b);
      const d = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "it");
      return sort.desc ? -d : d;
    });
  }, [rows, columns, sort]);
  return (
    <table className="stats list-table">
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.id} title={c.title} className={c.left ? "left" : undefined}>
              {c.sort ? (
                <button
                  className={sort.id === c.id ? "sort active" : "sort"}
                  onClick={() => setSort(sort.id === c.id ? { id: c.id, desc: !sort.desc } : { id: c.id, desc: false })}
                >
                  {c.label}
                  {sort.id === c.id && <span aria-hidden>{sort.desc ? " ▾" : " ▴"}</span>}
                </button>
              ) : (
                c.label
              )}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sorted.map((r) => (
          <tr key={rowKey(r)} className="clickable" onClick={() => onRow(r)}>
            {columns.map((c) => (
              <td key={c.id} className={c.left ? "left" : undefined}>
                {c.cell(r)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// --- Pannello ----------------------------------------------------------------

interface ListsPanelProps {
  map: LoadedMap;
  game: GameState;
  now: number;
  kind: ListKind;
  /** Armate in combattimento adesso. */
  engaged: ReadonlySet<string>;
  /** Toccata una riga della lista Armate: armata, squadriglia o flotta (anche trasporto o convoglio). */
  onSelectForce(kind: ForceKind, id: string, at: LngLat): void;
  onSelectProvince(id: string): void;
  onClose(): void;
}

export function ListsPanel({ map, game, now, kind, engaged, onSelectForce, onSelectProvince, onClose }: ListsPanelProps) {
  return (
    <aside className="panel panel-wide" aria-label={kind === "armies" ? "Armate" : "Province"}>
      <header className="panel-header">
        <div>
          <p className="panel-kicker">La tua nazione</p>
          <h2>{kind === "armies" ? "Armate" : "Province"}</h2>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Chiudi">
          ×
        </button>
      </header>
      <div className="panel-body">
        {kind === "armies" ? (
          <ForceList map={map} game={game} now={now} engaged={engaged} onSelect={onSelectForce} />
        ) : (
          <ProvinceList map={map} game={game} onSelect={onSelectProvince} />
        )}
      </div>
    </aside>
  );
}

// --- Armate (tutte le forze) --------------------------------------------------
//
// Come nel gioco di riferimento la lista comprende tutto: armate, trasporti con l'armata a bordo, squadriglie, flotte e
// convogli mercantili, con un filtro Terra / Aria / Mare.

/** Icona della categoria di un'unità di terra: quella dell'edificio che la arruola. */
const CATEGORY_ICON: Partial<Record<BuildingId, CategoryIconId>> = { barracks: "infantry", tankFactory: "armor", artilleryFactory: "artillery" };
const CATEGORY_ORDER: CategoryIconId[] = ["infantry", "armor", "artillery"];

function composition(army: Army): { icon: CategoryIconId; count: number }[] {
  const counts = new Map<CategoryIconId, number>();
  for (const u of army.units) {
    const icon = CATEGORY_ICON[productionType(u.type as UnitTypeId).building] ?? "infantry";
    counts.set(icon, (counts.get(icon) ?? 0) + 1);
  }
  return CATEGORY_ORDER.filter((c) => counts.has(c)).map((icon) => ({ icon, count: counts.get(icon)! }));
}

export type ForceKind = "army" | "squadron" | "fleet";
type Domain = "land" | "air" | "sea";

interface ForceRow {
  /** Cosa si seleziona toccando la riga (un trasporto è una flotta). */
  kind: ForceKind;
  id: string;
  domain: Domain;
  units: { icon: CategoryIconId; count: number }[];
  /** Per ordinare la colonna Unità. */
  size: number;
  /** Nome del tipo di gruppo, per chi non è un'armata (Squadriglia, Flotta, Trasporto, Convoglio). */
  label: string | null;
  at: LngLat;
  place: string;
  health: number;
  kmh: number;
  /** Ordine degli stati: in battaglia, in movimento, al lavoro, in attesa, fermo. */
  rank: number;
  status: string;
}

const DOMAINS: { id: Domain | "all"; label: string }[] = [
  { id: "all", label: "Tutte" },
  { id: "land", label: "Terra" },
  { id: "air", label: "Aria" },
  { id: "sea", label: "Mare" },
];

function forceRows(map: LoadedMap, game: GameState, now: number, engaged: ReadonlySet<string>): ForceRow[] {
  const me = game.playerNation;
  const provinceName = (id: string) => map.provinces.get(id)?.name ?? id;
  const placeOf = (at: LngLat) => {
    const id = provinceIdAt(map.nav, at);
    return id ? provinceName(id) : (seaZoneAt(map.nav, at)?.name ?? "in mare");
  };
  const rows: ForceRow[] = [];

  for (const army of Object.values(game.armies)) {
    if (army.owner !== me) continue;
    const at = armyPosition(army, now);
    const hereId = provinceIdAt(map.nav, at);
    const hereOwner = hereId ? game.provinces[hereId]?.owner : undefined;
    const enemyLand = hereOwner !== undefined && atWar(game, me, hereOwner);
    const kmh = realKmh(armySpeedKmh(army)) * healthSpeedFactor(army) * (enemyLand ? MOVEMENT.enemyTerritorySpeed : 1) * (army.forced ? MOVEMENT.forcedMarchSpeed : 1);
    const target = army.seaPlan?.target ?? destination(army);
    const eta = arrivalTime(army);
    let rank = 4;
    let status = "ferma";
    if (engaged.has(army.id)) {
      rank = 0;
      status = "in battaglia";
    } else if (army.move && army.seaPlan) {
      rank = 1;
      status = `verso il porto di ${provinceName(army.seaPlan.embark)} per imbarcarsi`;
    } else if (army.move && target) {
      rank = 1;
      status = `verso ${placeOf(target)}${eta !== null ? ` · arrivo ${formatGameTime(eta)}` : ""}`;
    } else if (army.halted && target) {
      rank = 1;
      status = `fermata verso ${placeOf(target)}`;
    } else if (army.task) {
      rank = 2;
      status = `${WORK_NAMES[army.task.work]} · fine ${formatGameTime(army.task.finishesAt)}`;
    } else if (army.departure) {
      rank = 3;
      status = `parte ${formatGameTime(army.departure.at)} verso ${placeOf(army.departure.target)}`;
    }
    rows.push({ kind: "army", id: army.id, domain: "land", units: composition(army), size: army.units.length, label: null, at, place: placeOf(at), health: armyHealth(army), kmh, rank, status });
  }

  for (const sq of Object.values(game.squadrons)) {
    if (sq.owner !== me) continue;
    const at = squadronPosition(game, sq, map.data, now);
    const baseName = game.fleets[sq.base] ? "portaerei" : provinceName(sq.base);
    let rank = 4;
    let status = "a terra, pronta al decollo";
    let place = baseName;
    if (sq.road) {
      rank = 1;
      place = placeOf(at);
      status = `convoglio a terra verso ${provinceName(sq.road.to)} · arrivo ${formatGameTime(sq.road.move.times[sq.road.move.times.length - 1]!)}`;
    } else if (sq.patrol && sq.flight) {
      rank = 1;
      place = "in volo";
      status = sq.patrol.since === null ? `verso il punto da pattugliare (${placeOf(sq.patrol.at)})` : `in pattuglia su ${placeOf(sq.patrol.at)} · rientro ${formatGameTime(sq.flight.arriveAt)}`;
    } else if (sq.flight) {
      rank = 1;
      place = "in volo";
      status =
        sq.flight.base === null
          ? `attacco · sul bersaglio ${formatGameTime(sq.flight.arriveAt)}`
          : `verso ${game.fleets[sq.flight.base] ? "la portaerei" : provinceName(sq.flight.base)} · atterra ${formatGameTime(sq.flight.arriveAt)}`;
    } else if (sq.readyAt > now) {
      rank = 3;
      status = `rifornimento · pronta ${formatGameTime(sq.readyAt)}`;
    } else if (sq.mission) {
      rank = 2;
      status = "attacco ordinato";
    }
    rows.push({
      kind: "squadron",
      id: sq.id,
      domain: "air",
      units: [{ icon: "air", count: sq.aircraft.length }],
      size: sq.aircraft.length,
      label: "Squadriglia",
      at,
      place,
      health: squadronHealth(sq),
      kmh: realKmh(squadronSpeedKmh(sq)),
      rank,
      status,
    });
  }

  for (const fleet of Object.values(game.fleets)) {
    if (fleet.owner !== me) continue;
    const at = fleetPosition(fleet, now);
    const arrival = voyageArrival(fleet);
    const place = fleet.port ? provinceName(fleet.port) : placeOf(at);
    if (fleet.transport) {
      const tr = fleet.transport;
      const status =
        tr.phase === "boarding"
          ? `imbarco nel porto di ${provinceName(tr.embark)} · parte ${formatGameTime(tr.until)}`
          : tr.phase === "landing"
            ? `sbarco · a terra ${formatGameTime(tr.until)}`
            : tr.phase === "afloat"
              ? "in mare · in attesa di ordini"
              : tr.atSea
                ? `in mare${arrival !== null ? ` · arriva ${formatGameTime(arrival)}` : ""}`
                : `in mare verso ${placeOf(tr.landPoint)}${arrival !== null ? ` · sbarco ${formatGameTime(arrival)}` : ""}`;
      rows.push({
        kind: "fleet",
        id: fleet.id,
        domain: "land",
        units: composition(tr.army),
        size: tr.army.units.length,
        label: "Trasporto",
        at,
        place,
        health: armyHealth(tr.army),
        kmh: NAVAL.transportKmh,
        rank: engaged.has(fleet.id) ? 0 : 1,
        status,
      });
      continue;
    }
    if (fleet.convoy) {
      const c = fleet.convoy;
      rows.push({
        kind: "fleet",
        id: fleet.id,
        domain: "sea",
        units: [{ icon: "navy", count: 1 }],
        size: 0,
        label: "Convoglio",
        at,
        place,
        health: c.maxHp > 0 ? c.hp / c.maxHp : 1,
        kmh: CONVOY.kmh,
        rank: 1,
        status: `merci verso ${provinceName(c.to)}${arrival !== null ? ` · arrivo ${formatGameTime(arrival)}` : ""}`,
      });
      continue;
    }
    if (fleet.ships.length === 0) continue;
    const status = fleet.voyage
      ? `verso ${placeOf(fleet.voyage.points[fleet.voyage.points.length - 1]!)}${arrival !== null ? ` · arrivo ${formatGameTime(arrival)}` : ""}`
      : fleet.port
        ? "in porto"
        : "ferma in mare";
    rows.push({
      kind: "fleet",
      id: fleet.id,
      domain: "sea",
      units: [{ icon: "navy", count: fleet.ships.length }],
      size: fleet.ships.length,
      label: "Flotta",
      at,
      place,
      health: fleetHealth(fleet),
      kmh: realKmh(fleetSpeedKmh(fleet)),
      rank: fleet.voyage ? 1 : 4,
      status,
    });
  }
  return rows.map((r) => ({ ...r, kmh: Math.round(r.kmh * 10) / 10 }));
}

function ForceList({
  map,
  game,
  now,
  engaged,
  onSelect,
}: {
  map: LoadedMap;
  game: GameState;
  now: number;
  engaged: ReadonlySet<string>;
  onSelect(kind: ForceKind, id: string, at: LngLat): void;
}) {
  const [domain, setDomain] = useState<Domain | "all">("all");
  const all = forceRows(map, game, now, engaged);
  const rows = domain === "all" ? all : all.filter((r) => r.domain === domain);

  const columns: Column<ForceRow>[] = [
    {
      id: "units",
      label: "Unità",
      left: true,
      sort: (r) => r.size,
      cell: (r) => (
        <span className="list-units">
          {r.units.map((c) => (
            <span key={c.icon} className="list-unit">
              <CategoryIcon icon={c.icon} />
              {c.icon === "navy" && r.label === "Convoglio" ? "" : c.count}
            </span>
          ))}
          {r.label && <span className="muted small">{r.label}</span>}
        </span>
      ),
    },
    {
      id: "health",
      label: "Vita",
      sort: (r) => r.health,
      cell: (r) => <span className={r.health < MOVEMENT.lowHealthBelow ? "bad" : undefined}>{Math.round(r.health * 100)}%</span>,
    },
    { id: "speed", label: "km/h", title: "Velocità adesso (le armate con i rallentamenti)", sort: (r) => r.kmh, cell: (r) => r.kmh.toLocaleString("it-IT") },
    { id: "place", label: "Dove", left: true, sort: (r) => r.place, cell: (r) => r.place },
    { id: "status", label: "Stato", left: true, sort: (r) => r.rank, cell: (r) => <span className={r.rank === 0 ? "bad" : "muted"}>{r.status}</span> },
  ];

  const count = (d: Domain) => all.filter((r) => r.domain === d).length;
  const fighting = all.filter((r) => r.rank === 0).length;
  return (
    <>
      <div className="list-toolbar">
        <span className="muted small">
          {count("land")} a terra · {count("air")} in aria · {count("sea")} in mare
          {fighting > 0 ? ` · ${fighting} in battaglia` : ""}
        </span>
        <span className="list-filter" role="group" aria-label="Filtro">
          {DOMAINS.map((d) => (
            <button key={d.id} className={domain === d.id ? "active" : undefined} aria-pressed={domain === d.id} onClick={() => setDomain(d.id)}>
              {d.label}
            </button>
          ))}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="muted">
          {domain === "air" ? "Nessuna squadriglia." : domain === "sea" ? "Nessuna nave." : "Nessuna armata."} Si producono nelle città (Produzione).
        </p>
      ) : (
        <SortableTable rows={rows} columns={columns} rowKey={(r) => `${r.kind}:${r.id}`} initial={{ id: "status", desc: false }} onRow={(r) => onSelect(r.kind, r.id, r.at)} />
      )}
    </>
  );
}

// --- Province -------------------------------------------------------------------

/** Nomi brevi degli edifici per la lista. */
const SHORT: Record<BuildingId, string> = {
  barracks: "Caserma",
  tankFactory: "Corazzati",
  artilleryFactory: "Artiglieria",
  aircraftFactory: "Aerei",
  shipyard: "Cantiere",
  recruitmentOffice: "Reclutamento",
  propaganda: "Propaganda",
  industry: "Industria",
  syntheticFuel: "Sintetico",
  fortifications: "Fortificazioni",
  airfield: "Aeroporto",
  port: "Porto",
};

interface ProvinceRow {
  id: string;
  name: string;
  city: boolean;
  capital: boolean;
  morale: number;
  resource: ResourceId | null;
  /** Produzione al giorno della risorsa principale. */
  amount: number;
  money: number;
  buildings: { id: BuildingId; level: number; condition: number }[];
  /** Livelli di edifici in tutto (per ordinare). */
  levels: number;
  work: string;
}

function ProvinceList({ map, game, onSelect }: { map: LoadedMap; game: GameState; onSelect(id: string): void }) {
  const [citiesOnly, setCitiesOnly] = useState(false);
  const me = game.playerNation;
  const all: ProvinceRow[] = [];
  for (const [id, ps] of Object.entries(game.provinces)) {
    if (ps.owner !== me) continue;
    const province = map.provinces.get(id);
    if (!province) continue;
    const prod = provinceProductionPerDay(province, ps, effectiveBuildings(game, id));
    const levels = game.buildings[id] ?? {};
    const buildings = BUILDING_IDS.filter((b) => (levels[b] ?? 0) > 0).map((b) => ({ id: b, level: levels[b]!, condition: conditionOf(game, id, b) }));
    const works: string[] = [];
    const c = game.construction[id];
    if (c) works.push(`${c.repair ? "riparazione" : SHORT[c.building]}${c.repair ? ` ${SHORT[c.building]}` : ` liv. ${c.level}`} · fine ${formatGameTime(c.finishesAt)}`);
    const queue = game.production[id] ?? [];
    if (queue.length > 0) {
      const first = queue.find((q) => q.finishesAt !== null) ?? queue[0]!;
      works.push(`${productionType(first.unitType).name}${queue.length > 1 ? ` +${queue.length - 1}` : ""}${first.finishesAt !== null ? ` · pronta ${formatGameTime(first.finishesAt)}` : ""}`);
    }
    all.push({
      id,
      name: province.name,
      city: province.type === "urban",
      capital: province.isCapital ?? false,
      morale: ps.morale,
      resource: provinceResource(province, ps) ?? null,
      amount: provinceResource(province, ps) ? (prod[provinceResource(province, ps)!] ?? 0) : 0,
      money: prod.money ?? 0,
      buildings,
      levels: buildings.reduce((n, b) => n + b.level, 0),
      work: works.join(" · "),
    });
  }
  const rows = citiesOnly ? all.filter((r) => r.city) : all;

  const columns: Column<ProvinceRow>[] = [
    {
      id: "name",
      label: "Provincia",
      left: true,
      sort: (r) => r.name,
      cell: (r) => (
        <span className={r.city ? "list-city" : undefined}>
          {r.capital && <span className="capital-star" aria-label="Capitale">★ </span>}
          {r.name}
        </span>
      ),
    },
    { id: "morale", label: "Morale", sort: (r) => r.morale, cell: (r) => <span className={r.morale < 50 ? "bad" : undefined}>{Math.round(r.morale)}%</span> },
    {
      id: "production",
      label: "Al giorno",
      title: "Produzione al giorno: risorsa principale e denaro",
      sort: (r) => r.amount,
      cell: (r) => (
        <span className="list-production">
          {r.resource && (
            <span>
              <ResourceIcon resource={r.resource} size={14} /> {formatAmount(Math.round(r.amount))}
            </span>
          )}
          {r.money > 0 && (
            <span>
              <ResourceIcon resource="money" size={14} /> {formatAmount(Math.round(r.money))}
            </span>
          )}
        </span>
      ),
    },
    {
      id: "buildings",
      label: "Edifici",
      left: true,
      sort: (r) => r.levels,
      cell: (r) =>
        r.buildings.length === 0 ? (
          <span className="muted">—</span>
        ) : (
          <span className="list-buildings">
            {r.buildings.map((b) => (
              <span key={b.id} className={b.condition < 1 ? "list-building damaged" : "list-building"} title={b.condition < 1 ? `Condizione ${Math.round(b.condition * 100)}%` : undefined}>
                {SHORT[b.id]}
                {b.level > 1 ? ` ${b.level}` : ""}
              </span>
            ))}
          </span>
        ),
    },
    { id: "work", label: "In corso", left: true, sort: (r) => (r.work ? 0 : 1), cell: (r) => <span className="muted">{r.work || "—"}</span> },
  ];

  const cities = all.filter((r) => r.city).length;
  return (
    <>
      <div className="list-toolbar">
        <span className="muted small">
          {all.length} province · {cities} città
        </span>
        <label className="toggle">
          <input type="checkbox" checked={citiesOnly} onChange={(e) => setCitiesOnly(e.target.checked)} /> Solo città
        </label>
      </div>
      <SortableTable rows={rows} columns={columns} rowKey={(r) => r.id} initial={{ id: "name", desc: false }} onRow={(r) => onSelect(r.id)} />
    </>
  );
}
