# ADR 0011 — Publicação web de instância única (SQLite em disco persistente)

**Status:** Aceito.  
**Data:** 2026-12-08.  
**Relacionado:** ADR 0002 (perfis local e hospedado), ADR 0006 (fronteira única), `docs/DEPLOY.md`.

## Contexto

O vendedor quer usar o app todo dia pela web (vários dispositivos, alguns operadores), não só na própria máquina. A ADR 0002 reserva o perfil hospedado para PostgreSQL + Alembic + Celery/Redis, que ainda não existe: os repositórios, o catálogo e as consultas estão escritos sobre o `LocalStore` (SQLite). Esperar o perfil hospedado completo adiaria o uso diário por semanas e exigiria reescrever a camada de persistência sem necessidade medida: o volume real é de uma conta, poucas dezenas de MB e poucos usuários simultâneos.

## Decisão

1. **Perfil `web de instância única`:** o mesmo backend e o mesmo SQLite do perfil local, publicados num único container com disco persistente (`LOCAL_DB_PATH=/var/data/app.db`), um único processo/worker e o frontend compilado servido pela mesma origem da API.
2. **`APP_ENV=production` muda o comportamento de segurança, não o domínio:** login sempre exigido (inclusive antes do primeiro operador), administrador inicial só por variável do servidor (`DASH_ADMIN_PASSWORD`) ou token (`DASH_SETUP_TOKEN`), cookie `Secure`/`HttpOnly`/`SameSite=Lax`, sessão revogada ao desativar o operador ou trocar a senha, limite de tentativas de login, escrita só da própria origem, cabeçalhos de segurança (CSP, HSTS, `X-Frame-Options`), `Cache-Control: no-store` nas respostas da API, `/docs` fechado e nenhum dado de demonstração.
3. **Backup:** snapshot consistente pela API de backup online do SQLite (nunca cópia de arquivo em uso), automático no próprio disco com retenção, download pela tela de Configurações e restauração validada (integridade, origem do banco) com cópia de segurança do estado anterior. Um backup sem operadores (vindo do uso local) mantém os operadores do servidor.
4. **Escala declarada:** um processo, um banco, um vendedor. Mais de um worker, mais de uma instância ou vários vendedores no mesmo servidor exigem o perfil hospedado da ADR 0002 — o limite de tentativas de login e o stream de eventos vivem na memória do processo.

## Consequências

- O vendedor usa o app na web com o mesmo código e os mesmos testes do uso local; os dados migram por backup/restauração.
- O perfil hospedado (PostgreSQL + Alembic) continua sendo o caminho para multi-vendedor ou alta disponibilidade; esta ADR não o substitui.
- Disco persistente é obrigatório: planos sem disco apagariam importações, regras e operadores a cada deploy.
- Backup no mesmo disco não protege contra perda do disco; a rotina de cópia para fora do servidor é responsabilidade operacional documentada em `docs/DEPLOY.md`.

## Alternativas rejeitadas

- **Publicar o modo local sem login:** expõe dados financeiros a qualquer pessoa com o endereço.
- **Esperar o perfil PostgreSQL completo:** custo alto, sem ganho para uma conta e poucos usuários.
- **Vários workers com SQLite:** contenção de escrita e estado de sessão/limite de login dividido entre processos.
