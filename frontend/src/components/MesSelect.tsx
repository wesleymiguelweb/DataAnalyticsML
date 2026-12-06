/** Seletor de mês das telas mensais (Ads × faturamento). `meses` vem do servidor: só meses com alguma base. */
const NOMES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const rotulo = (m: string) => { const [a, n] = m.split("-"); return `${NOMES[Number(n) - 1]}/${a}`; };

export default function MesSelect({ mes, meses, onMes, nota }: { mes: string; meses: string[]; onMes: (m: string) => void; nota?: string }) {
  const lista = [...new Set([...(meses ?? []), mes].filter(Boolean))].sort().reverse();
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-panel px-4 py-3">
      <label className="text-xs text-ink-soft">Mês
        <select value={mes} onChange={(e) => onMes(e.target.value)} aria-label="Mês da análise" className="mt-1 block rounded-md border border-line px-2 py-1.5 text-sm">
          {lista.map((m) => <option key={m} value={m}>{rotulo(m)}</option>)}
        </select>
      </label>
      {nota && <p className="pb-1.5 text-xs text-ink-mute">{nota}</p>}
    </div>
  );
}
