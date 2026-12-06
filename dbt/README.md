# dbt — Transformações SQL e testes de dados

O projeto dbt deve ser ativado depois que os contratos de Silver estiverem estabilizados.

## Responsabilidades

- organizar transformações Silver -> Gold como DAG de modelos SQL;
- documentar fontes, modelos, dimensões, fatos e dependências;
- executar `unique`, `not_null`, `accepted_values`, `relationships` e testes SQL específicos do domínio;
- registrar testes falhos como registros de qualidade e bloquear publicação quando a regra for crítica;
- preservar grão, lineage e versões de transformação.

## Ordem inicial quando os schemas estiverem prontos

1. Definir `profiles.yml` local com variáveis de ambiente; nunca versionar credenciais.
2. Declarar `sources` para as tabelas Silver existentes.
3. Criar staging com casts explícitos e campos de lineage.
4. Criar intermediate para agregações ao mesmo grão antes de relacionar fatos.
5. Criar marts Gold e testes de unicidade, não nulos, relacionamentos e reconciliação.
6. Executar `dbt build` em banco de teste; comparar resultados com as funções Python e fixtures conhecidas.

Não inventar nomes/tipos de colunas para fontes ainda não descobertas. O modelo deve ser criado a partir do catálogo aprovado pelo usuário e do perfilamento de dados.
