import { useMemo, useState, type ReactNode } from "react";
import {
  armyHealth,
  armyPosition,
  armySpeedKmh,
  arrivalTime,
  atWar,
  BUILDING_IDS,
  conditionOf,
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
} from "@waw/shared";
import type { LoadedMap } from "./map/loadMap.js";
import { CategoryIcon, type CategoryIconId } from "./ui/CategoryIcon.js";
import { formatAmount, realKmh } from "./ui/format.js";
import { ResourceIcon } from "./ui/ResourceIcon.js";

// Liste della nazione (30/11/2026, come nel gioco di riferimento): tutte le armate e tutte le province in una tabella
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
  onSelectArmy(id: string, at: LngLat): void;
  onSelectProvince(id: string): void;
  onClose(): void;
}

export function ListsPanel({ map, game, now, kind, engaged, onSelectArmy, onSelectProvince, onClose }: ListsPanelProps) {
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
          <ArmyList map={map} game={game} now={now} engaged={engaged} onSelect={onSelectArmy} />
        ) : (
          <ProvinceList map={map} game={game} onSelect={onSelectProvince} />
        )}
      </div>
    </aside>
  );
}

// --- Armate --------------------------------------------------------------------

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

interface ArmyRow {
  army: Army;
  at: LngLat;
  place: string;
  health: number;
  kmh: number;
  /** Ordine degli stati: in battaglia, in marcia, al lavoro, in partenza, ferma. */
  rank: number;
  status: string;
}

function ArmyList({ map, game, now, engaged, onSelect }: { map: LoadedMap; game: GameState; now: number; engaged: ReadonlySet<string>; onSelect(id: string, at: LngLat): void }) {
  const me = game.playerNation;
  const placeOf = (at: LngLat) => {
    const id = provinceIdAt(map.nav, at);
    return id ? (map.provinces.get(id)?.name ?? id) : "—";
  };
  const rows: ArmyRow[] = Object.values(game.armies)
    .filter((a) => a.owner === me)
    .map((army) => {
      const at = armyPosition(army, now);
      const hereId = provinceIdAt(map.nav, at);
      const hereOwner = hereId ? game.provinces[hereId]?.owner : undefined;
      const enemyLand = hereOwner !== undefined && atWar(game, me, hereOwner);
      const kmh =
        realKmh(armySpeedKmh(army)) * healthSpeedFactor(army) * (enemyLand ? MOVEMENT.enemyTerritorySpeed : 1) * (army.forced ? MOVEMENT.forcedMarchSpeed : 1);
      const target = destination(army);
      const eta = arrivalTime(army);
      let rank = 4;
      let status = "ferma";
      if (engaged.has(army.id)) {
        rank = 0;
        status = "in battaglia";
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
      return { army, at, place: placeOf(at), health: armyHealth(army), kmh: Math.round(kmh * 10) / 10, rank, status };
    });

  const columns: Column<ArmyRow>[] = [
    {
      id: "units",
      label: "Unità",
      left: true,
      sort: (r) => r.army.units.length,
      cell: (r) => (
        <span className="list-units">
          {composition(r.army).map((c) => (
            <span key={c.icon} className="list-unit">
              <CategoryIcon icon={c.icon} />
              {c.count}
            </span>
          ))}
        </span>
      ),
    },
    {
      id: "health",
      label: "Vita",
      sort: (r) => r.health,
      cell: (r) => <span className={r.health < MOVEMENT.lowHealthBelow ? "bad" : undefined}>{Math.round(r.health * 100)}%</span>,
    },
    { id: "speed", label: "km/h", title: "Velocità dove si trova adesso", sort: (r) => r.kmh, cell: (r) => r.kmh.toLocaleString("it-IT") },
    { id: "place", label: "Dove", left: true, sort: (r) => r.place, cell: (r) => r.place },
    { id: "status", label: "Stato", left: true, sort: (r) => r.rank, cell: (r) => <span className={r.rank === 0 ? "bad" : "muted"}>{r.status}</span> },
  ];

  if (rows.length === 0) return <p className="muted">Non hai armate. Si arruolano nelle città (Produzione).</p>;
  const total = rows.reduce((n, r) => n + r.army.units.length, 0);
  return (
    <>
      <p className="muted small">
        {rows.length === 1 ? "1 armata" : `${rows.length} armate`} · {total} unità
        {engaged.size > 0 && rows.some((r) => r.rank === 0) ? ` · ${rows.filter((r) => r.rank === 0).length} in battaglia` : ""}
      </p>
      <SortableTable rows={rows} columns={columns} rowKey={(r) => r.army.id} initial={{ id: "status", desc: false }} onRow={(r) => onSelect(r.army.id, r.at)} />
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
      resource: province.resource ?? null,
      amount: province.resource ? (prod[province.resource] ?? 0) : 0,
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
