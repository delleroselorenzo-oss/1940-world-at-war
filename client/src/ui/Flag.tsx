import { createContext, useContext, type ReactNode } from "react";
import { CALENDAR_START } from "@waw/shared";

// Bandiere disegnate in modo semplificato (SVG 30×20, proporzioni uniformi). Quelle che cambiano negli anni dipendono
// dalla data della partita, come i capi (`DATED_FLAGS`): la Germania ha il tricolore nero-bianco-rosso nel 1933 e la
// bandiera con la svastica dal 15/9/1935.

const W = 30;
const H = 20;

function horizontal(colors: string[], weights?: number[]): ReactNode {
  const w = weights ?? colors.map(() => 1);
  const total = w.reduce((a, b) => a + b, 0);
  let y = 0;
  return colors.map((c, i) => {
    const h = (w[i]! / total) * H;
    const rect = <rect key={i} x={0} y={y} width={W} height={h + 0.05} fill={c} />;
    y += h;
    return rect;
  });
}

function vertical(colors: string[]): ReactNode {
  const w = W / colors.length;
  return colors.map((c, i) => <rect key={i} x={i * w} y={0} width={w + 0.05} height={H} fill={c} />);
}

/** Croce scandinava, con bordo opzionale (Norvegia). */
function nordic(bg: string, cross: string, border?: string): ReactNode {
  const x = 9;
  return (
    <>
      <rect width={W} height={H} fill={bg} />
      {border && (
        <>
          <rect x={x - 1} y={0} width={6} height={H} fill={border} />
          <rect x={0} y={H / 2 - 3} width={W} height={6} fill={border} />
        </>
      )}
      <rect x={x} y={0} width={4} height={H} fill={cross} />
      <rect x={0} y={H / 2 - 2} width={W} height={4} fill={cross} />
    </>
  );
}

function star(cx: number, cy: number, r: number, fill: string): ReactNode {
  const points = Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.4;
    return `${cx + rr * Math.cos(a)},${cy + rr * Math.sin(a)}`;
  }).join(" ");
  return <polygon points={points} fill={fill} />;
}

const FLAGS: Record<string, ReactNode> = {
  // Nazioni della mappa del mondo (12/12/2026), com'erano nel 1939 e semplificate allo stesso modo.
  USA: (
    <>
      {horizontal(Array.from({ length: 13 }, (_, i) => (i % 2 === 0 ? "#b22234" : "#fff")))}
      <rect width={13} height={10.8} fill="#3c3b6e" />
      {[2, 5.4, 8.8].flatMap((y) => [2, 5, 8, 11].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r={0.7} fill="#fff" />))}
    </>
  ),
  JPN: (
    <>
      <rect width={W} height={H} fill="#fff" />
      <circle cx={15} cy={10} r={6} fill="#bc002d" />
    </>
  ),
  CHN: (
    <>
      <rect width={W} height={H} fill="#c8102e" />
      <rect width={15} height={10} fill="#1d2f6f" />
      {Array.from({ length: 12 }, (_, i) => (
        <path key={i} d="M7.5 0.9 L8.2 2.9 H6.8 Z" fill="#fff" transform={`rotate(${i * 30} 7.5 5)`} />
      ))}
      <circle cx={7.5} cy={5} r={2} fill="#fff" />
    </>
  ),
  MAN: (
    <>
      <rect width={W} height={H} fill="#f6c700" />
      <rect width={13} height={2.5} fill="#d7141a" />
      <rect y={2.5} width={13} height={2.5} fill="#1c3f94" />
      <rect y={5} width={13} height={2.5} fill="#fff" />
      <rect y={7.5} width={13} height={2.5} fill="#111" />
    </>
  ),
  AUS: (
    <>
      <rect width={W} height={H} fill="#012169" />
      <path d="M0 0 L15 10 M15 0 L0 10" stroke="#fff" strokeWidth={2} />
      <path d="M7.5 0 V10 M0 5 H15" stroke="#fff" strokeWidth={3} />
      <path d="M7.5 0 V10 M0 5 H15" stroke="#c8102e" strokeWidth={1.7} />
      {star(7.5, 15, 2.6, "#fff")}
      {star(23, 4, 1.4, "#fff")}
      {star(19.5, 9, 1.4, "#fff")}
      {star(26.5, 8, 1.4, "#fff")}
      {star(23, 16, 1.4, "#fff")}
    </>
  ),
  NZL: (
    <>
      <rect width={W} height={H} fill="#012169" />
      <path d="M0 0 L15 10 M15 0 L0 10" stroke="#fff" strokeWidth={2} />
      <path d="M7.5 0 V10 M0 5 H15" stroke="#fff" strokeWidth={3} />
      <path d="M7.5 0 V10 M0 5 H15" stroke="#c8102e" strokeWidth={1.7} />
      {star(23, 4, 1.6, "#c8102e")}
      {star(19.5, 9, 1.6, "#c8102e")}
      {star(26.5, 8, 1.6, "#c8102e")}
      {star(23, 16, 1.6, "#c8102e")}
    </>
  ),
  CAN: (
    <>
      <rect width={W} height={H} fill="#c8102e" />
      <rect width={15} height={10} fill="#012169" />
      <path d="M0 0 L15 10 M15 0 L0 10" stroke="#fff" strokeWidth={2} />
      <path d="M7.5 0 V10 M0 5 H15" stroke="#fff" strokeWidth={3} />
      <path d="M7.5 0 V10 M0 5 H15" stroke="#c8102e" strokeWidth={1.7} />
      <path d="M20 6 H25 V11 Q25 14 22.5 15 Q20 14 20 11 Z" fill="#f3d27a" />
    </>
  ),
  BRA: (
    <>
      <rect width={W} height={H} fill="#009739" />
      <path d="M15 2 L27 10 L15 18 L3 10 Z" fill="#fedd00" />
      <circle cx={15} cy={10} r={4} fill="#012169" />
    </>
  ),
  ARG: (
    <>
      {horizontal(["#74acdf", "#fff", "#74acdf"])}
      <circle cx={15} cy={10} r={2} fill="#f6b40e" />
    </>
  ),
  MEX: vertical(["#006341", "#fff", "#c8102e"]),
  CHL: (
    <>
      {horizontal(["#fff", "#d52b1e"])}
      <rect width={10} height={10} fill="#0039a6" />
      {star(5, 5, 3, "#fff")}
    </>
  ),
  COL: horizontal(["#fcd116", "#003893", "#ce1126"], [2, 1, 1]),
  VEN: horizontal(["#ffcc00", "#00247d", "#cf142b"]),
  PER: vertical(["#d91023", "#fff", "#d91023"]),
  EGY: (
    <>
      <rect width={W} height={H} fill="#00733b" />
      <circle cx={13} cy={10} r={6} fill="#fff" />
      <circle cx={15.4} cy={10} r={5} fill="#00733b" />
      {star(17, 10, 1.8, "#fff")}
    </>
  ),
  ETH: horizontal(["#078930", "#fcdd09", "#da121a"]),
  IRN: horizontal(["#239f40", "#fff", "#da0000"]),
  THA: horizontal(["#a51931", "#f4f5f8", "#2d2a4a", "#f4f5f8", "#a51931"], [1, 1, 2, 1, 1]),
  ZAF: horizontal(["#f58220", "#fff", "#00247d"]),
  SVK: horizontal(["#fff", "#0b4ea2", "#ee1c25"]),
  // Stati minori del mondo (13/12/2026), com'erano a giugno 1939: gli stemmi sono ridotti a una macchia di colore.
  AFG: (
    <>
      {vertical(["#000", "#be0000", "#009a44"])}
      <circle cx={15} cy={10} r={3} fill="none" stroke="#fff" strokeWidth={0.9} />
      <path d="M13.4 11.4 V9.6 A1.6 1.6 0 0 1 16.6 9.6 V11.4 Z" fill="#fff" />
    </>
  ),
  // Scritta resa con pochi tratti, sopra la spada.
  SAU: (
    <>
      <rect width={W} height={H} fill="#1c7a3e" />
      <path
        d="M6 5 V9.5 M8.5 5 V9.5 H12 V6.5 M14 5 V9.5 M16 5 V9.5 H19.5 V6 M21.5 5 V9.5 H24 V5 M9 4.5 H11.5 M16.8 4.5 H20"
        fill="none"
        stroke="#fff"
        strokeWidth={1}
      />
      <path d="M6.5 13.4 Q14 15.2 22 14 M20.6 12.6 V15.4 M22 14 H23.8" fill="none" stroke="#fff" strokeWidth={1} />
    </>
  ),
  IRQ: (
    <>
      {horizontal(["#000", "#fff", "#007a3d"])}
      <path d="M0 0 L9 5 V15 L0 20 Z" fill="#ce1126" />
      {star(4.3, 7.2, 1.9, "#fff")}
      {star(4.3, 12.8, 1.9, "#fff")}
    </>
  ),
  YEM: (
    <>
      <rect width={W} height={H} fill="#c8202f" />
      <path d="M7 9.6 Q15 13 23 9.4 M8.6 8.2 L8 11.6" fill="none" stroke="#fff" strokeWidth={1.2} />
      {[[5, 4], [15, 4.4], [25, 4], [6, 16], [24, 16]].map(([x, y]) => (
        <g key={`${x}-${y}`}>{star(x!, y!, 1.5, "#fff")}</g>
      ))}
    </>
  ),
  // Mascate e Oman: tutta rossa fino al 1970.
  OMN: <rect width={W} height={H} fill="#d21034" />,
  NPL: (
    <>
      <rect width={W} height={H} fill="#fff" />
      <path d="M8 1 L22 10 H13.5 L22 19 H8 Z" fill="#dc143c" stroke="#003893" strokeWidth={1.2} />
      <path d="M10 6.4 A2.2 2.2 0 0 0 14.4 6.4 Z" fill="#fff" />
      <circle cx={12} cy={14.4} r={2} fill="#fff" />
    </>
  ),
  // Il Bhutan non aveva ancora una bandiera nazionale: questa è la prima, del 1949.
  BTN: (
    <>
      <path d="M0 0 H30 L0 20 Z" fill="#e8b03c" />
      <path d="M30 0 V20 H0 Z" fill="#a3262a" />
      <path d="M9 14.5 Q11 10.5 14 12 T17 8.5 T21.5 5.5" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" />
    </>
  ),
  TIB: (
    <>
      <rect width={W} height={H} fill="#1d2a78" />
      {Array.from({ length: 6 }, (_, i) => {
        // Dodici raggi dal sole, rossi e blu, solo sopra l'orizzonte.
        const at = (k: number) => `${15 + 40 * Math.cos(Math.PI * (1 + k / 12))},${12 + 40 * Math.sin(Math.PI * (1 + k / 12))}`;
        return <polygon key={i} points={`15,12 ${at(2 * i)} ${at(2 * i + 1)}`} fill="#d1222e" />;
      })}
      <rect y={12} width={W} height={8} fill="#1d2a78" />
      <path d="M2 20 L15 10.5 L28 20 Z" fill="#fff" />
      <circle cx={15} cy={9.5} r={2.6} fill="#f7c600" />
      <path d="M30 0.8 H0.8 V19.2 H30" fill="none" stroke="#f7c600" strokeWidth={1.6} />
    </>
  ),
  // Rossa con lo stemma al centro: la forma non era fissata, si trova anche rettangolare.
  MNG: (
    <>
      <rect width={W} height={H} fill="#c8202f" />
      <g fill="#f3c300">
        <path d="M15 2.6 Q17 5 15 6.2 Q13 5 15 2.6 Z" />
        <circle cx={15} cy={7.6} r={1.2} />
        <rect x={10.6} y={9.4} width={1.8} height={8} />
        <rect x={17.6} y={9.4} width={1.8} height={8} />
        <rect x={13.1} y={9.4} width={3.8} height={1.2} />
        <circle cx={15} cy={13.4} r={1.7} />
        <rect x={13.1} y={16.2} width={3.8} height={1.2} />
      </g>
    </>
  ),
  // 1935-1941: cavaliere su un disco celeste a nuvola.
  TUV: (
    <>
      <rect width={W} height={H} fill="#d02a1e" />
      {Array.from({ length: 5 }, (_, i) => (
        <circle key={i} cx={15} cy={6.8} r={2.6} fill="#5aa9d6" stroke="#f3c300" strokeWidth={0.6} transform={`rotate(${i * 72} 15 10)`} />
      ))}
      <circle cx={15} cy={10} r={3.6} fill="#5aa9d6" />
      <path d="M12 12.6 L13 10 H16.4 L17.8 8.6 L18.4 9.6 L16.8 11 L17.4 12.8 M14.6 10 V7.6" fill="none" stroke="#fff" strokeWidth={1.1} />
    </>
  ),
  ISL: nordic("#02529c", "#dc1e35", "#fff"),
  LBR: (
    <>
      {horizontal(Array.from({ length: 11 }, (_, i) => (i % 2 === 0 ? "#bf0a30" : "#fff")))}
      <rect width={(H * 5) / 11} height={(H * 5) / 11} fill="#002868" />
      {star(4.5, 4.7, 3, "#fff")}
    </>
  ),
  CUB: (
    <>
      {horizontal(["#002a8f", "#fff", "#002a8f", "#fff", "#002a8f"])}
      <polygon points="0,0 15,10 0,20" fill="#cb1515" />
      {star(5, 10, 3, "#fff")}
    </>
  ),
  HTI: (
    <>
      {horizontal(["#00209f", "#d21034"])}
      <rect x={11} y={6.5} width={8} height={7} fill="#fff" />
      <path d="M12.4 12.4 Q15 10.8 17.6 12.4 Z M14.6 11.6 V8.6 H15.4 V11.6 Z M12.8 9 Q15 6.8 17.2 9 Z" fill="#2f7d3b" />
    </>
  ),
  DOM: (
    <>
      <rect width={W} height={H} fill="#fff" />
      <rect width={12.8} height={7.8} fill="#002d62" />
      <rect x={17.2} width={12.8} height={7.8} fill="#ce1126" />
      <rect y={12.2} width={12.8} height={7.8} fill="#ce1126" />
      <rect x={17.2} y={12.2} width={12.8} height={7.8} fill="#002d62" />
      <circle cx={15} cy={10} r={1.5} fill="#2f7d3b" />
    </>
  ),
  GTM: (
    <>
      {vertical(["#5b9bd5", "#fff", "#5b9bd5"])}
      <circle cx={15} cy={10} r={2.4} fill="none" stroke="#3f8f4f" strokeWidth={1.2} />
    </>
  ),
  SLV: (
    <>
      {horizontal(["#1f4aa8", "#fff", "#1f4aa8"])}
      <circle cx={15} cy={10} r={2.1} fill="none" stroke="#2f7d3b" strokeWidth={0.8} />
      <path d="M15 8.6 L16.3 10.9 H13.7 Z" fill="#e0b020" />
    </>
  ),
  HND: (
    <>
      {horizontal(["#1c3f9b", "#fff", "#1c3f9b"])}
      {[[15, 10], [11.5, 8.5], [18.5, 8.5], [11.5, 11.5], [18.5, 11.5]].map(([x, y]) => (
        <g key={`${x}-${y}`}>{star(x!, y!, 1.3, "#1c3f9b")}</g>
      ))}
    </>
  ),
  NIC: (
    <>
      {horizontal(["#3a75c4", "#fff", "#3a75c4"])}
      <path d="M15 7.6 L17.4 11.8 H12.6 Z" fill="#cfe3f5" stroke="#b08a2a" strokeWidth={0.7} />
    </>
  ),
  CRI: horizontal(["#002b7f", "#fff", "#ce1126", "#fff", "#002b7f"], [1, 1, 2, 1, 1]),
  PAN: (
    <>
      <rect width={W} height={H} fill="#fff" />
      <rect x={15} width={15} height={10} fill="#da121a" />
      <rect y={10} width={15} height={10} fill="#072357" />
      {star(7.5, 5.2, 3, "#072357")}
      {star(22.5, 15.2, 3, "#da121a")}
    </>
  ),
  ECU: (
    <>
      {horizontal(["#ffdd00", "#034ea2", "#ed1c24"], [2, 1, 1])}
      <path d="M10.6 6.4 Q15 3.4 19.4 6.4 L17 7.6 H13 Z" fill="#4a3a28" />
      <ellipse cx={15} cy={10} rx={2.2} ry={3} fill="#8fc3e8" stroke="#4a3a28" strokeWidth={0.7} />
    </>
  ),
  BOL: (
    <>
      {horizontal(["#d52b1e", "#f9e300", "#007934"])}
      <ellipse cx={15} cy={10} rx={2.2} ry={2.5} fill="#8fc3e8" stroke="#7a4a1e" strokeWidth={0.9} />
    </>
  ),
  PRY: (
    <>
      {horizontal(["#d52b1e", "#fff", "#0038a8"])}
      <circle cx={15} cy={10} r={2.2} fill="none" stroke="#2f7d3b" strokeWidth={0.8} />
      {star(15, 10, 1.4, "#e0b020")}
    </>
  ),
  URY: (
    <>
      {horizontal(Array.from({ length: 9 }, (_, i) => (i % 2 === 0 ? "#fff" : "#0038a8")))}
      <rect width={11.1} height={11.1} fill="#fff" />
      {Array.from({ length: 8 }, (_, i) => (
        <path key={i} d="M5.5 1.2 L6.3 4 H4.7 Z" fill="#e0a818" transform={`rotate(${i * 45} 5.5 5.5)`} />
      ))}
      <circle cx={5.5} cy={5.5} r={2.1} fill="#f6c52c" stroke="#b07a10" strokeWidth={0.3} />
    </>
  ),
  GBR: (
    <>
      <rect width={W} height={H} fill="#012169" />
      <path d="M0 0 L30 20 M30 0 L0 20" stroke="#fff" strokeWidth={4} />
      <path d="M0 0 L30 20 M30 0 L0 20" stroke="#c8102e" strokeWidth={1.4} />
      <path d="M15 0 V20 M0 10 H30" stroke="#fff" strokeWidth={6} />
      <path d="M15 0 V20 M0 10 H30" stroke="#c8102e" strokeWidth={3.4} />
    </>
  ),
  IRL: vertical(["#169b62", "#fff", "#ff883e"]),
  NLD: horizontal(["#ae1c28", "#fff", "#21468b"]),
  BEL: vertical(["#000", "#fdda24", "#ef3340"]),
  LUX: horizontal(["#ed2939", "#fff", "#00a1de"]),
  FRA: vertical(["#002395", "#fff", "#ed2939"]),
  CHE: (
    <>
      <rect width={W} height={H} fill="#d52b1e" />
      <rect x={13} y={4} width={4} height={12} fill="#fff" />
      <rect x={9} y={8} width={12} height={4} fill="#fff" />
    </>
  ),
  ESP: horizontal(["#c60b1e", "#ffc400", "#6c2a87"]),
  PRT: (
    <>
      <rect width={12} height={H} fill="#046a38" />
      <rect x={12} width={18} height={H} fill="#da291c" />
      <circle cx={12} cy={10} r={4.2} fill="#ffe900" />
      <circle cx={12} cy={10} r={2.6} fill="#da291c" />
    </>
  ),
  GER: horizontal(["#000", "#fff", "#dd0000"]),
  POL: horizontal(["#fff", "#dc143c"]),
  DAN: (
    <>
      <rect width={W} height={H} fill="#d00c33" />
      {[7, 13.5].map((y) => (
        <g key={y} fill="#fff">
          <rect x={7} y={y - 2.5} width={1.6} height={5} />
          <rect x={5.3} y={y - 0.8} width={5} height={1.6} />
        </g>
      ))}
      <path d="M5.5 3.2 L6.4 1.6 L7.8 2.6 L9.2 1.6 L10.1 3.2 Z" fill="#ffcc00" />
    </>
  ),
  AUT: horizontal(["#ed2939", "#fff", "#ed2939"]),
  HUN: horizontal(["#ce2939", "#fff", "#477050"]),
  CZE: (
    <>
      <rect width={W} height={H / 2} fill="#fff" />
      <rect y={H / 2} width={W} height={H / 2} fill="#d7141a" />
      <polygon points="0,0 15,10 0,20" fill="#11457e" />
    </>
  ),
  ITA: (
    <>
      {vertical(["#009246", "#fff", "#ce2b37"])}
      <rect x={12.6} y={6} width={4.8} height={7} rx={1} fill="#1f4e9e" />
      <rect x={13.3} y={6.7} width={3.4} height={5.6} fill="#ce2b37" />
      <rect x={14.6} y={6.7} width={0.8} height={5.6} fill="#fff" />
      <rect x={13.3} y={9.1} width={3.4} height={0.8} fill="#fff" />
    </>
  ),
  ALB: (
    <>
      <rect width={W} height={H} fill="#e41e20" />
      <path
        d="M15 4.5 L13.6 6.4 L11 5.2 L11.8 8.4 L9.6 9 L12 10.6 L11 13 L13.6 12 L15 15.5 L16.4 12 L19 13 L18 10.6 L20.4 9 L18.2 8.4 L19 5.2 L16.4 6.4 Z"
        fill="#000"
      />
    </>
  ),
  YUG: horizontal(["#0c4076", "#fff", "#c6363c"]),
  GRC: (
    <>
      {horizontal(Array.from({ length: 9 }, (_, i) => (i % 2 === 0 ? "#0d5eaf" : "#fff")))}
      <rect width={H * (5 / 9)} height={H * (5 / 9)} fill="#0d5eaf" />
      <rect x={(H * (5 / 9)) / 2 - 1.1} width={2.2} height={H * (5 / 9)} fill="#fff" />
      <rect y={(H * (5 / 9)) / 2 - 1.1} width={H * (5 / 9)} height={2.2} fill="#fff" />
    </>
  ),
  BGR: horizontal(["#fff", "#00966e", "#d62612"]),
  ROU: vertical(["#002b7f", "#fcd116", "#ce1126"]),
  SOV: (
    <>
      <rect width={W} height={H} fill="#cc0000" />
      {star(5.5, 3.6, 1.6, "#ffd700")}
      <path d="M3.6 8.6 L7.4 5.6" stroke="#ffd700" strokeWidth={0.9} />
      <path d="M4.2 5.6 A3 3 0 1 0 7.6 8.2" fill="none" stroke="#ffd700" strokeWidth={0.9} />
    </>
  ),
  EST: horizontal(["#0072ce", "#000", "#fff"]),
  LVA: horizontal(["#9e3039", "#fff", "#9e3039"], [2, 1, 2]),
  LTU: horizontal(["#fdb913", "#006a44", "#c1272d"]),
  FIN: nordic("#fff", "#003580"),
  SWE: nordic("#006aa7", "#fecc00"),
  NOR: nordic("#ba0c2f", "#00205b", "#fff"),
  DNK: nordic("#c8102e", "#fff"),
  TUR: (
    <>
      <rect width={W} height={H} fill="#e30a17" />
      <circle cx={11} cy={10} r={5} fill="#fff" />
      <circle cx={12.3} cy={10} r={4} fill="#e30a17" />
      {star(17.2, 10, 2.2, "#fff")}
    </>
  ),
};

/** Bandiere cambiate durante gli anni del gioco: dal giorno indicato sostituiscono quella di `FLAGS`. */
const DATED_FLAGS: Record<string, { from: string; flag: ReactNode }[]> = {
  GER: [
    {
      from: "1935-09-15",
      flag: (
        <>
          <rect width={W} height={H} fill="#dd0000" />
          <circle cx={15} cy={10} r={6.67} fill="#fff" />
          <path
            d="M0 2.5 V-2 H2.5 M-2.5 0 H2 V2.5 M0 -2.5 V2 H-2.5 M2.5 0 H-2 V-2.5"
            transform="translate(15 10) rotate(45) scale(1.65)"
            fill="none"
            stroke="#000"
          />
        </>
      ),
    },
  ],
  ESP: [{ from: "1939-04-01", flag: horizontal(["#c60b1e", "#ffc400", "#c60b1e"], [1, 2, 1]) }],
};

/** La bandiera di una nazione in una data ("AAAA-MM-GG"). */
export function flagAt(nation: string, date: string): ReactNode | undefined {
  return DATED_FLAGS[nation]?.filter((f) => f.from <= date).at(-1)?.flag ?? FLAGS[nation];
}

/** Data della partita per le bandiere di tutta l'interfaccia. */
export const FlagDate = createContext(CALENDAR_START);

interface FlagProps {
  nation: string;
  /** Colore della nazione sulla mappa, se la bandiera manca. */
  fallback?: string;
  className?: string;
  title?: string;
}

export function Flag({ nation, fallback = "#888", className, title }: FlagProps) {
  const date = useContext(FlagDate);
  return (
    <svg className={className ?? "flag"} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title ?? `Bandiera: ${nation}`}>
      {flagAt(nation, date) ?? <rect width={W} height={H} fill={fallback} />}
    </svg>
  );
}
