# Roadmap — KTN-AI (Super J.A.R.V.I.S.)

## Já concluído em `main`
- **KTN-Bridge** (`a3d4c17`): correções da ponte universal para Firefox/Chromium (WebSocket + MCP + REST em `127.0.0.1:7788`).
- **KTN-Office** (`288658c`, v0.8.0 — Etapa 1: navegador também para IAs por API): governança, política verde/amarelo/vermelho, auditoria JSONL, agenda, receitas, GitHub, instalador rápido e **Histórico permanente** por conversa (pasta configurável, paginação infinita por cursor, aba de arquivos, busca inter-conversas via REST + MCP e modo remoto).
- **KTN-AI** (`af8457c`):
  - **V1 (Fases 1–5):** Office filho com versão presa, cofre de segredos `secret://`, aprovação 1 clique, **Parar tudo**, boletim da manhã (app + ntfy).
  - **V2 (Fases 6–8):** Conectores MCP + defesa contra *tool poisoning*, Servidor MCP da Central, Vigia, Secretário (rascunhos), Painel de custo.
  - **Interface J.A.R.V.I.S. HUD:** visual futurista desktop + responsivo mobile/remoto + integração completa de **Pastas & Histórico**.

---

## Próximas etapas (1 a 8 — Super J.A.R.V.I.S.)

Implementar **uma por vez**, sempre rodando `typecheck`, `build`, testes automatizados e verificação visual desktop + mobile antes de enviar para `main`.

### 1. Navegador real integrado (KTN-Bridge + Playwright + auto-start) ✅
- [x] Subir o hub do `KTN-Bridge` (`127.0.0.1:7788`) automaticamente com a Central de Comando (com encerramento limpo ao fechar).
  - `src/bridge-processo.ts`: versão presa (`ktnDeps.bridgeVersion`), adota o hub se uma IA já o ligou (sem desligá-lo ao sair) e nunca derruba a Central se o Bridge faltar.
  - **Parar tudo** agora também pausa o navegador real antes de cancelar o resto.
- [x] Expor ferramentas de navegador (sessão real via KTN-Bridge e navegador isolado via Playwright) tanto para IAs de CLI quanto para IAs por API (`KTN-Office/server/src/equipe/apis.ts`).
  - KTN-Office **v0.8.0**: IAs por API conectam direto nas ferramentas ligadas (HTTP ou stdio, herdando proxy/ambiente), com nomes sem colisão e aviso quando uma falha. Playwright MCP com versão presa (`@playwright/mcp@0.0.88`).
- [x] Painel no HUD do J.A.R.V.I.S. mostrando status do Bridge, abas abertas e domínios liberados.
  - Aba **🌐 Navegador**: status/versão, extensão conectada, confirmações pendentes (Permitir/Negar), ligar KTN Bridge/Playwright para toda a equipe, abas (sites protegidos mascarados), domínios, confirmação de escrita, atividade recente e pausar/religar. Testado em desktop e celular (modo remoto só leitura nas configurações).

### 2. Pesquisa na web e leitura profunda (páginas, artigos, PDFs e docs)
- [ ] Ferramentas MCP nativas no `KTN-Office/server/src/tools.ts`: busca na web, fetch limpo de páginas (HTML → Markdown) e leitura de PDFs/documentos locais ou baixados.
- [ ] Salvar resumos/fontes consultadas na pasta da conversa no histórico para reutilização por qualquer IA.

### 3. Terminal/shell e acesso a arquivos em todas as raízes liberadas
- [ ] Ferramentas unificadas de terminal/shell (com timeout, streaming de saída, cancelamento ligado ao **Parar tudo**) e leitura/escrita/busca em arquivos para todas as raízes de `config/workspace.json` (projetos, escritório, dados e histórico).
- [ ] Disponibilizar o mesmo conjunto para IAs de CLI e IAs via API.

### 4. Memória global unificada entre todos os chats
- [ ] Criar cofre persistente de **Memória Global** (fatos do usuário, preferências, projetos ativos, decisões e contatos) salvo na pasta de histórico/dados.
- [ ] Ferramentas MCP (`ler_memoria_global`, `salvar_memoria_global`, `buscar_memoria_global`) acessíveis em qualquer chat, mantendo os chats separados visualmente na barra lateral, mas com cérebro compartilhado.
- [ ] Aba/seção de gerenciamento da Memória Global no HUD (editar, buscar, apagar itens; somente leitura no modo remoto).

### 5. Modo Autônomo (Objetivo → Plano → Execução em loop + Agenda + Modo Autonomia)
- [ ] Motor de execução autônoma: receber um objetivo, gerar plano em etapas, executar ferramentas em loop, revisar o resultado e só acionar o usuário ao concluir ou precisar de decisão.
- [ ] Integração com a agenda do `KTN-Office` para rotinas recorrentes autônomas.
- [ ] **Seletor de Modo Autonomia** no HUD (`Equilibrado` / `Autonomia Máxima` — pede 1 clique apenas em irreversíveis: pagamentos, apagar definitivo, mensagens/e-mails a terceiros ou segredos / `Autonomia Total`), respeitando o botão global **Parar tudo**.

### 6. Controle do PC (tela, mouse, teclado e janelas)
- [ ] Integrar a ferramenta `tela` (`KTN-Office/agents/ferramentas.json` — Windows-MCP e suporte Linux quando aplicável) diretamente no HUD da Central.
- [ ] Preview de captura de tela, trava de exclusividade (1 IA por vez) e corte instantâneo via **Parar tudo**.

### 7. 2º Cérebro (Gemini / Antigravity) + Roteador Inteligente de Modelos (Fase 9)
- [ ] Integrar múltiplos cérebros (Claude, Codex, Gemini/Antigravity e APIs locais/remotas) sob uma mesma fila de tarefas.
- [ ] Roteador automático por tipo de tarefa (triagem rápida/econômica, código/arquitetura, multimodal/tela) com fallback automático em caso de cota esgotada ou erro, refletido no Painel de Custo.

### 8. Canais externos: KTN Central (CRM) + WhatsApp + Acesso Remoto Seguro via Cloudflare (Fase 10)
- [ ] **KTN-AI como "app conectado" do KTN Central:** o CRM (repo `KTN-SaaS-CRM`, `central.ktntech.com.br`) já tem API pública `/api/v1` (contatos, negócios, funis, catálogo, empresa, entrada de leads) com chaves `ktn_...` de leitura/escrita e "apps conectados" com limite de gasto (`/api/v1/app/status`, `uso`, `eventos`). Cadastrar o KTN-AI como app conectado, chave em `secret://central-leitura` / `secret://central-escrita`.
- [ ] **App controla o CRM:** criar no CRM um endpoint MCP (`/mcp`) que reaproveita as ferramentas do assistente interno (`src/lib/ia-cliente.ts`: resumo, negócios, contatos, conversas, criar/editar…), para o conector `ktn-central` do KTN-AI. Leitura em verde; escrita com aprovação de 1 clique. Corrigir o boletim: hoje ele chama `GET /api/v1/leads?periodo=24h`, que não existe (a rota só aceita `POST`).
- [ ] **CRM usa a IA do usuário:** opção de provedor "KTN-AI" no assistente do CRM (hoje fixo em Claude com a chave da plataforma), chamando a Central pelo acesso remoto seguro abaixo; se o PC estiver desligado, volta para o Claude.
- [ ] **WhatsApp pelo CRM:** reaproveitar o Inbox multicanal do CRM (Evolution API e WhatsApp Oficial já existem, com transcrição de áudio) em vez de ligar outro WhatsApp no KTN-AI; o KTN-AI recebe e responde por ele, com boletim e aprovações em 1 resposta.
- [ ] **Acesso Remoto (Cloudflare Tunnel + autenticação):** expor o HUD completo do J.A.R.V.I.S. (chats, histórico, arquivos, aprovações e Parar tudo) para o celular fora da rede local sem abrir portas no roteador.

---

## Regras obrigatórias em todas as etapas
- **Regra de ouro:** zero dados privados da KTN em `KTN-Office` e `KTN-Bridge` (repositórios públicos MIT); zero segredos reais em qualquer repositório (sempre `secret://` + cofre do SO).
- **Versão presa:** sempre que o `KTN-Office` subir de versão (ex.: `0.7.0` → `0.8.0`), atualizar `ktnDeps.officeVersion`, `src/office-processo.ts`, `test/v1-e2e.ts` e `README.md` no `KTN-AI`.
- **Verificação:** rodar `npm run typecheck && npm run build && npm test` em cada repositório alterado e testar visualmente desktop + mobile antes de fazer push para `main`.
