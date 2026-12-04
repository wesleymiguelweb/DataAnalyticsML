import type { Fmt, Row } from "./types";

const nf = (min: number, max: number) => new Intl.NumberFormat("pt-BR", { minimumFractionDigits: min, maximumFractionDigits: max });
const F0 = nf(0, 0), F1 = nf(1, 1), F2 = nf(2, 2), F3 = nf(0, 3), F4 = nf(4, 4);
const MINUS = "−";

export const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function signed(v: number, body: string, plus = "+"): string {
  return v > 0 ? plus + body : v < 0 ? MINUS + body : body;
}

export function brl(v: number): string {
  const a = Math.abs(v);
  return "R$ " + (a >= 1000 || Number.isInteger(a) ? F0 : F2).format(a);
}

/** Formata um valor conforme o tipo. `dyn` lê o tipo de `row.fmt`. */
export function fmt(v: unknown, f: Fmt | undefined | null, row?: Row): string {
  if (v === null || v === undefined || v === "") return "—";
  if (f === "dyn") f = ((row?.fmt as Fmt) ?? "num2");
  if (!isNum(v)) return String(v);
  switch (f) {
    case "brl": return (v < 0 ? MINUS : "") + brl(v);
    case "brls": return v === 0 ? "R$ 0" : signed(v, brl(v));
    case "int": return (v < 0 ? MINUS : "") + F0.format(Math.abs(Math.round(v)));
    case "num": return (v < 0 ? MINUS : "") + F3.format(Math.abs(v));
    case "num2": return (v < 0 ? MINUS : "") + F2.format(Math.abs(v));
    case "pct": return (v < 0 ? MINUS : "") + F1.format(Math.abs(v) * 100) + "%";
    case "pct0": return (v < 0 ? MINUS : "") + F0.format(Math.abs(v) * 100) + "%";
    case "pct2": return (v < 0 ? MINUS : "") + F2.format(Math.abs(v) * 100) + "%";
    case "pcts": return signed(v, F1.format(Math.abs(v) * 100) + "%");
    case "x": return (v < 0 ? MINUS : "") + (Math.abs(v) >= 10 ? F1 : F2).format(Math.abs(v)) + "x";
    case "p": return v < 0.0001 ? "< 0,0001" : F4.format(v);
    default: return F2.format(v);
  }
}

export function fmtDate(s: string | null | undefined): string {
  if (!s) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
}

/** Abreviação para eixos: R$ 12 mil, R$ 1,2 mi. */
export function axis(v: number, f: Fmt | undefined | null): string {
  if (!isNum(v)) return "";
  const a = Math.abs(v);
  if (f === "brl" || f === "brls" || f === "int" || f === "num") {
    const pre = f === "brl" || f === "brls" ? "R$ " : "";
    if (a >= 1e6) return `${v < 0 ? MINUS : ""}${pre}${F1.format(a / 1e6)} mi`;
    if (a >= 1e4) return `${v < 0 ? MINUS : ""}${pre}${F0.format(a / 1e3)} mil`;
  }
  return fmt(v, f ?? "num");
}
