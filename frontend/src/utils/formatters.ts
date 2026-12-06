/**
 * Utilitários de formatação para valores monetários, percentuais e inteiros.
 * NUNCA converter DecimalString para Number para operações financeiras.
 */

/** Formata um DecimalString como moeda BRL sem perda de precisão. */
export function fmtBRL(value: string | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const num = parseFloat(value);
  if (isNaN(num)) return "—";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

/** Formata um DecimalString como percentual (valor já em pontos percentuais). */
export function fmtPct(value: string | null | undefined, decimals = 1): string {
  if (value === null || value === undefined) return "—";
  const num = parseFloat(value);
  if (isNaN(num)) return "—";
  return `${num.toFixed(decimals)}%`;
}

/** Formata um DecimalString como múltiplo (ex: ROAS). */
export function fmtMultiple(value: string | null | undefined, decimals = 2): string {
  if (value === null || value === undefined) return "—";
  const num = parseFloat(value);
  if (isNaN(num)) return "—";
  return `${num.toFixed(decimals)}×`;
}

/** Formata um número inteiro com separador de milhar. */
export function fmtInt(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat("pt-BR").format(value);
}

/** Retorna a classe de cor para ACOS (verde = bom, vermelho = ruim). */
export function acosColor(value: string | null | undefined): string {
  if (!value) return "text-gray-400";
  const num = parseFloat(value);
  if (isNaN(num)) return "text-gray-400";
  if (num <= 15) return "text-emerald-600";
  if (num <= 30) return "text-yellow-600";
  return "text-red-600";
}

/** Retorna a cor de cobertura baseada no MetricStatus. */
export function coverageColor(status: string | null | undefined): string {
  switch (status) {
    case "complete_actual": return "text-emerald-600";
    case "partial_actual": return "text-yellow-600";
    case "manual_completed": return "text-blue-600";
    case "estimated": return "text-orange-500";
    default: return "text-gray-400";
  }
}

/** Rótulo legível do MetricStatus em PT-BR. */
export function coverageLabel(status: string | null | undefined): string {
  switch (status) {
    case "complete_actual": return "Completo";
    case "partial_actual": return "Parcial";
    case "manual_completed": return "Complementado";
    case "estimated": return "Estimado";
    case "unavailable": return "Indisponível";
    default: return "—";
  }
}
