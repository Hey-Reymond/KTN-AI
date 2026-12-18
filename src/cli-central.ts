import { iniciarCentral } from "./servidor-central.js";

const central = await iniciarCentral();
console.log(`\n⚡ KTN-AI · Central de Comando no ar em ${central.url}`);
console.log(`   KTN-Office (filho): ${central.office.url}`);
console.log(`   Pressione Ctrl+C para encerrar ambos os servidores.\n`);

const sair = () => {
  central.fechar().finally(() => process.exit(0));
};
process.once("SIGINT", sair);
process.once("SIGTERM", sair);
