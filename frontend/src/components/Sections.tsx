import type { Block, Section } from "../types";
import Chart from "./Chart";
import ExplainBox from "./ExplainBox";
import Heatmap from "./Heatmap";
import Kpis from "./Kpis";
import OrigemChip from "./Origem";
import Table from "./Table";
import TextBox from "./TextBox";

export function BlockView({ b }: { b: Block }) {
  // gráfico, tabela e texto trazem a origem logo abaixo: a leitura e a fonte ficam na mesma tela
  if ((b.type === "chart" || b.type === "table" || b.type === "text") && b.origem) {
    const { origem, ...resto } = b;
    return <div><BlockBody b={resto as Block} /><div className="mt-1 px-1"><OrigemChip o={origem} /></div></div>;
  }
  return <BlockBody b={b} />;
}

function BlockBody({ b }: { b: Block }) {
  switch (b.type) {
    case "kpis": return <Kpis b={b} />;
    case "text": return <TextBox b={b} />;
    case "table": return <Table b={b} />;
    case "chart": return <Chart b={b} />;
    case "heatmap": return <Heatmap b={b} />;
    case "explain": return <ExplainBox b={b} />;
    default: return null;
  }
}

export default function Sections({ sections }: { sections: Section[] }) {
  return (
    <div className="space-y-8">
      {sections.map((s) => (
        <section key={s.id} id={`sec-${s.id}`}>
          <div className="mb-3">
            <h2 className="font-display text-xl font-bold tracking-tight">{s.title}</h2>
            {s.subtitle && <p className="text-sm text-ink-soft">{s.subtitle}</p>}
          </div>
          <div className="space-y-3">{s.blocks.map((b, i) => <BlockView key={i} b={b} />)}</div>
        </section>
      ))}
    </div>
  );
}
