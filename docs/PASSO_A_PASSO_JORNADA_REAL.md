# Passo a passo: a jornada completa com as suas planilhas

Roteiro para repetir, no seu computador, a jornada que foi validada com os 7 relatórios exportados do Mercado Livre: da tela vazia até a administração dos dados. Serve para qualquer pasta com relatórios do mesmo tipo.

> **Segurança primeiro.** Tudo abaixo roda num **banco descartável** (uma pasta temporária). O seu banco de verdade, `data/sqlite/app.db`, não é aberto. As planilhas são só lidas: o app nunca as altera, move ou apaga (a única exceção é a *Pasta de entrada*, que move o arquivo para `processados`: por isso o roteiro usa uma pasta de entrada descartável e copia o arquivo).

Nenhum número das planilhas está neste guia nem no repositório. O que dá para conferir é feito **na hora**, contra os seus arquivos.

---

## 0. Preparar

```powershell
cd D:\Projetos\Dash_Analytics
npm install                      # só na primeira vez
npx playwright install chromium  # só na primeira vez (para o roteiro automático)
npm run build                    # gera a interface (inclui o visual Tailwind novo)
```

Reúna os `.xlsx` numa pasta, por exemplo `D:\Download`. Os 7 usados na validação foram:

| Relatório | Onde exportar no Mercado Livre |
| --- | --- |
| Anúncios patrocinados (`report-pads_report-<conta>-<hora>.xlsx`) | Mercado Ads › Relatórios › Anúncios patrocinados |
| Campanhas (`report-campaigns_report-…`) | Mercado Ads › Campanhas › Exportar |
| Campanhas por espaço (`report-placement_report_campaign-…`) | Mercado Ads › Relatórios › Campanhas, por espaço |
| Vendas por publicidade (`report-sales_report-…`) | Mercado Ads › Relatórios › Vendas por publicidade |
| Desempenho dos produtos (`Relatorio_desempenho_do_produt_…`) | Métricas › Desempenho dos produtos › Exportar |
| Evolução do negócio (`Relatorio_evolucao_negocio_…`) | Métricas › Evolução do negócio |

> O `report-sales_report-…` é **vendas por publicidade**, não a planilha de vendas do Mercado Livre. Sem a planilha de **Vendas** (Vendas › Exportar), as telas que dependem de pedidos (DRE por pedido, fluxo de caixa, cancelamentos, produtos e SKUs) ficam **indisponíveis**, e é assim por desenho: o app mostra "indisponível", nunca zero.

---

## A. Caminho automático (um comando)

```powershell
$env:E2E_REAL_FILES_DIR = "D:\Download"
npm run test:e2e -- e2e/real-files-journey.spec.ts
```

O Playwright sobe um servidor próprio com banco e pasta de entrada descartáveis e executa 6 passos, abrindo um navegador de verdade:

1. **Tela vazia → envio de todos os arquivos de uma vez.** Todos reconhecidos, nenhum com erro nem bloqueado.
2. **Publicar.** Cada reconhecido vira "Publicado". Toda linha deixada de fora (quarentena) tem o **motivo escrito** na tabela.
3. **Reenvio.** Clicar em *Limpar* e escolher **os mesmos arquivos de novo** relê tudo; publicar de novo diz "Já estava publicado" (nada duplica).
4. **Conferência independente.** Para cada planilha de Mercado Ads, o total (investimento, receita, cliques, impressões, vendas) lido pelo app tem de ser igual à soma calculada direto do XLSX por um script separado (`e2e/support/source_totals.py`).
5. **Telas principais** (Painel completo, Verba por marca, Campanhas, Anúncios, Funil, Diagnóstico, Evolução da conta, Importar) abrem com dados, sem erro de JavaScript, sem erro 5xx e sem texto quebrado (`undefined`, `NaN`, `[object Object]`).
6. **Administração.** Auditoria registra as publicações; reverter um lote o tira das telas e grava o motivo; reimportar recria só aquele lote; backup → reverter → restaurar devolve exatamente o estado anterior; confirmação errada do restore é recusada.

Sem `E2E_REAL_FILES_DIR`, esse arquivo é **pulado** (não falha).

---

## B. Caminho manual (você olhando a tela)

### B1. Subir o app com banco descartável

```powershell
$pasta = "$env:TEMP\dash-jornada"
New-Item -ItemType Directory -Force "$pasta\entrada", "$pasta\backups" | Out-Null
$env:LOCAL_DB_PATH = "$pasta\jornada.db"
$env:DASH_INBOX_DIR = "$pasta\entrada"
$env:DASH_BACKUP_DIR = "$pasta\backups"
$env:DASH_INBOX_INTERVAL_MINUTES = "0"        # a pasta de entrada só roda quando você clicar em Sincronizar
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

Abra `http://127.0.0.1:8000` (o backend serve a interface já compilada).

### B2. Estado vazio

- **Como estou › Painel completo:** sem dados, a tela diz o que falta em vez de mostrar zeros.
- **Dados › Importar planilhas:** tela de envio sem nada publicado.

### B3. Importar os 7 arquivos de uma vez

Em **Dados › Importar planilhas**, clique em *Escolher um ou mais arquivos* e selecione todos os `.xlsx`.

- A tabela mostra, por arquivo: o que é, o período e a situação ("Pronto para publicar").
- **Desempenho dos produtos:** se o relatório começa no meio de um mês (ex.: dia 12), a linha daquele mês fica de fora e a tabela explica: *"…ficou de fora: o relatório começa em …, no meio do mês… Exporte a partir do dia 1º para ter o mês inteiro."* Isso é correto: o arquivo não diz se aquela linha conta só os dias do período, e o app não chuta.
- **Dois arquivos do mesmo relatório e período** (por exemplo, duas exportações de *Evolução do negócio*): cada um mostra *"Mesmo relatório e período de …: ao publicar tudo, ele substitui este"*. O arquivo não informa qual é o mais novo; **confira** (a mais recente costuma ter o mês corrente preenchido e mais vendas nos meses fechados) e retire o antigo da seleção se preferir.
- Clique em **Publicar N reconhecidos**. Cada linha passa a "Publicado" com a contagem de linhas lidas.

### B4. Reenviar os mesmos arquivos (idempotência)

Clique em **Limpar**, escolha os mesmos arquivos de novo e publique: todos dizem **"Já estava publicado"**. Nada é duplicado.

### B5. Conferir os números (origem → app)

```powershell
python -I e2e\support\source_totals.py (Get-ChildItem "D:\Download\*.xlsx").FullName
```

Imprime, por planilha de Mercado Ads, o investimento, a receita, os cliques, as impressões e as vendas **somados direto do arquivo**. Compare com:

- a prévia de cada arquivo em **Importar planilhas** (arquivo escolhido sozinho mostra o resumo);
- **Como estou › Painel completo** (usa o relatório de **campanhas**; o mês escolhido deve somar o mesmo que as linhas daquele mês no arquivo).

> **Não estranhe:** as três exportações de Mercado Ads (anúncios, campanhas e campanhas por espaço) dão totais **um pouco diferentes** para o mesmo período, porque cada uma é um recorte gerado em hora diferente. É da fonte. Cada tela diz de qual relatório vem o número, e o app avisa quando "os totais não batem com o relatório de campanha".

### B6. Passar pelas telas

| Onde | O que fazer | O que observar |
| --- | --- | --- |
| Como estou › **Evolução da conta** | Ler "O que os números dizem" | Mês incompleto marcado como incompleto; conta de TACOS sobre vendas brutas explicada |
| Onde investir › **Verba por marca** | Aba *Regras*: defina um teto para uma marca; **Simular**; **Salvar regras** | Piso efetivo, projeção até o fim do mês, situação por marca; gasto sem marca aparece à parte |
| Onde investir › Verba por marca › **Plano do mês** | ACOS alvo → **Simular plano** → **Salvar plano** | Plano versionado ("Plano v1 salvo") e o registro de ações aplicadas |
| Onde investir › **Teto por campanha**, **CPC e ROAS objetivo**, **Campanhas**, **Anúncios**, **Funil**, **Diagnóstico** | Navegar e filtrar | Estado "indisponível/parcial/estimado" onde faltar dado; nunca zero no lugar de ausente |
| Dados › **Custos e despesas**, **Configurações** (Imposto e margem) | Cadastrar um custo e um imposto de teste | O resultado recalcula; o valor anterior permanece no histórico |
| Dados › **Consulta livre**, **Laboratório SQL** | Filtrar, exportar, consultar | Só leitura; a exportação traz filtros e fonte |

### B7. Pasta de entrada

Copie (não mova) um dos arquivos para `%TEMP%\dash-jornada\entrada` e, em **Importar planilhas › Pasta de entrada**, clique em **Sincronizar**. Como o arquivo já estava publicado, o resultado é "Já estava publicado; nada mudou" e ele vai para `processados\<ano-mês>\`. Arquivos que o app não usa vão para `nao-usados` e os com problema para `com-erro`, cada um com um `.txt` explicando o motivo.

### B8. Administração dos dados

Em **Dados › Configurações › Acesso, backup e lotes**:

1. **Lotes importados:** a lista de publicações. Preencha **Motivo do rollback** e clique em **Reverter** na linha de um lote ativo: ele deixa de alimentar as telas (que passam a "indisponível" onde dependiam dele) e fica como revertido no histórico. Reverter apaga os dados daquele lote; o que ele tinha substituído já tinha sido apagado quando ele foi publicado, então, para corrigir, importe de novo o arquivo certo.
2. **Trilha de auditoria:** conferir que a publicação (`import.commit`) e a reversão (`import.rollback`, com o motivo) foram registradas.
3. **Reimportar** o mesmo arquivo em *Importar planilhas*: nasce um lote novo; o revertido continua no histórico.
4. **Backup e restauração:** *Baixar backup* gera um `.zip`. Faça uma reversão depois do backup e **restaure** o `.zip` digitando `RESTORE`: o estado volta ao do backup. O app guarda antes uma cópia de segurança do banco atual (`….antes-restore-….db`). Confirmação errada, arquivo vazio ou arquivo que não é backup são recusados sem alterar nada.

### B9. Limpar

Encerre o servidor (Ctrl+C) e apague `%TEMP%\dash-jornada`. Nada do seu banco real foi tocado.

---

## C. Auditar todas as telas, inclusive os cliques

Com o servidor do passo B1 de pé e já com os arquivos importados:

```powershell
$env:E2E_BASE_URL = "http://127.0.0.1:8000"
$env:AUDIT_CLICKS = "1"                       # também aciona botões, abas e seletores (sem ações destrutivas)
npx playwright test e2e/screens-audit.spec.ts
```

Reprova erro de JavaScript ou de API, texto quebrado, gráfico em branco ou sem descrição, controle sem nome e navegação que não chega onde diz.

---

## O que esta jornada já encontrou e corrigiu

| Achado | Correção |
| --- | --- |
| A linha deixada de fora (quarentena) em *Desempenho dos produtos*, *Evolução do negócio* e *Campanhas por espaço* aparecia só como contagem, sem o motivo | O resumo desses relatórios passou a devolver `quarantine_reasons`, e a tabela de vários arquivos mostra o motivo |
| Depois de **Limpar**, escolher os **mesmos arquivos** de novo não fazia nada (o navegador não avisa quando a seleção não muda) | O campo é esvaziado após a leitura, em *Importar planilhas* e nos dois campos de arquivo do mapeador de CSV/XLSX |
| Dois arquivos do mesmo relatório e período na mesma seleção: o último da lista substituía o outro em silêncio | A tabela avisa qual substitui qual e pede a conferência |
| Aviso de *Fluxo de caixa* quebrado em três linhas ("O fluxo abaixo é / **operacional…** / : entradas…") | O estilo de título do aviso pegava também o negrito dentro do texto; agora só o título é bloco |

## Limites conhecidos

- Sem a planilha de **Vendas** do Mercado Livre, as telas de pedido, DRE por pedido e fluxo de caixa ficam indisponíveis.
- O relatório de *Evolução do negócio* traz "compradores únicos" zerado em todos os meses; o app avisa e não usa esse campo.
- O arquivo não traz a data/hora de exportação em local confiável (passa pelo Excel), então o app **não decide sozinho** qual de duas exportações do mesmo período é a mais nova: ele avisa e vale a publicada por último.
