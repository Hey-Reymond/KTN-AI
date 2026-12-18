(() => {
  let estado = null;
  let officeFrameCarregado = false;
  let ultimoHashRender = "";
  let abaAtual = "conversa";

  const params = new URLSearchParams(window.location.search);
  const modoRemoto =
    params.get("remoto") === "1" ||
    !["127.0.0.1", "localhost", ""].includes(window.location.hostname);

  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  function fmtDataHora(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function avisar(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(avisar._t);
    avisar._t = setTimeout(() => { el.hidden = true; }, 3500);
  }

  async function api(rota, corpo) {
    const r = await fetch(`/central${rota}`, {
      method: corpo === undefined ? "GET" : "POST",
      headers: {
        ...(corpo !== undefined ? { "Content-Type": "application/json" } : {}),
        "X-KTN-AI": "1",
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const dados = await r.json().catch(() => ({ erro: `HTTP ${r.status}` }));
    if (!r.ok) throw new Error(dados.erro || `HTTP ${r.status}`);
    return dados;
  }

  function atualizarBannersContextuais() {
    const pendentes = estado?.aprovacoes?.pendentes || [];
    const aprBanner = $("bannerAprovacoes");
    if (pendentes.length > 0 && abaAtual !== "aprovacoes") {
      const txt =
        pendentes.length === 1
          ? "1 ação vermelha aguardando sua aprovação"
          : `${pendentes.length} ações vermelhas aguardando sua aprovação`;
      aprBanner.innerHTML = `<span><strong>${txt}</strong></span><button type="button" class="btn ok" id="btnIrAprovacoes">Ver agora</button>`;
      aprBanner.hidden = false;
      $("btnIrAprovacoes").addEventListener("click", () => ativarAba("aprovacoes"));
    } else {
      aprBanner.hidden = true;
    }

    const ehConfig = ["perfil", "pastas", "contas", "sistema"].includes(abaAtual);
    $("bannerRemoto").hidden = !(modoRemoto && (ehConfig || window.innerWidth > 820));
  }

  // Modo remoto (celular fora do PC): configurações e cofre ficam somente leitura.
  function aplicarModoRemoto() {
    if (!modoRemoto) return;
    $("pillRemoto").hidden = false;
    $("pillRemotoMobile").hidden = false;
    document.querySelectorAll(".somentepc").forEach((el) => {
      el.disabled = true;
      el.title = "Alterações de configuração e cofre ficam somente no PC.";
    });
    document.querySelectorAll("#formPerfil input, #formPastas input, #formCofre input").forEach((inp) => {
      inp.disabled = true;
      inp.readOnly = true;
    });
    atualizarBannersContextuais();
  }
  aplicarModoRemoto();

  // Drawer mobile
  function abrirDrawer(abrir) {
    const sb = $("sidebar");
    const bd = $("drawerBackdrop");
    const btn = $("btnMenuMobile");
    sb.classList.toggle("aberto", abrir);
    bd.hidden = !abrir;
    btn.setAttribute("aria-expanded", String(abrir));
  }
  $("btnMenuMobile").addEventListener("click", () => abrirDrawer(!$("sidebar").classList.contains("aberto")));
  $("btnFecharMenu").addEventListener("click", () => abrirDrawer(false));
  $("drawerBackdrop").addEventListener("click", () => abrirDrawer(false));
  $("btnMaisMobile").addEventListener("click", () => abrirDrawer(true));

  // Troca de aba (sincroniza sidebar e bottom-nav)
  function ativarAba(tab) {
    if (!tab) return;
    abaAtual = tab;
    document.querySelectorAll(".nav-item[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".bnav-item[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tab}`));
    abrirDrawer(false);
    atualizarBannersContextuais();
  }
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => ativarAba(btn.dataset.tab));
  });

  // Modal de detalhes do selo de IA
  function abrirModalSelo(seloId) {
    const selo = (estado?.selos?.selos || []).find((s) => s.id === seloId);
    if (!selo) return;
    $("modalSeloTitulo").textContent = `${selo.nome}${selo.papel === "supervisor" ? " · Comandante" : " · Estagiário"}`;
    const cls = selo.estado === "verificado" ? "ok" : selo.estado === "atencao" ? "warn" : "erro";
    $("modalSeloCorpo").innerHTML = `
      <div><span class="pill ${cls}">Estado: ${esc(selo.estado)}</span> <span class="pill">Canal: ${esc(selo.canal.toUpperCase())}</span></div>
      <div class="muted"><strong>Última checagem:</strong> ${esc(fmtDataHora(selo.checadoEm))}</div>
      <div class="muted"><strong>Modelos prontos (${selo.modelosProntos.length}/${selo.totalModelos}):</strong> ${esc(selo.modelosProntos.join(", ") || "nenhum")}</div>
      ${selo.modelosFalharam.length ? `<div class="muted" style="color:var(--warn)"><strong>Indisponíveis:</strong> ${esc(selo.modelosFalharam.join(", "))}</div>` : ""}
      ${selo.motivo ? `<div style="color:var(--warn)"><strong>Motivo:</strong> ${esc(selo.motivo)}</div>` : ""}
      ${selo.acaoSugerida ? `<div><strong>Como resolver:</strong> ${esc(selo.acaoSugerida)}</div>` : ""}
    `;
    $("modalSelo").hidden = false;
  }
  const fecharModalSelo = () => { $("modalSelo").hidden = true; };
  $("btnFecharModalSelo").addEventListener("click", fecharModalSelo);
  $("btnOkModalSelo").addEventListener("click", fecharModalSelo);
  $("modalSelo").addEventListener("click", (ev) => { if (ev.target === $("modalSelo")) fecharModalSelo(); });
  $("btnRetestarSelo").addEventListener("click", async () => {
    fecharModalSelo();
    await checarSelos();
  });

  function htmlSelos(selos) {
    return selos
      .map((s) => {
        const cls = s.estado === "verificado" ? "ok" : s.estado === "atencao" ? "warn" : "erro";
        const icone = s.estado === "verificado" ? "✓" : s.estado === "atencao" ? "!" : "✕";
        const tip = `${s.nome} · Modelos: ${(s.modelosProntos || []).join(", ") || "nenhum"}${s.motivo ? " · " + s.motivo : ""}`;
        return `<button type="button" class="pill ${cls} clickable" title="${esc(tip)}" data-selo="${esc(s.id)}">${icone} ${esc(s.id)}${s.papel === "supervisor" ? " ★" : ""}</button>`;
      })
      .join("");
  }

  function urlOfficeMesmoHost(office) {
    if (!office?.porta) return office?.url ? office.url + "/" : "";
    const host = window.location.hostname || "127.0.0.1";
    const proto = window.location.protocol === "https:" ? "https:" : "http:";
    return `${proto}//${host}:${office.porta}/`;
  }

  function renderTopbar(d) {
    const ws = d.workspace?.workspace;
    $("subtituloWorkspace").textContent = ws
      ? `${ws.nome} · ${ws.usuario?.comoChamar || "KTN"} · Boletim ${ws.usuario?.horarioBoletim || "08:00"}`
      : "Workspace não carregado";

    const noAr = !!d.office?.noAr;
    const ver = d.office?.versaoDetectada || d.office?.versaoPresa || "";
    $("statusOffice").className = `pill ${noAr ? "ok" : "erro"}`;
    $("statusOffice").textContent = noAr ? `Office v${ver} · No ar` : "Office fora do ar";
    $("statusOfficeMobile").className = `pill ${noAr ? "ok" : "erro"}`;
    $("statusOfficeMobile").textContent = noAr ? `Office v${ver} ✓` : "Office off";

    if (noAr && !officeFrameCarregado) {
      $("officeFrame").src = urlOfficeMesmoHost(d.office);
      officeFrameCarregado = true;
    }

    const selos = d.selos?.selos || [];
    const markupSelos = htmlSelos(selos);
    $("selosContainer").innerHTML = markupSelos;
    $("selosContainerMobile").innerHTML = markupSelos;
    document.querySelectorAll("[data-selo]").forEach((el) => {
      el.addEventListener("click", () => abrirModalSelo(el.dataset.selo));
    });

    const supBanner = $("alertaSupervisor");
    if (d.selos?.supervisorBloqueado) {
      supBanner.textContent = d.selos.avisoTopo || "Supervisor indisponível. Tarefas novas aguardam o supervisor voltar.";
      supBanner.hidden = false;
    } else {
      supBanner.hidden = true;
    }

    const pendentes = d.aprovacoes?.pendentes || [];
    $("badgeAprovacoes").textContent = String(pendentes.length);
    const bAprMob = $("badgeAprovacoesMobile");
    bAprMob.textContent = String(pendentes.length);
    bAprMob.hidden = pendentes.length === 0;
    atualizarBannersContextuais();

    const frentesAtivas = (d.frentes?.frentes || []).filter((f) => ["na_fila", "trabalhando", "aguardando_voce"].includes(f.status));
    $("badgeFrentes").textContent = String(frentesAtivas.length);
    const bFrMob = $("badgeFrentesMobile");
    bFrMob.textContent = String(frentesAtivas.length);
    bFrMob.hidden = frentesAtivas.length === 0;

    $("listaEquipe").innerHTML = selos.length
      ? selos
          .map(
            (s) => `
          <div class="equipe-card">
            <strong>${esc(s.nome)}</strong> (${esc(s.papel)})
            <small>Estado: ${esc(s.estado)} · Canal: ${esc(s.canal.toUpperCase())}</small>
            ${s.motivo ? `<small style="color:var(--warn)">${esc(s.motivo)}</small>` : ""}
          </div>`,
          )
          .join("")
      : `<div class="muted">Nenhuma IA conectada.</div>`;
  }

  function renderAprovacoes(d) {
    const pendentes = d.aprovacoes?.pendentes || [];
    $("listaAprovacoesPendentes").innerHTML = pendentes.length
      ? pendentes
          .map(
            (item) => `
        <div class="card vermelho">
          <h3 class="card-title-row"><span class="ico">🔴</span><span class="txt">${esc(item.ferramenta)} · <span class="muted">${esc(item.agente)} (${esc(item.perfil)})</span></span></h3>
          <div><strong>Impacto:</strong> ${esc(item.impacto)}</div>
          ${item.conteudoExterno ? `<div style="color:var(--warn);margin-top:4px">⚠️ Sessão leu conteúdo externo (autoaprovação bloqueada).</div>` : ""}
          <pre>${esc(JSON.stringify(item.parametros || {}, null, 2))}</pre>
          <div class="acoes-card">
            <button class="btn ok" data-apr-id="${esc(item.id)}" data-apr-ok="1">✓ Aprovar esta vez</button>
            <button class="btn danger-outline" data-apr-id="${esc(item.id)}" data-apr-ok="0">✕ Recusar</button>
          </div>
        </div>`,
          )
          .join("")
      : `<div class="card muted">Nenhuma ação vermelha aguardando aprovação.</div>`;

    document.querySelectorAll("[data-apr-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await api("/aprovacoes/responder", {
            id: btn.dataset.aprId,
            aprovar: btn.dataset.aprOk === "1",
          });
          avisar(btn.dataset.aprOk === "1" ? "Ação aprovada." : "Ação recusada.");
          ultimoHashRender = "";
          await atualizar();
        } catch (e) {
          avisar(`Erro: ${e.message}`);
        }
      });
    });

    const hist = (d.aprovacoes?.historico || []).filter((i) => i.status !== "pendente");
    $("listaAprovacoesHistorico").innerHTML = hist.length
      ? hist
          .slice(0, 20)
          .map(
            (i) => `<div class="card"><strong>${esc(i.ferramenta)}</strong> · ${esc(i.status)} · <span class="muted">${esc(i.impacto)}</span></div>`,
          )
          .join("")
      : `<div class="muted">Sem histórico ainda.</div>`;
  }

  function renderFrentes(d) {
    const lista = d.frentes?.frentes || [];
    $("listaFrentes").innerHTML = lista.length
      ? lista
          .map(
            (f) => `
        <div class="card">
          <h3>${esc(f.titulo)}</h3>
          <div class="pill ${f.status === "pronta" ? "ok" : f.status === "falhou" || f.status === "cancelada" ? "erro" : "warn"}">${esc(f.status)}</div>
          <p class="muted" style="margin-top:8px">IA: <strong>${esc(f.ia)}</strong>/${esc(f.modelo)} (${esc(f.canal)})</p>
          <p class="muted">${esc(f.motivoEscolha)}</p>
          ${f.revisor ? `<p class="muted">Revisão cruzada: ${esc(f.revisor)} (${esc(f.revisaoStatus || "pendente")})</p>` : ""}
        </div>`,
          )
          .join("")
      : `<div class="card muted">Nenhuma frente aberta ainda. Peça algo na Conversa para o supervisor dividir o trabalho.</div>`;
  }

  function renderBoletins(d) {
    const lista = d.boletins || [];
    const kpiEl = $("boletimKpis");
    if (lista.length && lista[0].coleta) {
      const c = lista[0].coleta;
      const sitesOk = (c.sites || []).filter((s) => s.noAr).length;
      const sitesTot = (c.sites || []).length;
      kpiEl.innerHTML = `
        <div class="kpi"><small>Sites no ar</small><strong style="color:${sitesOk === sitesTot ? "var(--ok)" : "var(--warn)"}">${sitesOk}/${sitesTot}</strong></div>
        <div class="kpi"><small>Erros Workers (24h)</small><strong style="color:${c.workers?.totalErros24h ? "var(--danger)" : "var(--ok)"}">${c.workers?.totalErros24h ?? 0}</strong></div>
        <div class="kpi"><small>E-mails novos</small><strong>${c.emails?.totalNovos ?? 0}</strong></div>
        <div class="kpi"><small>Leads Central</small><strong>${c.leads?.totalNovos ?? 0}</strong></div>
      `;
      kpiEl.hidden = false;
    } else {
      kpiEl.hidden = true;
    }

    $("listaBoletins").innerHTML = lista.length
      ? lista
          .map(
            (b) => `
        <div class="card">
          <h3>${b.ok ? "☀️ Boletim" : "⚠️ Aviso do boletim"} · <span class="muted">${esc(fmtDataHora(b.geradoEm))}</span></h3>
          <pre>${esc(b.ok ? b.texto : b.aviso || "Falha")}</pre>
        </div>`,
          )
          .join("")
      : `<div class="card muted">Nenhum boletim gerado ainda. Clique em "Rodar boletim agora" para executar a leitura verde.</div>`;
  }

  function renderConfigs(d) {
    const ws = d.workspace?.workspace;
    if (ws?.usuario) {
      const f = $("formPerfil");
      if (document.activeElement?.form !== f) {
        f.nome.value = ws.usuario.nome || "";
        f.comoChamar.value = ws.usuario.comoChamar || "";
        f.tom.value = ws.usuario.tom || "";
        f.formato.value = ws.usuario.formato || "";
        f.horarioBoletim.value = ws.usuario.horarioBoletim || "08:00";
      }
    }
    if (ws?.pastas) {
      const f = $("formPastas");
      if (document.activeElement?.form !== f) {
        f.trabalho.value = ws.pastas.trabalho || "";
        f.dados.value = ws.pastas.dados || "";
        f.biblioteca.value = ws.pastas.biblioteca || "";
      }
    }

    const acc = d.workspace?.accounts;
    if (acc) {
      const blocos = [];
      for (const e of acc.emails || []) {
        blocos.push(`<div class="card"><h3 class="card-title-row"><span class="ico">✉️</span><span class="txt">${esc(e.endereco)}</span></h3><p class="muted">${esc(e.serve_para)}</p></div>`);
      }
      for (const t of acc.telefones || []) {
        const jarvis = t.canal_do_jarvis === true || t.canal_do_jarvis === "sim" ? "Sim" : "Não";
        blocos.push(`<div class="card"><h3 class="card-title-row"><span class="ico">📱</span><span class="txt">${esc(t.numero)} (${esc(t.tipo)})</span></h3><p class="muted">${esc(t.serve_para)} · Canal do Jarvis: ${jarvis}</p></div>`);
      }
      for (const c of acc.contas || []) {
        blocos.push(`<div class="card"><h3 class="card-title-row"><span class="ico">🔑</span><span class="txt">${esc(c.servico)} ${esc(c.usuario || c.conta || "")}</span></h3><p class="muted">${esc(c.serve_para)}</p>${c.login ? `<small class="muted">Cofre: ${esc(c.login)}</small>` : ""}</div>`);
      }
      $("listaContas").innerHTML = blocos.join("") || `<div class="muted">Sem contas cadastradas.</div>`;
    }

    const cofre = d.cofreStatus || {};
    $("listaCofre").innerHTML = Object.entries(cofre)
      .map(
        ([k, ok]) =>
          `<div class="pill ${ok ? "ok" : "warn"}">${ok ? "✓" : "○"} secret://${esc(k)} (${ok ? "no cofre" : "ausente"})</div>`,
      )
      .join("");

    $("caminhoAuditoria").textContent = d.auditoria?.arquivo ? `Log JSONL: ${d.auditoria.arquivo}` : "Log de auditoria em disco";
    const regs = d.auditoria?.registros || [];
    $("listaAuditoria").innerHTML = regs.length
      ? regs
          .slice(0, 50)
          .map(
            (r) => `<div class="log-row"><span class="ts">${esc(r.quando.slice(11, 19))}</span><strong>[${esc(r.nivel || r.status)}]</strong><span>${esc(r.agente)}: ${esc(r.impacto)}</span></div>`,
          )
          .join("")
      : `<div class="muted">Sem registros ainda.</div>`;
  }

  async function atualizar() {
    try {
      const novo = await api("/estado");
      const hash = JSON.stringify(novo);
      estado = novo;
      if (hash === ultimoHashRender) return;
      ultimoHashRender = hash;
      renderTopbar(estado);
      renderAprovacoes(estado);
      renderFrentes(estado);
      renderBoletins(estado);
      renderConfigs(estado);
    } catch {
      $("statusOffice").className = "pill erro";
      $("statusOffice").textContent = "Sem conexão com a Central";
      $("statusOfficeMobile").className = "pill erro";
      $("statusOfficeMobile").textContent = "Sem conexão";
    }
  }

  async function checarSelos() {
    try {
      await api("/selos/checar", {});
      avisar("Detecção das IAs atualizada.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro: ${e.message}`);
    }
  }

  $("btnPararTudo").addEventListener("click", async () => {
    try {
      const r = await api("/parar-tudo", { motivo: "Botão Parar tudo clicado na Central de Comando." });
      avisar(`Parado: ${r.frentesCanceladas} frente(s), ${r.aprovacoesCanceladas} aprovação(ões), ${r.tokensRevogados} token(s).`);
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro ao parar tudo: ${e.message}`);
    }
  });

  $("btnChecarSelos").addEventListener("click", checarSelos);
  $("btnChecarSelosMobile").addEventListener("click", checarSelos);

  $("btnRodarBoletim").addEventListener("click", async () => {
    try {
      avisar("Gerando boletim da manhã…");
      const r = await api("/boletim/agora", {});
      avisar(r.boletim?.ok ? "Boletim gerado (nível verde)." : r.boletim?.aviso || "Aviso no boletim.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Boletim: ${e.message}`);
      ultimoHashRender = "";
      await atualizar();
    }
  });

  $("formPerfil").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (modoRemoto) return avisar("Alterações de perfil ficam somente no PC.");
    const f = ev.target;
    const atual = estado?.workspace?.workspace?.usuario || {};
    try {
      await api("/workspace/usuario", {
        ...atual,
        nome: f.nome.value.trim(),
        comoChamar: f.comoChamar.value.trim(),
        tom: f.tom.value.trim(),
        formato: f.formato.value.trim(),
        horarioBoletim: f.horarioBoletim.value.trim(),
      });
      avisar("Perfil salvo.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro: ${e.message}`);
    }
  });

  $("formPastas").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (modoRemoto) return avisar("Alterações de pastas ficam somente no PC.");
    const f = ev.target;
    try {
      await api("/workspace/pastas", {
        trabalho: f.trabalho.value.trim(),
        dados: f.dados.value.trim(),
        biblioteca: f.biblioteca.value.trim(),
      });
      avisar("Raízes de pastas atualizadas.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro: ${e.message}`);
    }
  });

  $("formCofre").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (modoRemoto) return avisar("O cofre só pode ser alterado no PC.");
    const f = ev.target;
    try {
      await api("/cofre/definir", { nome: f.nome.value.trim(), valor: f.valor.value });
      f.valor.value = "";
      avisar("Segredo salvo no cofre do sistema.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro: ${e.message}`);
    }
  });

  atualizar();
  setInterval(atualizar, 4000);
})();
