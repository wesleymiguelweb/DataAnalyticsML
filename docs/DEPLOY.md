# Usar o Dash Analytics no dia a dia

## Uso pessoal sem custo (recomendado)

O app roda no seu computador e abre no navegador. Não há mensalidade, os dados ficam na sua máquina (`data/sqlite/app.db`) e nada depende de um servidor de terceiros.

**Windows:** dê dois cliques em `iniciar.bat`. **macOS/Linux:** `./iniciar.sh`.

Na primeira vez o script cria o ambiente Python, instala as dependências e compila a interface (alguns minutos). Nas próximas, abre em segundos e só recompila quando o código muda. Precisa de [Python 3.12, 3.13 ou 3.14](https://www.python.org/downloads/) (recomendado o 3.13; no Windows, marque "Add python.exe to PATH") e de [Node.js LTS](https://nodejs.org/). O Python 3.15 ainda não tem pacotes prontos do pandas/numpy fixados e o 3.11 não serve para o numpy fixado: o script escolhe sozinho um Python suportado entre os instalados, recria o `.venv` se ele tiver sido criado por outro, e instala só pacotes prontos (nunca compila). Se só houver o 3.15, ele mostra o comando para instalar o 3.13 sem remover o que você já tem (`winget install -e --id Python.Python.3.13`).

| Situação | Como abrir | Login |
|---|---|---|
| Só neste computador | `iniciar.bat` → `http://localhost:8000` | não precisa |
| Celular ou notebook na mesma rede Wi-Fi | `iniciar.bat -Rede` → o script mostra o endereço (ex.: `http://192.168.0.10:8000`) | obrigatório; na primeira vez o script pede a senha do usuário `admin` |
| Fora de casa | ver "Acesso de fora de casa" abaixo | obrigatório |

No modo `-Rede` o Windows pode perguntar se libera o Python no firewall: libere só para redes privadas. Na rede de casa o endereço é `http` (sem cadeado); por isso não use o modo `-Rede` em Wi-Fi público.

**Pasta de entrada:** salve as exportações do Mercado Livre em `data\entrada` (o script cria a pasta e mostra o caminho). Com o app aberto, a pasta é lida a cada 5 minutos — ou na hora, pelo botão **Sincronizar agora** em Custos e dados › Configurações › Importação. Cada arquivo vai para `processados/AAAA-MM`, `nao-usados` (relatório conhecido que o app não usa, com o motivo num `.txt`) ou `com-erro` (com o motivo). As regras são as da importação pela tela: o mesmo arquivo não duplica, períodos de Ads sobrepostos são recusados. A pasta guarda planilhas com dados de clientes: ela fica fora do Git e você pode apagar `processados` quando quiser. Para outra pasta, defina `DASH_INBOX_DIR` antes de iniciar; `DASH_INBOX_INTERVAL_MINUTES=0` desliga a leitura automática (o botão continua). Hospedado na nuvem a pasta não faz sentido (o servidor não enxerga o seu computador) e fica desligada; lá, envie vários arquivos de uma vez pela tela Importar planilhas.

**Backup:** com o app aberto, uma cópia por dia vai para `data/backups` (mantém 14). Abrir e fechar o app várias vezes no dia não gera cópias extras: só grava quando a última tem mais de 24 h. Para ter cópia fora do computador sem pagar nada, aponte para uma pasta do OneDrive ou do Google Drive antes de iniciar:

```powershell
$env:DASH_BACKUP_DIR = "$HOME\OneDrive\DashBackups"; .\iniciar.ps1
```

Ou baixe o `.zip` em Custos e dados › Configurações › Acesso, backup e lotes › Baixar backup.

**Limite:** o app só está disponível enquanto o computador está ligado e o script aberto.

### Acesso de fora de casa (opcional)

| Opção | Custo | Cuidado |
|---|---|---|
| [Tailscale](https://tailscale.com/pricing) no computador e no celular; o app fica numa rede privada só sua (`tailscale serve` dá HTTPS) | plano Personal gratuito | os termos do plano gratuito falam em uso não comercial; o app serve à gestão de uma loja, então leia os termos e decida |
| Cloudflare Tunnel + Cloudflare Access (login antes de chegar ao app) | Zero Trust gratuito até 50 usuários | precisa de um domínio seu com DNS na Cloudflare (o domínio é pago à parte) |

Em qualquer um dos dois, inicie com `iniciar.bat -Rede` para manter o login do app.

### Por que não um servidor gratuito na nuvem

- **Render gratuito:** sem disco persistente; cada deploy ou reinício apaga importações, regras e usuários.
- **Vercel:** disco efêmero e limite de 4,5 MB por envio (detalhes abaixo).
- **Netlify Functions:** mesmo teto de função efêmera do item da Vercel, com limites próprios (detalhes em "E o Netlify?" abaixo). A interface publicada no Netlify com a API hospedada em outro lugar é viável; o backend integral em Functions, não.
- **Oracle Cloud "Always Free":** em 2026 a Oracle reduziu os limites da máquina gratuita e desativou instâncias acima do novo limite; para os dados da loja, é um risco que não compensa.

Se um dia precisar do app ligado 24 horas, as opções pagas estão a seguir.

---

## Publicar num servidor (pago)

### O que muda com `APP_ENV=production`

| Item | Uso local | Produção |
|---|---|---|
| Login | opcional (`LOCAL_AUTH_ENABLED`) | **sempre exigido**, inclusive antes de existir operador |
| Primeiro administrador | tela de Configurações | só por `DASH_ADMIN_PASSWORD` (ou `DASH_SETUP_TOKEN`) no servidor |
| Cookie de sessão | comum | `Secure` + `HttpOnly` + `SameSite=Lax`, expira em 12 h (`SESSION_TTL_HOURS`) |
| Senha errada | sem limite | 5 erros por operador (ou 20 por IP) em 15 min bloqueiam novas tentativas por até 15 min |
| Desativar operador / trocar senha | — | derruba as sessões abertas na hora |
| Escrita vinda de outro site | — | recusada (verificação de `Origin`) |
| Cabeçalhos | — | CSP, HSTS, `X-Frame-Options: DENY`, `no-store` nas respostas da API |
| `/docs` da API | aberto | fechado (`DASH_EXPOSE_DOCS=true` reabre) |
| Dados de demonstração | criados | nunca |
| Backup automático | — | `DASH_BACKUP_DIR` (a imagem já define `/var/data/backups`) |

### Opção A — Render (mais simples)

Custo: plano `0.5c-512mb` (antigo *Starter*) + disco de 1 GB. O plano gratuito **não serve**: não tem disco, e cada deploy apagaria importações, regras e usuários. Medido com as planilhas reais: o processo fica em ~200 MB parado e chegou a ~275 MB no pico lendo a planilha de 8,8 MB — cabe em 512 MB. Se aparecer reinício por falta de memória nos logs, suba para `1c-2g`.

1. No Render: **New › Blueprint** e aponte para o repositório. Ele lê o `render.yaml` (container, disco em `/var/data`, health check em `/health`).
2. Quando pedir `DASH_ADMIN_PASSWORD`, informe uma senha forte (mín. 8 caracteres; use 16+).
3. Aguarde o deploy e abra o endereço `https://<nome>.onrender.com`. Entre com usuário `admin` e a senha do passo 2.
4. Siga o [primeiro acesso](#primeiro-acesso).

Domínio próprio: em *Settings › Custom Domains* do serviço; o Render emite o certificado.

### Opção B — Servidor próprio (VPS) com Docker Compose

Requisitos: um servidor Linux com Docker, portas 80 e 443 abertas e um domínio (ex.: `dash.suaempresa.com.br`) com registro DNS apontando para o IP do servidor. O Caddy obtém e renova o certificado HTTPS sozinho.

```bash
git clone <repositório> dash && cd dash
cp .env.example .env
# edite .env: DOMINIO e DASH_ADMIN_PASSWORD
docker compose up -d --build
docker compose logs -f app   # deve mostrar "Administrador inicial 'admin' criado"
```

Abra `https://<seu domínio>` e siga o [primeiro acesso](#primeiro-acesso).

Atualizar para uma versão nova:

```bash
git pull
docker compose up -d --build
```

Os dados ficam no volume `dash-data` e sobrevivem a atualizações. **Nunca** rode `docker compose down -v`: o `-v` apaga o volume com o banco.

### Opção C — Fly.io (servidor em São Paulo)

Vantagem: região `gru` (São Paulo), mais perto de quem usa o app. O `fly.toml` já está no repositório: um servidor sempre ligado, volume persistente em `/var/data` e verificação em `/health`. Medido com as planilhas reais, 1 GB de memória deixa folga.

```bash
# uma vez: instalar o flyctl e entrar na conta
fly auth login
# 1. editar "app" no fly.toml para um nome único e criar o app sem publicar
fly launch --no-deploy --copy-config
# 2. criar o volume na mesma região (1 GB basta; dá para aumentar depois)
fly volumes create dash_dados --region gru --size 1
# 3. senha do administrador inicial (fica como segredo, não no arquivo)
fly secrets set DASH_ADMIN_PASSWORD='uma-senha-forte-e-longa'
# 4. publicar com uma máquina só (o banco é SQLite e o volume é de uma máquina)
fly deploy --ha=false
```

Abra `https://<nome-do-app>.fly.dev`, siga o [primeiro acesso](#primeiro-acesso) e depois `fly secrets unset DASH_ADMIN_PASSWORD`. A Fly também tira um snapshot diário do volume; ele não substitui baixar o `.zip` pela tela de Configurações.

Nunca rode `fly scale count 2`: duas máquinas teriam dois bancos diferentes.

### E a Vercel?

Para este backend, como está, não serve. Conferido na documentação da Vercel em 08/12/2026:

| Limite da Vercel | O que quebra aqui |
|---|---|
| Disco somente leitura; `/tmp` não persiste nem é compartilhado entre instâncias | O banco SQLite (importações, regras, usuários) sumiria entre requisições e deploys |
| Corpo da requisição de até 4,5 MB (20 MiB só em beta, plano Pro com 4 GB de memória por função) | As planilhas reais têm 6 a 9 MB: o upload falharia |
| Resposta de até 4,5 MB | O backup `.zip` já tem 3 MB e cresce |
| Funções sem processo contínuo | Backup automático e o limite de tentativas de login (que vive na memória do processo) não funcionam |

Usar a Vercel exigiria trocar o SQLite por PostgreSQL (o perfil hospedado da ADR 0002), mandar as planilhas direto para um armazenamento de arquivos e guardar sessões e limite de login no banco. É uma reescrita da camada de dados, não uma configuração. Dá para pôr **só a interface** na Vercel e a API em outro lugar, mas isso traz CORS e cookie entre domínios sem ganho para um app de um vendedor.

### E o Netlify? (interface sim; backend integral, não)

Conferido na documentação oficial do Netlify (Context7, `/websites/netlify`) em 13/12/2026. Há duas leituras bem diferentes:

**Viável hoje: só a interface no Netlify, com a API hospedada separada (Opções A–C).** O `netlify.toml` na raiz já publica o build (`npm run build` → `dist/`) com o fallback de SPA. Falta **uma** regra, que depende do endereço do seu backend: o proxy `/api/*` para a API hospedada (status 200), para o navegador ver uma origem só — sem CORS e com o cookie de sessão first-party do domínio do Netlify:

```toml
[[redirects]]
  from = "/api/*"
  to = "https://SEU-BACKEND.com/api/:splat"
  status = 200
  force = true
```

Essa regra precisa vir **antes** do fallback `/* → /index.html` no arquivo. Os envios de planilha passam pelo proxy direto ao backend (não por função), então valem os limites do servidor das Opções A–C, não os de função.

**Não viável hoje: o backend inteiro em Netlify Functions.**

| Limite da função (documentação oficial) | O que quebra aqui |
|---|---|
| Execução síncrona de até 60 s | Importação com quarentena/reconciliação e relatórios pesados passam disso nas planilhas reais |
| Payload bufferizado de 6 MB (~4,5 MB efetivo com binário em base64) | As planilhas reais têm 6 a 9 MB: o upload falharia |
| Memória padrão de 1.024 MB por função | Processo medido em ~275 MB no pico cabe, mas sem folga para picos |
| Sem disco persistente garantido entre invocações; sem processo contínuo | SQLite, backups automáticos, memória da inteligência e o limite de tentativas de login (em processo) não funcionam |

Usar Functions como backend integral exigiria o perfil hospedado real da ADR 0002 — que **ainda não está implementado** (só o extra `dbt-postgres` existe hoje): PostgreSQL no lugar do SQLite, arquivos/sessões/backups fora do processo e os limites acima tratados por desenho. É uma evolução possível com ADR própria, não uma configuração. Até lá, Netlify entra como CDN da interface com API nas Opções A–C — mesmo papel que a Vercel faria, com a vantagem do proxy `/api/*` documentado acima.

## Primeiro acesso

1. Entre como `admin` com a senha de `DASH_ADMIN_PASSWORD`.
2. Em **Custos e dados › Configurações**, use **Trocar minha senha**.
3. **Remova `DASH_ADMIN_PASSWORD`** do servidor (painel do Render ou `.env`) e reinicie. Com operador cadastrado ela já é ignorada, mas não deve ficar guardada.
4. Crie um operador para cada pessoa (papel `viewer` para quem só consulta, `analyst`/`manager` para quem importa e ajusta regras). Não compartilhe o login `admin`.

### Levar os dados que já estão no computador

1. No app local: **Custos e dados › Configurações › Baixar backup** (gera um `.zip`).
2. No servidor, já logado como admin: mesma tela, escolha o `.zip`, digite `RESTORE` e clique em **Restaurar**.

A restauração confere a integridade do arquivo e se ele é mesmo um banco do Dash Analytics, guarda uma cópia do estado anterior no servidor (`app.antes-restore-<data>.db`) e então substitui os dados. Como o banco do uso local não tem operadores, os operadores do servidor são mantidos e você continua conectado.

## Backup

- **Automático no servidor:** a cada 24 h (contadas a partir do último backup, inclusive entre reinícios), um snapshot consistente vai para `/var/data/backups`, mantendo os 14 mais recentes (`DASH_BACKUP_INTERVAL_HOURS`, `DASH_BACKUP_KEEP`). A tela de Configurações mostra o último.
- **Fora do servidor (obrigatório):** o backup automático fica no mesmo disco; se o disco ou a conta forem perdidos, ele vai junto. Baixe o `.zip` pela tela de Configurações **pelo menos uma vez por semana** e depois de cada importação grande, e guarde fora do servidor.
- **VPS:** dá para automatizar com cron no servidor, por exemplo um snapshot diário copiado para fora:

```bash
docker compose exec -T app python -m scripts.backup_db /var/data/backups --keep 30
docker compose cp app:/var/data/backups ./backups-$(date +%F)   # depois envie para outro lugar
```

## Rotina diária

1. Entrar (a sessão dura 12 h).
2. **Custos e dados › Importar planilhas:** subir os relatórios do Mercado Livre exportados no dia. Reimportar o mesmo arquivo não duplica.
3. **Visão do mês** e **Ads › CPC e ROAS objetivo / Verba por marca:** conferir ritmo, ACOS e as recomendações.
4. Ajustes de verba, regras e custos ficam registrados com autor e data (trilha de auditoria em Configurações).

## Variáveis de ambiente

| Variável | Padrão na imagem | Para que serve |
|---|---|---|
| `APP_ENV` | `production` | liga o modo web seguro |
| `DASH_ADMIN_PASSWORD` | — | cria o `admin` se o banco não tiver operador; remover depois |
| `DASH_ADMIN_USER` / `DASH_ADMIN_NAME` | `admin` / `Administrador` | identificação do primeiro admin |
| `DASH_SETUP_TOKEN` | — | alternativa: permite criar o primeiro admin pela API `/api/v1/auth/setup` informando este token |
| `LOCAL_DB_PATH` | `/var/data/app.db` | arquivo do banco (no disco persistente) |
| `DASH_BACKUP_DIR` | `/var/data/backups` | pasta dos backups automáticos (vazio desliga) |
| `DASH_BACKUP_KEEP` | `14` | quantos backups automáticos manter |
| `DASH_BACKUP_INTERVAL_HOURS` | `24` | intervalo entre backups automáticos |
| `SESSION_TTL_HOURS` | `12` | duração da sessão |
| `SESSION_COOKIE_SECURE` | ligado em produção | só desligue para testar sem HTTPS |
| `CORS_ORIGINS` | vazio | origens extras autorizadas (o app já é servido na mesma origem) |
| `DASH_EXPOSE_DOCS` | desligado em produção | reabre `/docs` |
| `TZ` | `America/Sao_Paulo` | define "hoje" e o mês corrente |
| `PORT` | `8000` | porta interna (o Render define sozinho) |

## Limites conhecidos

- **Um processo, um vendedor.** Não aumente o número de workers nem de instâncias: o SQLite e o limite de tentativas de login são do processo. Multi-vendedor exige o perfil PostgreSQL (ADR 0002).
- **Sem recuperação de senha por e-mail.** O admin redefine a senha de um operador em Configurações; se o próprio admin esquecer, outro admin redefine. Sem nenhum admin, restaure um backup ou recrie o primeiro admin com `DASH_SETUP_TOKEN` num banco novo.
- **Sem segundo fator (2FA).** Use senhas longas e únicas.
- **Bloqueio por tentativas:** quem souber o nome de um operador pode travar o login dele por até 15 min errando a senha de propósito. É o custo de barrar força bruta sem serviço externo.
- **Arquivos enviados** são processados e descartados; ficam só os dados normalizados no banco (sem dados de compradores).

## Checklist antes de divulgar o endereço

- [ ] Abre em HTTPS e o navegador mostra o cadeado.
- [ ] Sem login, qualquer tela pede senha (`/api/v1/...` responde 401).
- [ ] Senha do admin trocada e `DASH_ADMIN_PASSWORD` removida.
- [ ] Um operador por pessoa, com o menor papel necessário.
- [ ] Configurações mostra o backup automático com data recente.
- [ ] Um `.zip` de backup baixado e guardado fora do servidor.
- [ ] `/health` responde `{"status":"ok","database":"ok"}`.
