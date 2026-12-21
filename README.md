# KTN-AI · Central de Comando (Versão 1)

App desktop privado da KTN. Usa o **[KTN-Office](https://github.com/Hey-Reymond/KTN-Office)** (versão presa `0.8.0`) como cérebro e orquestrador e o **[KTN-Bridge](https://github.com/Hey-Reymond/KTN-Bridge)** como executor.

## Regra de ouro
- Nada da KTN vai para os repositórios públicos (`KTN-Office`, `KTN-Bridge`).
- **Privado não é cofre:** nenhum segredo, token, senha ou dado de cliente entra neste repositório. Arquivos em `config/` citam apenas `secret://<nome>`, resolvidos pelo cofre do sistema operacional (Windows Credential Manager / Keychain / Secret Service).
- Logs de auditoria e dados locais ficam fora do git (`D:\KTN\dados\`).

## Estrutura (Versão 1 — Fases 1 a 5)
- `config/` — `workspace.json`, `agents.yaml`, `permissions.json`, `accounts.yaml` e `prompts/`.
- `src/office-processo.ts` — sobe o KTN-Office como processo filho (conferindo a versão presa) e encerra ao fechar.
- `src/boletim/` — leitores fixos somente-leitura (sites, Workers Cloudflare, Gmail por caixa, KTN-Central), síntese via chave de API do Claude (`secret://claude-api`) e agendador com entrega no app e ntfy.
- `src/servidor-central.ts` — servidor local (`127.0.0.1:7790`) da Central de Comando.
- `src/bridge-processo.ts` — sobe o hub do KTN-Bridge (`127.0.0.1:7788`, versão presa `ktnDeps.bridgeVersion`) junto com a Central e o encerra ao fechar; se uma IA já o ligou, só usa.
- `app/` — shell Electron (`main.js`, `preload.js`) e interface da Central de Comando (`app/public/`).

## Como rodar e testar
```bash
npm install
npm run typecheck
npm run build
npm test          # testes ponta a ponta (V1, V2 e Etapa 1 · Navegador) com dados falsos
npm run central   # sobe o servidor local da Central sem janela Electron
npm start         # abre o app desktop Electron
```

## Próximas etapas
Veja a lista completa de etapas concluídas e os 8 próximos passos (Super J.A.R.V.I.S.) em [ROADMAP.md](./ROADMAP.md).

