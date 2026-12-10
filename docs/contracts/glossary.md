# Contrato: glossário de nomes (`metrics/glossary.yml`)

Decisão em `docs/adr/0018-bases-tratadas-datas-informadas-e-glossario.md`.

## O que é

Fonte única do **nome curto** e da **explicação** de cada termo que a tela mostra. Tem três seções:
- `fontes`: os relatórios do Mercado Livre, com `kind` do importador e `onde_exportar`;
- `dimensoes`: dia, semana, anúncio, campanha…;
- `medidas`: visitas, vendas brutas, ACOS….

Fórmula, unidade de agregação e política de nulos **não** ficam aqui: ficam em `metrics/metric_catalog.yml`. O
glossário aponta para a métrica por `metric_id` quando ela existe lá.

## Campos de cada termo

| Campo | Obrigatório | Regra |
|---|---|---|
| `nome` | sim | até 32 caracteres, sem parênteses, único na seção |
| `descricao` | sim | o que o número conta, em frase curta; vira a dica ao passar o mouse |
| `unidade` | em `medidas` | `money`, `count`, `percent` ou `multiple` |
| `metric_id` | não | precisa existir no catálogo de métricas |
| `kind`, `onde_exportar` | em `fontes` | `kind` único; é o `detected` da prévia da importação |
| `evitar` | não | nomes antigos que a tela não deve usar; não pode ser nome de outro termo nem repetir entre termos |

## Quem consome

- **Backend:** `backend/app/semantic/glossary.py` (`load()`, `measure(key)`, `source_name(kind)`).
  - Rótulos da rotina (`label`, `description`, `metric_id`).
  - Prévia da importação (`label`, `label_description`, `export_path`).
  - Lista de relatórios aceitos.
  - Fatores da Evolução da conta e cascata da História do mês.
- **Frontend:** `frontend/contracts/glossary.ts`, gerado por `python -m scripts.build_glossary`, com `MEDIDAS`,
  `FONTES`, `DIMENSOES` e `FONTE_POR_KIND`. A tela não escreve nome de medida à mão. O componente `Term` do design
  system mostra o nome com a explicação.

## Verificações

- `python -m scripts.build_glossary --check`: regras do glossário e cópia do frontend em dia.
- `tests/test_glossary.py`:
  - regras, com casos negativos;
  - nomes que separam medidas parecidas;
  - rotina e importação com nomes do glossário;
  - dívida de nomes que só cai.
- Dívida de nomes: `metrics/glossary_debt.json` conta, por arquivo, os textos de tela que ainda abrem com um nome de
  `evitar`. O teste falha se a contagem subir. Depois de trocar nomes, rode `python -m scripts.build_glossary --debt`
  para baixar a linha de base. Nunca a suba.
