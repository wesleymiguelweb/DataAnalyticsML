# Operação: abrir, conferir, crescer

Guia de quem **administra** o Dash Analytics no dia a dia. Para instalar e publicar num
servidor, veja [DEPLOY.md](./DEPLOY.md); para entender as telas, o [README](../README.md);
para preparar as planilhas, o [GUIA_PLANILHAS.md](./GUIA_PLANILHAS.md).

## Abrir

Dois cliques em `iniciar.bat` (macOS/Linux: `./iniciar.sh`). Na primeira vez ele cria o
ambiente Python, instala as dependências e compila a interface; depois só recompila quando
o código muda. O app abre em `http://localhost:8000`.

- `iniciar.bat` — só neste computador, sem senha.
- `iniciar.bat -Rede` — também no celular na mesma rede Wi-Fi, **com login obrigatório**.
  Na primeira vez ele pede a senha do administrador (usuário `admin`, mínimo 8 caracteres).

Enquanto o app está aberto, duas rotinas trabalham sozinhas: a **cópia de segurança diária**
em `data/backups` e a **leitura da pasta de entrada** a cada 5 minutos.

## Conferir se está tudo pronto

Dois cliques em `verificar.bat` (ou `npm run verificar`, ou `python scripts/verificar.py`).
Ele não altera nada — abre o banco em modo somente leitura — e responde doze itens: versão
do Python, dependências, Node, interface compilada, banco e versão da estrutura, dados
importados, trilha de auditoria, acesso, backup, pasta de entrada e porta 8000. Cada item
errado vem com o que fazer.

Use quando **o app não abre**: nessa hora a tela de Administração não ajuda, e é o
verificador que diz se falta Python, se a porta está ocupada por outro programa ou se a
interface nunca foi compilada. `--json` dá a mesma saída legível por máquina.

## Importar todo mês

Duas formas, com o mesmo resultado:

1. **Pasta de entrada** — solte as exportações do Mercado Livre em `data/entrada`. A cada
   5 minutos o app reconhece o que sabe ler e publica; o arquivo original não é alterado.
2. **Tela** — Dados › Importar planilhas, com prévia antes de confirmar.

Cada publicação vira um **lote** com data, arquivo, hash e linhas aceitas/em quarentena.
Em Administração › Lotes importados dá para desfazer um lote inteiro (rollback) sem tocar
nos outros.

O que cada relatório alimenta, e o que fica indisponível sem ele, está no
[GUIA_PLANILHAS.md](./GUIA_PLANILHAS.md). Importação não é sincronização: a tela sempre
mostra de quando é o dado (`data_as_of`) e a cobertura do período.

## Backup e restauração

| O quê | Onde | Quando |
|---|---|---|
| Cópia automática | `data/backups/app-<data>-<hora>.db` | A cada 24 h com o app aberto, mantendo as 14 últimas |
| Cópia antes de migrar | `data/backups/pre-upgrade-<versão>-<data>.db` | Sempre que a estrutura do banco muda de versão |
| Baixar cópia | Administração › Backup e restauração | Quando você quiser |
| Restaurar | Administração › Backup e restauração | Exige escrever `RESTORE` para confirmar |

A cópia usa a API de backup do SQLite (consistente mesmo com o app escrevendo); copiar o
arquivo `.db` à mão enquanto o app roda pode gerar um banco corrompido.

**Backup no mesmo disco protege contra importação errada, não contra perda do disco.** Para
ter cópia fora, aponte a pasta para um serviço de sincronização antes de abrir o app:

```powershell
$env:DASH_BACKUP_DIR = "$HOME\OneDrive\DashBackups"
.\iniciar.bat
```

## Atualizar o sistema

```powershell
git pull
.\iniciar.bat
```

O `iniciar` recompila a interface se o código mudou e o app aplica a migração de estrutura
no start. **Antes de qualquer migração, uma cópia do banco é gravada** com a versão antiga
no nome — é o ponto de retorno se a versão nova não servir. Confira depois com
`verificar.bat`: o item "Versão da estrutura" deve mostrar a versão nova sem aviso.

## Crescer

O que muda conforme o uso aumenta, e o que já está preparado:

- **Volume de dados.** O banco é um arquivo SQLite; os fatos de Ads e vendas têm índice por
  escopo e data, e as consultas das telas são paginadas no servidor. Milhões de linhas de
  Ads continuam respondendo porque nenhuma tela carrega tudo no navegador.
- **Trilha de auditoria.** Só cresce (é prova do que foi feito) e tem índice próprio para a
  leitura do mais novo para o mais antigo. Se um dia o arquivo incomodar, defina
  `DASH_AUDIT_KEEP_DAYS=365` antes de abrir: eventos mais antigos que isso saem na abertura
  seguinte. Padrão: **guarda tudo**. Lançamento financeiro nunca é apagado por aí.
- **Mais contas ou perfis.** Todo registro pertence a um workspace e a um perfil; a consulta
  é filtrada por eles. Vários perfis convivem no mesmo banco sem misturar números.
- **Mais de uma pessoa.** Administração › Acesso local cria operadores com senha própria,
  ativa, desativa e redefine senha. Na rede, o login é obrigatório.
- **Sair do seu computador.** Um servidor 24 h (Render, Fly.io, VPS) está em
  [DEPLOY.md](./DEPLOY.md), com a mesma imagem e o mesmo banco; a decisão de arquitetura é
  a [ADR 0011](./adr/0011-publicacao-web-de-instancia-unica.md).

## Quando algo dá errado

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| `iniciar.bat` fecha reclamando de Python | Python ausente ou 3.15 (sem pacotes prontos) | `winget install -e --id Python.Python.3.13` e abrir de novo |
| A página não abre em `localhost:8000` | Outro programa na porta | `verificar.bat` diz se a porta está ocupada; `Get-NetTCPConnection -LocalPort 8000 -State Listen` mostra quem |
| A tela abre sem dados | Nenhum lote publicado | Importe uma planilha; `verificar.bat` mostra quantos lotes existem |
| Um indicador aparece como "indisponível" | Falta o relatório que alimenta aquele número | Veja em [GUIA_PLANILHAS.md](./GUIA_PLANILHAS.md) qual relatório falta — indisponível nunca vira zero |
| Importei a planilha errada | Lote publicado por engano | Administração › Lotes importados › desfazer aquele lote |
| Preciso voltar o banco inteiro | Erro maior | Administração › Backup e restauração, escrevendo `RESTORE` |

## O que o sistema não sabe

Não existe nas exportações do Mercado Livre e por isso **nunca** aparece como número:
participação de mercado, preço do concorrente, Buy Box, avaliações e visitas em tempo real.
Margem real por produto exige o Relatório de Vendas e o custo do produto; sem eles, a tela
responde `indisponível` e diz o que falta.
