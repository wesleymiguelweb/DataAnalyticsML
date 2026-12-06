import { useEffect, useState } from "react";

/** Paleta categórica validada (ordem fixa, segura para daltonismo nos pares vizinhos), com degraus próprios no escuro. */
const SERIES_LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const SERIES_DARK = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];

function isDark(): boolean {
  const t = document.documentElement.getAttribute("data-theme");
  if (t === "dark") return true;
  if (t === "light") return false;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

/** Acompanha o tema do visitante: data-theme na raiz ou, sem ele, o tema do sistema. */
export function useDark(): boolean {
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const upd = () => setDark(isDark());
    const mo = new MutationObserver(upd);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    mq?.addEventListener?.("change", upd);
    return () => { mo.disconnect(); mq?.removeEventListener?.("change", upd); };
  }, []);
  return dark;
}

export interface ChartColors { series: string[]; grid: string; axis: string; ref: string; muted: string; accent: string; surface: string }

export function chartColors(dark: boolean): ChartColors {
  return dark
    ? { series: SERIES_DARK, grid: "#22345f", axis: "#acb6d0", ref: "#ff7a7a", muted: "#6c7aa3", accent: "#ff5c96", surface: "#0d1a3d" }
    : { series: SERIES_LIGHT, grid: "#e3e7ef", axis: "#465370", ref: "#c62828", muted: "#9aa5bd", accent: "#e0115f", surface: "#ffffff" };
}

export function useChartColors(): ChartColors {
  return chartColors(useDark());
}
