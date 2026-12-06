/**
 * Conversão de número digitado, igual à do servidor (backend/app/lancamentos.py):
 * - "45.745,50" e "13,5"  → vírgula é decimal, ponto é milhar;
 * - "7.499" e "1.234.567" → ponto seguido de três dígitos é milhar (em reais), não decimal;
 * - "13.5"                → ponto com outro número de dígitos é decimal.
 * Vazio → null. Texto que não é número → NaN (quem chama deve recusar).
 */
export function parseNumero(v: string): number | null {
  const s0 = v.trim().replace(/\s/g, "").replace(/^R\$/, "");
  if (s0 === "") return null;
  let s = s0;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
