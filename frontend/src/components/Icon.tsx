const P: Record<string, JSX.Element> = {
  m_painel: <><path d="M4 16a8 8 0 1 1 16 0" /><path d="M12 16l4.5-5" /><path d="M4 20h16" /></>,
  m_lucro: <><path d="M12 3v18" /><path d="M16 7.5c0-1.7-1.8-2.5-4-2.5s-4 .8-4 2.5S10 10 12 10.5s4 1 4 3-1.8 2.5-4 2.5-4-.8-4-2.5" /></>,
  m_fechamento: <><rect x="4" y="4" width="16" height="17" rx="2" /><path d="M4 9h16M9 4V2M15 4V2M8 14l2.5 2.5L16 12" /></>,
  m_abc: <path d="M3 21h18M6 17V5M11 17v-8M16 17v-4M21 17v-2" />,
  m_estoque: <><path d="M3 7l9-4 9 4-9 4z" /><path d="M3 7v10l9 4 9-4V7M12 11v10" /></>,
  m_ads: <><path d="M3 10v4h4l6 4V6l-6 4H3z" /><path d="M16.5 9.5a3.5 3.5 0 0 1 0 5" /></>,
  m_dados: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  inicio: <><path d="M4 16a8 8 0 1 1 16 0" /><path d="M12 16l4.5-5" /><path d="M4 20h16" /></>,
  resultado: <><path d="M12 3v18M5 21h14" /><path d="M4 8h16" /><path d="M4 8l-2.5 6a3 3 0 0 0 5 0zM20 8l-2.5 6a3 3 0 0 0 5 0z" /></>,
  produtos: <><path d="M3 7l9-4 9 4-9 4z" /><path d="M3 7v10l9 4 9-4V7M12 11v10" /></>,
  oportunidades: <><path d="M4 20L20 4" /><path d="M9 4h11v11" /></>,
  semanal: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  investimento: <><path d="M12 3v18" /><path d="M16 7.5c0-1.7-1.8-2.5-4-2.5s-4 .9-4 2.5c0 4 8 2 8 6 0 1.6-1.8 2.5-4 2.5s-4-.9-4-2.5" /><path d="M20 12a8 8 0 1 1-3-6.2" /></>,
  campanhas: <><path d="M3 10v4h4l6 4V6l-6 4H3z" /><path d="M16.5 9.5a3.5 3.5 0 0 1 0 5M19 7a7 7 0 0 1 0 10" /></>,
  promocoes: <><path d="M3 12V4h8l10 10-8 8z" /><circle cx="7.5" cy="8" r="1.5" /></>,
  precificacao: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M8 12h2M14 12h2M8 16h2M14 16h2" /></>,
  custos: <><path d="M4 4h9l7 7-9 9-7-7z" /><path d="M9 9h.01" /><path d="M13 13l2-2M11 15l4-4" /></>,
  c_ads: <><path d="M3 10v4h4l6 4V6l-6 4H3z" /><path d="M16.5 9.5a3.5 3.5 0 0 1 0 5M19 7a7 7 0 0 1 0 10" /></>,
  c_preco: <><path d="M3 12V4h8l10 10-8 8z" /><circle cx="7.5" cy="8" r="1.5" /></>,
  c_estoque: <><path d="M3 7l9-4 9 4-9 4z" /><path d="M3 7v10l9 4 9-4V7M12 11v10" /></>,
  c_resultado: <><path d="M12 3v18M5 21h14" /><path d="M4 8h16" /><path d="M4 8l-2.5 6a3 3 0 0 0 5 0zM20 8l-2.5 6a3 3 0 0 0 5 0z" /></>,
  descritiva: <path d="M3 21h18M6 17v-6M11 17V6M16 17v-4M21 17V9" />,
  diagnostica: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></>,
  preditiva: <><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>,
  prescritiva: <path d="M10 6h11M10 12h11M10 18h11M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17" />,
  exploratoria: <><path d="M3 3v18h18" /><circle cx="8" cy="15" r="1.5" /><circle cx="12" cy="9" r="1.5" /><circle cx="17" cy="13" r="1.5" /><circle cx="18" cy="6" r="1.5" /></>,
  coorte: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
  texto: <path d="M4 6h16M4 12h10M4 18h13" />,
  cruzamento: <path d="M4 8h15l-3-3M20 16H5l3 3" />,
  premissas: <><path d="M4 6h9M19 6h1M4 12h3M13 12h7M4 18h11M21 18h-1" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="17.5" cy="18" r="2" /></>,
  dados: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  auditoria: <><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>,
};

export default function Icon({ name, className = "h-[18px] w-[18px]" }: { name: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {P[name] ?? <circle cx="12" cy="12" r="3" />}
    </svg>
  );
}
