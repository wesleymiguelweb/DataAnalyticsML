import type { TabExtra } from "../types";
import DownloadButton from "./DownloadButton";

export default function PromoTools({ extra, onPremissas }: { extra: TabExtra; onPremissas: () => void }) {
  const n = extra.exportavel ?? 0;
  return (
    <div className="flex flex-wrap items-start gap-3 rounded-lg border border-line bg-panel p-3 text-sm">
      {n > 0 ? (
        <DownloadButton name="promocoes" primary>Baixar planilha para a Central de Promoções ({n.toLocaleString("pt-BR")} anúncios)</DownloadButton>
      ) : (
        <span className="rounded-md bg-warn-soft px-3 py-2 text-sm">
          Planilha indisponível: nenhum anúncio com desconto calculado. <button className="underline" onClick={onPremissas}>Informe a margem nas Premissas</button>.
        </span>
      )}
      <DownloadButton name="promocoes-conferencia">Baixar conferência (todos os anúncios)</DownloadButton>
      <DownloadButton name="custos">Baixar modelo de custos por anúncio</DownloadButton>
    </div>
  );
}
