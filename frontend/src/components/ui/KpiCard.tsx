/**
 * KPI Card reutilizável.
 * - value: string DecimalString, número ou null
 * - format: "brl" | "pct" | "multiple" | "int" | "text"
 * - status: MetricStatus para colorir o indicador de cobertura
 */
import React from "react";
import { fmtBRL, fmtPct, fmtMultiple, fmtInt, coverageColor, coverageLabel } from "../../utils/formatters";

type Format = "brl" | "pct" | "multiple" | "int" | "text";

interface KpiCardProps {
  label: string;
  value: string | number | null | undefined;
  format?: Format;
  status?: string | null;
  subtitle?: string;
  highlight?: boolean;
  className?: string;
}

function formatValue(value: string | number | null | undefined, format: Format): string {
  if (value === null || value === undefined) return "—";
  const str = String(value);
  switch (format) {
    case "brl": return fmtBRL(str);
    case "pct": return fmtPct(str);
    case "multiple": return fmtMultiple(str);
    case "int": return fmtInt(typeof value === "number" ? value : parseInt(str, 10));
    default: return str || "—";
  }
}

export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  format = "text",
  status,
  subtitle,
  highlight = false,
  className = "",
}) => {
  const unavailable = value === null || value === undefined;
  return (
    <div
      className={`rounded-xl border p-4 flex flex-col gap-1 shadow-sm ${
        highlight ? "bg-blue-50 border-blue-200" : "bg-white border-gray-200"
      } ${className}`}
    >
      <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{label}</span>
      <span
        className={`text-2xl font-bold ${unavailable ? "text-gray-300" : highlight ? "text-blue-700" : "text-gray-900"}`}
      >
        {formatValue(value, format)}
      </span>
      {subtitle && <span className="text-xs text-gray-400">{subtitle}</span>}
      {status && (
        <span className={`text-xs font-medium mt-1 ${coverageColor(status)}`}>
          {coverageLabel(status)}
        </span>
      )}
    </div>
  );
};
