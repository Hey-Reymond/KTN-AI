export type NivelConector = "verde" | "amarelo" | "vermelho";

export interface ItemCatalogoConector {
  id: string;
  nome: string;
  tipo: "mcp-http" | "mcp-stdio";
  url?: string;
  comando?: string;
  args?: string[];
  descricao: string;
  segredoRef?: string;
  perfisPadrao: string[];
  /** Sugestão inicial por padrão de ferramenta; ferramentas novas/sem regra sempre entram como "vermelho". */
  niveisSugeridos: Record<string, NivelConector>;
  fase: "diario" | "criativos" | "projetos";
}

/**
 * Catálogo inicial de conectores MCP oficiais (Versão 2 · Fase 6).
 * Todos os segredos apontam exclusivamente para o cofre do sistema (`secret://<nome>`).
 */
export const CATALOGO_CONECTORES: ItemCatalogoConector[] = [
  {
    id: "gmail",
    nome: "Gmail",
    tipo: "mcp-http",
    url: "https://gmailmcp.googleapis.com/mcp/v1",
    descricao: "Boletim, rascunhos de resposta e busca em e-mails.",
    segredoRef: "secret://gmail-oauth",
    perfisPadrao: ["secretario"],
    niveisSugeridos: { ler: "verde", buscar: "verde", rascunho: "amarelo", enviar: "vermelho" },
    fase: "diario",
  },
  {
    id: "google-calendar",
    nome: "Google Calendar",
    tipo: "mcp-http",
    url: "https://calendarmcp.googleapis.com/mcp/v1",
    descricao: "Agenda no boletim, achar horários e marcar reuniões.",
    segredoRef: "secret://gcal-oauth",
    perfisPadrao: ["secretario"],
    niveisSugeridos: { ler: "verde", listar: "verde", criar: "vermelho" },
    fase: "diario",
  },
  {
    id: "google-drive",
    nome: "Google Drive",
    tipo: "mcp-http",
    url: "https://drivemcp.googleapis.com/mcp/v1",
    descricao: "Buscar, ler e subir contratos, propostas e arquivos.",
    segredoRef: "secret://gdrive-oauth",
    perfisPadrao: ["secretario", "negocio"],
    niveisSugeridos: { buscar: "verde", ler: "verde", subir: "amarelo", apagar: "vermelho", compartilhar: "vermelho" },
    fase: "diario",
  },
  {
    id: "github",
    nome: "GitHub",
    tipo: "mcp-stdio",
    comando: "npx",
    args: ["-y", "@modelcontextprotocol/server-github@2025.4.8"],
    descricao: "Issues, pull requests e revisão nos repositórios da KTN.",
    segredoRef: "secret://github-token",
    perfisPadrao: ["infra"],
    niveisSugeridos: { ler: "verde", listar: "verde", abrir_pr: "amarelo", merge: "vermelho" },
    fase: "diario",
  },
  {
    id: "cloudflare",
    nome: "Cloudflare",
    tipo: "mcp-http",
    url: "https://mcp.cloudflare.com/mcp",
    descricao: "Workers, DNS e logs de erro dos sites dos clientes.",
    segredoRef: "secret://cloudflare-api",
    perfisPadrao: ["infra"],
    niveisSugeridos: { logs: "verde", status: "verde", dns: "vermelho", deploy: "vermelho" },
    fase: "diario",
  },
  {
    id: "resend",
    nome: "Resend",
    tipo: "mcp-http",
    url: "https://mcp.resend.com",
    descricao: "E-mails transacionais dos sistemas da KTN.",
    segredoRef: "secret://resend",
    perfisPadrao: ["infra", "secretario"],
    niveisSugeridos: { status: "verde", enviar: "vermelho" },
    fase: "projetos",
  },
  {
    id: "ktn-central",
    nome: "KTN-Central",
    tipo: "mcp-http",
    url: "https://central.ktntech.com.br/mcp",
    descricao: "Leads, clientes e métricas do CRM da KTN.",
    segredoRef: "secret://central-leitura",
    perfisPadrao: ["negocio"],
    niveisSugeridos: { ler: "verde", listar: "verde", escrever: "vermelho" },
    fase: "diario",
  },
  {
    id: "canva",
    nome: "Canva",
    tipo: "mcp-http",
    url: "https://mcp.canva.com/mcp",
    descricao: "Criar, preencher modelos e exportar artes e criativos.",
    segredoRef: "secret://canva-oauth",
    perfisPadrao: ["negocio"],
    niveisSugeridos: { buscar: "verde", exportar: "verde", criar: "amarelo", publicar: "vermelho" },
    fase: "criativos",
  },
  {
    id: "figma",
    nome: "Figma",
    tipo: "mcp-http",
    url: "https://mcp.figma.com/mcp",
    descricao: "Ler telas e componentes para gerar código de sites e apps.",
    segredoRef: "secret://figma-oauth",
    perfisPadrao: ["infra"],
    niveisSugeridos: { ler: "verde", editar: "amarelo" },
    fase: "criativos",
  },
  {
    id: "notion",
    nome: "Notion",
    tipo: "mcp-http",
    url: "https://mcp.notion.com/mcp",
    descricao: "Documentação, base de conhecimento e tarefas.",
    segredoRef: "secret://notion-oauth",
    perfisPadrao: ["secretario", "negocio"],
    niveisSugeridos: { buscar: "verde", ler: "verde", criar: "amarelo", apagar: "vermelho" },
    fase: "projetos",
  },
  {
    id: "vercel",
    nome: "Vercel",
    tipo: "mcp-http",
    url: "https://mcp.vercel.com",
    descricao: "Deploys e logs de projetos hospedados na Vercel.",
    segredoRef: "secret://vercel-token",
    perfisPadrao: ["infra"],
    niveisSugeridos: { ler: "verde", deploy: "vermelho" },
    fase: "projetos",
  },
  {
    id: "supabase",
    nome: "Supabase",
    tipo: "mcp-http",
    url: "https://mcp.supabase.com/mcp",
    descricao: "Banco, autenticação e armazenamento dos projetos.",
    segredoRef: "secret://supabase-token",
    perfisPadrao: ["infra"],
    niveisSugeridos: { listar: "verde", logs: "verde", sql: "vermelho" },
    fase: "projetos",
  },
  {
    id: "elevenlabs",
    nome: "ElevenLabs",
    tipo: "mcp-http",
    url: "https://api.elevenlabs.io/mcp",
    descricao: "Voz para vídeos, criativos e síntese de áudio (gasta créditos).",
    segredoRef: "secret://elevenlabs-api",
    perfisPadrao: ["negocio"],
    niveisSugeridos: { gerar: "amarelo" },
    fase: "criativos",
  },
];
