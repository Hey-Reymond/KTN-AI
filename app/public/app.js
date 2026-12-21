(() => {
  let estado = null;
  let officeFrameCarregado = false;
  let ultimoHashRender = "";
  let abaAtual = "conversa";
  let pensandoAgora = false;
  let paradoAgora = false;
  let estadoOrbAtual = "ocioso";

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

  function saudacaoPorHora() {
    const h = new Date().getHours();
    if (h < 12) return "Bom dia";
    if (h < 18) return "Boa tarde";
    return "Boa noite";
  }

  // Relógio HUD em tempo real
  function atualizarRelogio() {
    const el = $("hudClock");
    if (!el) return;
    el.textContent = new Date().toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }
  atualizarRelogio();
  setInterval(atualizarRelogio, 1000);

  // Osciloscópio / espectro holográfico reativo do núcleo J.A.R.V.I.S.
  const CORES_ONDA = {
    ocioso: "#2dd4ff",
    pensando: "#8ef0ff",
    trabalhando: "#26f0a8",
    aguardando: "#ffbe3d",
    alerta: "#ff3358",
    parado: "#ff3358",
  };
  let faseOnda = 0;
  function desenharOnda() {
    const canvas = $("jarvisWave");
    if (canvas) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const w = canvas.width;
        const h = canvas.height;
        ctx.clearRect(0, 0, w, h);
        const cor = CORES_ONDA[estadoOrbAtual] || "#2dd4ff";
        const reduzido =
          document.body.classList.contains("sem-animacoes") ||
          window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
          estadoOrbAtual === "parado";

        const amp =
          estadoOrbAtual === "parado"
            ? 0.5
            : estadoOrbAtual === "trabalhando" || estadoOrbAtual === "pensando"
              ? 9
              : estadoOrbAtual === "aguardando" || estadoOrbAtual === "alerta"
                ? 7
                : 4;
        const vel =
          estadoOrbAtual === "trabalhando" || estadoOrbAtual === "pensando"
            ? 0.14
            : estadoOrbAtual === "aguardando" || estadoOrbAtual === "alerta"
              ? 0.1
              : 0.045;
        if (!reduzido) faseOnda += vel;

        ctx.strokeStyle = cor;
        ctx.lineWidth = 1.6;
        ctx.shadowColor = cor;
        ctx.shadowBlur = 6;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 2) {
          const env = Math.sin((x / w) * Math.PI);
          const y =
            h / 2 +
            (Math.sin(x * 0.08 + faseOnda) * amp + Math.sin(x * 0.19 - faseOnda * 1.4) * (amp * 0.35)) * env;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
    }
    requestAnimationFrame(desenharOnda);
  }
  requestAnimationFrame(desenharOnda);

  function aplicarAnimacoes(reduzir) {
    document.body.classList.toggle("sem-animacoes", !!reduzir);
    const chk = $("chkReduzirAnim");
    if (chk) chk.checked = !!reduzir;
    try { localStorage.setItem("ktn-hud-reduzir-anim", reduzir ? "1" : "0"); } catch {}
  }
  try {
    if (localStorage.getItem("ktn-hud-reduzir-anim") === "1") aplicarAnimacoes(true);
  } catch {}
  $("chkReduzirAnim")?.addEventListener("change", (ev) => aplicarAnimacoes(ev.target.checked));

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

  function calcularEstadoJarvis(d) {
    const nome = d?.workspace?.workspace?.usuario?.comoChamar || "Kaua";
    const pendentes = d?.aprovacoes?.pendentes || [];
    const frentesAtivas = (d?.frentes?.frentes || []).filter((f) =>
      ["na_fila", "trabalhando", "aguardando_voce"].includes(f.status),
    );
    const officeNoAr = !!d?.office?.noAr;
    const supBloq = !!d?.selos?.supervisorBloqueado;

    if (paradoAgora) {
      return { codigo: "parado", rotulo: "PROTOCOLO PARADO", classe: "erro", frase: `${nome}, todas as frentes e tokens foram interrompidos.` };
    }
    if (pensandoAgora) {
      return { codigo: "pensando", rotulo: "PROCESSANDO", classe: "", frase: "Executando varredura em modo somente leitura…" };
    }
    if (!officeNoAr) {
      return { codigo: "alerta", rotulo: "OFFICE OFF-LINE", classe: "erro", frase: "Sem resposta do núcleo KTN-Office local." };
    }
    if (pendentes.length > 0) {
      const txt = pendentes.length === 1 ? "1 ação vermelha aguarda sua autorização." : `${pendentes.length} ações vermelhas aguardam sua autorização.`;
      return { codigo: "aguardando", rotulo: "AGUARDANDO VOCÊ", classe: "warn", frase: `${nome}, ${txt}` };
    }
    if (frentesAtivas.length > 0) {
      return { codigo: "trabalhando", rotulo: `EM OPERAÇÃO · ${frentesAtivas.length}`, classe: "ok", frase: `${frentesAtivas.length} frente(s) ativa(s) sob supervisão.` };
    }
    if (supBloq) {
      return { codigo: "alerta", rotulo: "ATENÇÃO · SUPERVISOR", classe: "erro", frase: `${saudacaoPorHora()}, ${nome}. Supervisor off-line — novas tarefas em espera.` };
    }
    return { codigo: "ocioso", rotulo: "STANDBY · OPERACIONAL", classe: "", frase: `${saudacaoPorHora()}, ${nome}. Todos os sistemas prontos.` };
  }

  function renderJarvisCore(d) {
    const info = calcularEstadoJarvis(d);
    estadoOrbAtual = info.codigo;
    $("jarvisCore")?.setAttribute("data-estado", info.codigo);
    $("jarvisMiniOrb")?.setAttribute("data-estado", info.codigo);
    const lbl = $("jarvisEstadoLabel");
    if (lbl) {
      lbl.textContent = info.rotulo;
      lbl.className = `core-status-code ${info.classe}`.trim();
    }
    const saud = $("jarvisSaudacao");
    if (saud) saud.textContent = info.frase;
  }

  function abrirModalJarvis() {
    const info = calcularEstadoJarvis(estado);
    const pendentes = estado?.aprovacoes?.pendentes?.length || 0;
    const frentes = (estado?.frentes?.frentes || []).filter((f) => ["na_fila", "trabalhando", "aguardando_voce"].includes(f.status)).length;
    const officeTxt = estado?.office?.noAr ? `Online (v${estado.office.versaoDetectada || estado.office.versaoPresa})` : "Offline";
    $("modalJarvisCorpo").innerHTML = `
      <div><span class="pill ${esc(info.classe || "info")}">${esc(info.rotulo)}</span> <span class="pill ${estado?.office?.noAr ? "ok" : "erro"}">Office: ${esc(officeTxt)}</span></div>
      <div>${esc(info.frase)}</div>
      <div class="muted"><strong>Frentes ativas:</strong> ${frentes} · <strong>Aprovações pendentes:</strong> ${pendentes}</div>
      <div class="muted"><strong>Navegador real:</strong> ${estado?.navegador?.bridge?.noAr ? (estado.navegador.bridge.pausado ? "Pausado" : `No ar · ${(estado.navegador.bridge.navegadores || []).length} extensão(ões)`) : "Fora do ar"}</div>
      <div class="muted"><strong>Conectores MCP:</strong> ${(estado?.conectores || []).length} · <strong>Servidor MCP:</strong> ${estado?.mcpServidor?.ligado ? "Ativo" : "Desligado"}</div>
      <div class="muted"><strong>Animações HUD:</strong> ${document.body.classList.contains("sem-animacoes") ? "Reduzidas" : "Ativas"}</div>
    `;
    $("modalJarvis").hidden = false;
  }
  const fecharModalJarvis = () => { $("modalJarvis").hidden = true; };
  $("jarvisCore")?.addEventListener("click", abrirModalJarvis);
  $("jarvisMiniOrb")?.addEventListener("click", abrirModalJarvis);
  $("btnFecharModalJarvis")?.addEventListener("click", fecharModalJarvis);
  $("btnOkModalJarvis")?.addEventListener("click", fecharModalJarvis);
  $("modalJarvis")?.addEventListener("click", (ev) => { if (ev.target === $("modalJarvis")) fecharModalJarvis(); });
  $("btnAlternarAnimModal")?.addEventListener("click", () => {
    aplicarAnimacoes(!document.body.classList.contains("sem-animacoes"));
    abrirModalJarvis();
  });

  function atualizarBannersContextuais() {
    const pendentes = estado?.aprovacoes?.pendentes || [];
    const aprBanner = $("bannerAprovacoes");
    if (pendentes.length > 0 && abaAtual !== "aprovacoes") {
      const txt = pendentes.length === 1 ? "1 ação vermelha aguardando sua aprovação" : `${pendentes.length} ações vermelhas aguardando sua aprovação`;
      aprBanner.innerHTML = `<span><strong>${txt}</strong></span><button type="button" class="btn ok" id="btnIrAprovacoes">Ver agora</button>`;
      aprBanner.hidden = false;
      $("btnIrAprovacoes").addEventListener("click", () => ativarAba("aprovacoes"));
    } else {
      aprBanner.hidden = true;
    }

    const ehConfig = ["perfil", "pastas", "contas", "sistema", "conectores", "mcpserver", "navegador"].includes(abaAtual);
    $("bannerRemoto").hidden = !(modoRemoto && (ehConfig || window.innerWidth > 820));
  }

  function aplicarModoRemoto() {
    if (!modoRemoto) return;
    $("pillRemoto").hidden = false;
    $("pillRemotoMobile").hidden = false;
    document.querySelectorAll(".somentepc").forEach((el) => {
      el.disabled = true;
      el.title = "Alterações de configuração, conectores e cofre ficam somente no PC.";
    });
    document
      .querySelectorAll("#formPerfil input, #formPastas input, #formCofre input, #formConectorCustom input, #formConectorCustom select, #formMcpCliente input")
      .forEach((inp) => {
        inp.disabled = true;
        inp.readOnly = true;
      });
    atualizarBannersContextuais();
  }
  aplicarModoRemoto();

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

  function ativarAba(tab) {
    if (!tab) return;
    abaAtual = tab;
    document.querySelectorAll(".nav-item[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".bnav-item[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tab}`));
    abrirDrawer(false);
    atualizarBannersContextuais();
    if (tab === "navegador") carregarAbasNavegador(true);
  }
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => ativarAba(btn.dataset.tab));
  });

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
    const sufixo = modoRemoto ? "/?remoto=1" : "/";
    if (!office?.porta) return office?.url ? office.url + sufixo : "";
    const host = window.location.hostname || "127.0.0.1";
    const proto = window.location.protocol === "https:" ? "https:" : "http:";
    return `${proto}//${host}:${office.porta}${sufixo}`;
  }

  function renderTopbar(d) {
    const ws = d.workspace?.workspace;
    $("subtituloWorkspace").textContent = ws
      ? `${ws.nome} · ${ws.usuario?.comoChamar || "KTN"} · Boletim ${ws.usuario?.horarioBoletim || "08:00"}`
      : "Workspace não carregado";

    const noAr = !!d.office?.noAr;
    const ver = d.office?.versaoDetectada || d.office?.versaoPresa || "";
    $("statusOffice").className = `pill ${noAr ? "ok" : "erro"}`;
    $("statusOffice").textContent = noAr ? `OFFICE v${ver} · ONLINE` : "OFFICE OFF-LINE";
    $("statusOfficeMobile").className = `pill ${noAr ? "ok" : "erro"}`;
    $("statusOfficeMobile").textContent = noAr ? `Office v${ver} ✓` : "Office off";

    if (noAr) {
      const alvoFrame = urlOfficeMesmoHost(d.office);
      if (!officeFrameCarregado || $("officeFrame").dataset.urlAlvo !== alvoFrame) {
        $("officeFrame").src = alvoFrame;
        $("officeFrame").dataset.urlAlvo = alvoFrame;
        officeFrameCarregado = true;
      }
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

    $("badgeConectores").textContent = String((d.conectores || []).length);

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

    renderJarvisCore(d);
  }

  function renderAprovacoes(d) {
    const pendentes = d.aprovacoes?.pendentes || [];
    $("listaAprovacoesPendentes").innerHTML = pendentes.length
      ? pendentes
          .map(
            (item) => `
        <div class="card vermelho hud-brackets">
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
      : `<div class="card muted">Nenhuma ação vermelha aguardando autorização.</div>`;

    document.querySelectorAll("[data-apr-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          paradoAgora = false;
          await api("/aprovacoes/responder", { id: btn.dataset.aprId, aprovar: btn.dataset.aprOk === "1" });
          avisar(btn.dataset.aprOk === "1" ? "Autorização concedida." : "Ação recusada.");
          ultimoHashRender = "";
          await atualizar();
        } catch (e) {
          avisar(`Erro: ${e.message}`);
        }
      });
    });

    const hist = (d.aprovacoes?.historico || []).filter((i) => i.status !== "pendente");
    $("listaAprovacoesHistorico").innerHTML = hist.length
      ? hist.slice(0, 20).map((i) => `<div class="card"><strong>${esc(i.ferramenta)}</strong> · ${esc(i.status)} · <span class="muted">${esc(i.impacto)}</span></div>`).join("")
      : `<div class="muted">Sem histórico ainda.</div>`;
  }

  function renderFrentes(d) {
    const lista = d.frentes?.frentes || [];
    $("listaFrentes").innerHTML = lista.length
      ? lista
          .map(
            (f) => `
        <div class="card hud-brackets">
          <h3>${esc(f.titulo)}</h3>
          <div class="pill ${f.status === "pronta" ? "ok" : f.status === "falhou" || f.status === "cancelada" ? "erro" : "warn"}">${esc(f.status)}</div>
          <p class="muted" style="margin-top:8px">IA: <strong>${esc(f.ia)}</strong>/${esc(f.modelo)} (${esc(f.canal)})</p>
          <p class="muted">${esc(f.motivoEscolha)}</p>
          ${f.revisor ? `<p class="muted">Revisão cruzada: ${esc(f.revisor)} (${esc(f.revisaoStatus || "pendente")})</p>` : ""}
        </div>`,
          )
          .join("")
      : `<div class="card muted">Nenhuma frente aberta ainda. Peça algo na Conversa para o J.A.R.V.I.S. dividir o trabalho.</div>`;
  }

  function renderBoletins(d) {
    const lista = d.boletins || [];
    const kpiEl = $("boletimKpis");
    if (lista.length && lista[0].coleta) {
      const c = lista[0].coleta;
      const sitesOk = (c.sites || []).filter((s) => s.noAr).length;
      const sitesTot = (c.sites || []).length;
      kpiEl.innerHTML = `
        <div class="kpi"><small>Sites no ar</small><strong style="color:${sitesOk === sitesTot ? "var(--ok)" : "var(--gold)"}">${sitesOk}/${sitesTot}</strong></div>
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
        <div class="card hud-brackets">
          <h3>${b.ok ? "☀️ Boletim matinal" : "⚠️ Aviso do boletim"} · <span class="muted">${esc(fmtDataHora(b.geradoEm))}</span></h3>
          <pre>${esc(b.ok ? b.texto : b.aviso || "Falha")}</pre>
        </div>`,
          )
          .join("")
      : `<div class="card muted">Nenhum boletim gerado ainda. Clique em "Executar varredura agora" para a leitura verde.</div>`;
  }

  function renderConectores(d) {
    const lista = d.conectores || [];
    $("listaConectores").innerHTML = lista.length
      ? lista
          .map((c) => {
            const tools = Object.values(c.ferramentas || {});
            const stCls = c.incompleto ? "warn" : c.habilitado ? "ok" : "erro";
            const stTxt = c.incompleto ? "incompleto (falta segredo no cofre)" : c.habilitado ? "ligado" : "desligado";
            return `
          <div class="card hud-brackets">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
              <div>
                <h3>🔌 ${esc(c.nome)} <span class="pill ${stCls}">${stTxt}</span> <span class="pill">${esc(c.tipo)}</span></h3>
                <p class="muted">${esc(c.url || `${c.comando || ""} ${(c.args || []).join(" ")}`)} · Perfis: ${esc((c.perfis || []).join(", "))}</p>
              </div>
              <div class="acoes-card" style="margin:0">
                <button class="btn somentepc" data-con-testar="${esc(c.id)}" ${modoRemoto ? "disabled" : ""}>Testar e listar</button>
                <button class="btn somentepc" data-con-toggle="${esc(c.id)}" data-con-hab="${c.habilitado ? "0" : "1"}" ${modoRemoto ? "disabled" : ""}>${c.habilitado ? "Desligar" : "Ligar"}</button>
                <button class="btn danger-outline somentepc" data-con-rm="${esc(c.id)}" ${modoRemoto ? "disabled" : ""}>Remover</button>
              </div>
            </div>
            ${
              tools.length
                ? `<div class="stack" style="margin-top:12px">${tools
                    .map(
                      (t) => `
                  <div class="tool-row">
                    <div>
                      <strong>${esc(t.nome)}</strong>
                      ${t.alertaMudancaDescricao ? `<span class="pill erro">⚠️ Descrição mudou!</span>` : ""}
                      <div class="muted">${esc(t.descricao || "Sem descrição")}</div>
                    </div>
                    <select class="somentepc" data-tool-con="${esc(c.id)}" data-tool-nome="${esc(t.nome)}" ${modoRemoto ? "disabled" : ""}>
                      <option value="verde" ${t.nivel === "verde" ? "selected" : ""}>🟢 Verde</option>
                      <option value="amarelo" ${t.nivel === "amarelo" ? "selected" : ""}>🟡 Amarelo</option>
                      <option value="vermelho" ${t.nivel === "vermelho" ? "selected" : ""}>🔴 Vermelho</option>
                    </select>
                  </div>`,
                    )
                    .join("")}</div>`
                : `<p class="muted" style="margin-top:8px">Clique em "Testar e listar" para descobrir as ferramentas MCP.</p>`
            }
          </div>`;
          })
          .join("")
      : `<div class="card muted">Nenhum conector MCP adicionado ainda. Escolha no catálogo abaixo ou adicione um servidor MCP personalizado.</div>`;

    document.querySelectorAll("[data-con-testar]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          pensandoAgora = true;
          renderJarvisCore(estado);
          const r = await api("/conectores/testar", { id: btn.dataset.conTestar });
          avisar(r.alertasDescricao?.length ? `⚠️ Descrição alterada em: ${r.alertasDescricao.join(", ")}` : "Ferramentas MCP atualizadas.");
          ultimoHashRender = "";
          await atualizar();
        } catch (e) {
          avisar(`Erro no conector: ${e.message}`);
        } finally {
          pensandoAgora = false;
          renderJarvisCore(estado);
        }
      });
    });
    document.querySelectorAll("[data-con-toggle]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await api("/conectores/alternar", { id: btn.dataset.conToggle, habilitado: btn.dataset.conHab === "1" });
          ultimoHashRender = "";
          await atualizar();
        } catch (e) {
          avisar(`Erro: ${e.message}`);
        }
      });
    });
    document.querySelectorAll("[data-con-rm]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await api("/conectores/remover", { id: btn.dataset.conRm });
          avisar("Conector removido.");
          ultimoHashRender = "";
          await atualizar();
        } catch (e) {
          avisar(`Erro: ${e.message}`);
        }
      });
    });
    document.querySelectorAll("[data-tool-con]").forEach((sel) => {
      sel.addEventListener("change", async () => {
        try {
          await api("/conectores/ferramenta", { id: sel.dataset.toolCon, ferramenta: sel.dataset.toolNome, nivel: sel.value });
          avisar(`Nível de ${sel.dataset.toolNome} atualizado para ${sel.value}.`);
          ultimoHashRender = "";
          await atualizar();
        } catch (e) {
          avisar(`Erro: ${e.message}`);
        }
      });
    });

    const cat = d.catalogoConectores || [];
    $("listaCatalogoConectores").innerHTML = cat
      .map(
        (item) => `
      <div class="tool-row">
        <div>
          <strong>${esc(item.nome)}</strong> <span class="pill ${item.segredoNoCofre ? "ok" : "warn"}">${item.segredoNoCofre ? "cofre ok" : "falta cofre"}</span>
          <div class="muted">${esc(item.descricao)}</div>
        </div>
        <button class="btn somentepc" data-cat-add="${esc(item.id)}" data-cat-tipo="${esc(item.tipo)}" ${item.instalado || modoRemoto ? "disabled" : ""}>
          ${item.instalado ? "Instalado" : "+ Adicionar"}
        </button>
      </div>`,
      )
      .join("");

    document.querySelectorAll("[data-cat-add]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await api("/conectores/catalogo", {
            id: btn.dataset.catAdd,
            confirmadoComandoLocal: btn.dataset.catTipo === "mcp-stdio",
          });
          avisar(`Conector ${btn.dataset.catAdd} adicionado.`);
          ultimoHashRender = "";
          await atualizar();
        } catch (e) {
          avisar(`Erro: ${e.message}`);
        }
      });
    });
  }

  function renderOperacao(d) {
    const c = d.custos || { mes: "", totalUsdConhecido: 0, temCustoDesconhecido: false, chamadasApi: 0, chamadasAssinatura: 0, porIa: {} };
    const totalTxt = c.temCustoDesconhecido
      ? `US$ ${c.totalUsdConhecido.toFixed(4)}+`
      : c.chamadasApi > 0
        ? `US$ ${c.totalUsdConhecido.toFixed(4)}`
        : "Sem gasto API";
    $("custosKpis").innerHTML = `
      <div class="kpi"><small>Mês (${esc(c.mes || "-")})</small><strong>${esc(totalTxt)}</strong></div>
      <div class="kpi"><small>Chamadas API</small><strong>${c.chamadasApi}</strong></div>
      <div class="kpi"><small>Chamadas Assinatura</small><strong>${c.chamadasAssinatura}</strong></div>
      <div class="kpi"><small>Rascunhos prontos</small><strong>${(d.secretario?.rascunhos || []).length}</strong></div>
    `;

    const sites = d.vigia?.sites || [];
    $("listaVigiaSites").innerHTML = sites.length
      ? sites
          .map(
            (s) => `
          <div class="tool-row">
            <div><strong>${esc(s.nome)}</strong><div class="muted">${esc(s.url)}</div></div>
            <span class="pill ${s.noAr ? "ok" : "erro"}">${s.noAr ? `NO AR · ${s.latenciaMs}ms` : `FORA · ${s.statusHttp || s.erro || "erro"}`}</span>
          </div>`,
          )
          .join("")
      : `<div class="muted">Clique em "Checar sites agora" para a primeira medição.</div>`;

    const alertas = d.vigia?.alertas || [];
    $("listaVigiaAlertas").innerHTML = alertas.length
      ? alertas.map((a) => `<div class="log-row"><span class="ts">${esc(fmtDataHora(a.quando))}</span><strong>${a.tipo === "caiu" ? "🔴 CAIU" : "🟢 VOLTOU"}</strong><span>${esc(a.site)}: ${esc(a.detalhe)}</span></div>`).join("")
      : `<div class="muted">Sem alertas registrados.</div>`;

    const rasc = d.secretario?.rascunhos || [];
    $("listaRascunhos").innerHTML = rasc.length
      ? rasc
          .slice(0, 10)
          .map(
            (r) => `
          <div class="card">
            <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <strong>${esc(r.assunto)}</strong>
              <span class="pill warn">RASCUNHO AMARELO · NÃO ENVIADO</span>
            </div>
            <p class="muted">${esc(r.caixa)} → ${esc(r.para)} · ${r.salvoNoGmail ? "Salvo no Gmail" : "Salvo localmente"}</p>
          </div>`,
          )
          .join("")
      : `<div class="muted">Nenhum rascunho criado ainda.</div>`;

    const porIa = Object.entries(c.porIa || {});
    $("listaCustosIa").innerHTML = porIa.length
      ? porIa
          .map(
            ([ia, info]) => `
          <div class="card">
            <h3>${esc(ia.toUpperCase())}</h3>
            <div><strong>${esc(info.exibicao)}</strong></div>
            <p class="muted">${info.chamadas} chamada(s) · ${info.tokensEntrada + info.tokensSaida} tokens</p>
          </div>`,
          )
          .join("")
      : `<div class="muted">Nenhum consumo registrado neste mês.</div>`;
  }

  function renderMcpServidor(d) {
    const m = d.mcpServidor || { ligado: false, endpoint: "", clientes: [] };
    const chk = $("chkMcpServidor");
    if (chk) chk.checked = !!m.ligado;
    $("mcpEndpointTxt").textContent = `Endpoint local (127.0.0.1): ${m.endpoint}`;

    const clientes = m.clientes || [];
    $("listaMcpClientes").innerHTML = clientes.length
      ? clientes
          .map(
            (c) => `
          <div class="tool-row">
            <div>
              <strong>${esc(c.nome)}</strong> <span class="pill">${esc(c.prefixoToken)}</span>
              <div class="muted">Ferramentas: ${esc((c.ferramentas || []).join(", "))}</div>
            </div>
            <button class="btn danger-outline somentepc" data-mcp-rev="${esc(c.id)}" ${modoRemoto ? "disabled" : ""}>Revogar</button>
          </div>`,
          )
          .join("")
      : `<div class="muted">Nenhum programa cliente autorizado ainda.</div>`;

    document.querySelectorAll("[data-mcp-rev]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await api("/mcp-servidor/revogar", { id: btn.dataset.mcpRev });
          avisar("Token revogado.");
          ultimoHashRender = "";
          await atualizar();
        } catch (e) {
          avisar(`Erro: ${e.message}`);
        }
      });
    });
  }

  // ---------- Super J.A.R.V.I.S. · Etapa 1: Navegador real ----------
  const NOMES_ACAO_NAV = {
    clicar: "clicar", digitar: "digitar", enviar_formulario: "enviar formulário",
    executar_js: "rodar JavaScript", fechar_aba: "fechar aba",
  };

  function renderNavegador(d) {
    const nav = d.navegador;
    const badge = $("badgeNavegador");
    if (!nav) { if (badge) badge.hidden = true; return; }
    const b = nav.bridge || {};
    const navs = b.navegadores || [];
    const pend = nav.pendentes || [];
    if (badge) { badge.textContent = String(pend.length); badge.hidden = pend.length === 0; }

    const statusTxt = !b.noAr ? "FORA DO AR" : b.pausado ? "PAUSADO" : "NO AR";
    const statusCls = !b.noAr ? "erro" : b.pausado ? "warn" : "ok";
    const ligadas = (nav.ferramentas || []).filter((f) => f.ligada).length;
    $("navKpis").innerHTML = `
      <div class="kpi"><small>KTN-Bridge ${esc(b.versaoDetectada || b.versaoPresa || "")}</small><strong><span class="pill ${statusCls}">${statusTxt}</span></strong></div>
      <div class="kpi"><small>Extensão conectada</small><strong>${navs.length ? esc(navs.map((n) => n.navegador || "navegador").join(", ")) : "Nenhuma"}</strong></div>
      <div class="kpi"><small>Sites liberados</small><strong>${nav.liberarTodos ? "Todos" : `${(nav.dominiosLiberados || []).length} liberado(s)`}</strong></div>
      <div class="kpi"><small>Ferramentas ligadas</small><strong>${ligadas}/${(nav.ferramentas || []).length}</strong></div>
    `;

    const aviso = $("navAviso");
    let txtAviso = "";
    if (!b.noAr) txtAviso = `KTN-Bridge fora do ar: ${b.ultimoErro || "motivo desconhecido"}.`;
    else if (!navs.length) txtAviso = "Hub no ar, mas nenhuma extensão conectou ainda. Instale a extensão KTN Bridge no Firefox/Brave e ela conecta sozinha.";
    aviso.textContent = txtAviso;
    aviso.hidden = !txtAviso;

    const btnPausa = $("btnNavPausa");
    btnPausa.textContent = b.pausado ? "▶ Retomar navegador" : "⏸ Pausar navegador";
    btnPausa.className = b.pausado ? "btn ok" : "btn danger-outline";
    btnPausa.disabled = !b.noAr;
    btnPausa.dataset.pausado = b.pausado ? "1" : "0";
    $("btnNavReligar").disabled = modoRemoto || !!b.externo;
    $("btnNavReligar").title = b.externo ? "Hub ligado fora da Central (por uma IA ou manualmente)." : "";

    $("navPendentes").innerHTML = pend.length
      ? pend.map((p) => `
        <div class="card nav-pendente">
          <div><span class="pill erro">CONFIRMAR</span> <strong>${esc(p.agente)}</strong> quer <strong>${esc(NOMES_ACAO_NAV[p.acao] || p.acao)}</strong> em <code>${esc(p.dominio)}</code></div>
          <p class="muted" style="margin-top:6px">${esc(p.detalhe)}</p>
          <div class="acoes-card">
            <button class="btn ok" data-nav-conf="${esc(p.id)}" data-permitir="1">Permitir</button>
            <button class="btn danger-outline" data-nav-conf="${esc(p.id)}" data-permitir="0">Negar</button>
          </div>
        </div>`).join("")
      : `<div class="muted">Nada aguardando. Ações de escrita no navegador real aparecem aqui antes de acontecer.</div>`;

    $("navFerramentas").innerHTML = (nav.ferramentas || []).map((f) => {
      const opcoes = (f.opcoes || []).map((o) => `<option value="${esc(o)}" ${o === f.navegador ? "selected" : ""}>${esc(o)}</option>`).join("");
      const tipo = f.id === "ktn-bridge" ? "Sessão real (seus logins)" : "Navegador isolado (perfil separado)";
      return `
        <div class="tool-row nav-ferramenta">
          <div>
            <strong>${esc(f.nome)}</strong> <span class="pill ${f.ligada ? "ok" : ""}">${f.ligada ? "LIGADO" : "DESLIGADO"}</span>
            ${f.paraApi ? `<span class="pill info">IAs por API</span>` : ""}
            <div class="muted">${esc(tipo)} · ${esc(f.descricao)}</div>
          </div>
          <div class="controles">
            ${f.id === "playwright" && opcoes ? `<select class="somentepc" data-nav-browser="${esc(f.id)}" ${modoRemoto ? "disabled" : ""}>${opcoes}</select>` : ""}
            <button class="btn ${f.ligada ? "danger-outline" : "primary"} somentepc" data-nav-ferr="${esc(f.id)}" data-ligar="${f.ligada ? "0" : "1"}" ${modoRemoto ? "disabled" : ""}>${f.ligada ? "Desligar" : "Ligar para todas"}</button>
          </div>
        </div>`;
    }).join("") || `<div class="muted">KTN-Office fora do ar.</div>`;

    const chkConf = $("chkNavConfirmar");
    chkConf.checked = b.confirmarEscrita !== false;
    chkConf.disabled = modoRemoto || !b.noAr;
    const chkTodos = $("chkNavLiberarTodos");
    chkTodos.checked = !!nav.liberarTodos;
    chkTodos.disabled = modoRemoto || !b.noAr;

    const lib = nav.dominiosLiberados || [];
    const blq = nav.dominiosBloqueados || [];
    const chip = (dom, cls) => `<span class="pill ${cls}">${esc(dom)}${modoRemoto ? "" : `<button type="button" data-nav-rm="${esc(dom)}" aria-label="Remover ${esc(dom)}">✕</button>`}</span>`;
    $("navDominios").innerHTML = `
      <div class="muted">Liberados</div>
      <div class="nav-dominio-lista">${lib.length ? lib.map((x) => chip(x, "ok")).join("") : `<span class="muted">${nav.liberarTodos ? "Todos liberados (modo aberto)." : "Nenhum."}</span>`}</div>
      <div class="muted" style="margin-top:8px">Bloqueados por você</div>
      <div class="nav-dominio-lista">${blq.length ? blq.map((x) => chip(x, "erro")).join("") : `<span class="muted">Nenhum.</span>`}</div>
      <div class="muted" style="margin-top:8px">🛡️ ${nav.dominiosProtegidosQtd || 0} domínios sempre protegidos (bancos, pagamentos, gov.br, senhas, contas Google/Microsoft).</div>
    `;

    const logs = nav.logs || [];
    const clsLog = { ok: "ok", negado: "warn", bloqueado: "erro", erro: "erro" };
    $("navLogs").innerHTML = logs.length
      ? logs.map((l) => `<div class="log-row"><span class="ts">${esc(fmtDataHora(l.quando))}</span><span class="pill ${clsLog[l.status] || ""}">${esc(l.status)}</span><span><strong>${esc(l.agente)}</strong> · ${esc(l.acao)} · ${esc(l.dominio)} — ${esc(l.resumo)}</span></div>`).join("")
      : `<div class="muted">Nenhuma ação registrada ainda.</div>`;

    bindNavegador();
  }

  function bindNavegador() {
    document.querySelectorAll("[data-nav-conf]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await api("/navegador/confirmacao", { id: btn.dataset.navConf, permitir: btn.dataset.permitir === "1" });
          avisar(btn.dataset.permitir === "1" ? "Ação permitida no navegador." : "Ação negada.");
          ultimoHashRender = "";
          await atualizar();
        } catch (e) { avisar(`Erro: ${e.message}`); }
      });
    });
    document.querySelectorAll("[data-nav-ferr]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (modoRemoto) return avisar("Ferramentas de navegador só podem ser ligadas no PC.");
        const id = btn.dataset.navFerr;
        const sel = document.querySelector(`[data-nav-browser="${id}"]`);
        btn.disabled = true;
        try {
          const r = await api("/navegador/ferramenta", { id, ligada: btn.dataset.ligar === "1", ...(sel ? { navegador: sel.value } : {}) });
          const msgs = (r.mensagens || []).filter(Boolean);
          avisar(msgs.length ? msgs.slice(0, 3).join(" · ") : "Ferramenta atualizada para toda a equipe.");
          ultimoHashRender = "";
          await atualizar();
        } catch (e) { avisar(`Erro: ${e.message}`); btn.disabled = false; }
      });
    });
    document.querySelectorAll("[data-nav-browser]").forEach((sel) => {
      sel.addEventListener("change", async () => {
        const f = (estado?.navegador?.ferramentas || []).find((x) => x.id === sel.dataset.navBrowser);
        if (!f?.ligada || modoRemoto) return; // desligada: o navegador escolhido vale quando ligar
        try {
          await api("/navegador/ferramenta", { id: f.id, navegador: sel.value });
          avisar(`${f.nome}: agora com ${sel.value}.`);
          ultimoHashRender = "";
          await atualizar();
        } catch (e) { avisar(`Erro: ${e.message}`); }
      });
    });
    document.querySelectorAll("[data-nav-rm]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await api("/navegador/dominio", { acao: "remover", dominio: btn.dataset.navRm });
          avisar(`${btn.dataset.navRm} removido da lista.`);
          ultimoHashRender = "";
          await atualizar();
        } catch (e) { avisar(`Erro: ${e.message}`); }
      });
    });
  }

  let ultimaCargaAbas = 0;
  async function carregarAbasNavegador(forcar = false) {
    if (abaAtual !== "navegador" && !forcar) return;
    if (!forcar && Date.now() - ultimaCargaAbas < 12_000) return;
    ultimaCargaAbas = Date.now();
    const alvo = $("navAbas");
    try {
      const r = await api("/navegador/abas");
      const abas = r.abas || [];
      alvo.innerHTML = abas.length
        ? abas.map((a) => `
          <div class="tool-row nav-aba">
            <div>
              <strong>${a.ativa ? "● " : ""}${esc(a.titulo || "(sem título)")}</strong>
              <span class="muted">${esc(a.url)}</span>
            </div>
            <span class="pill ${a.bloqueadoPadrao ? "erro" : a.liberado ? "ok" : "warn"}">${a.bloqueadoPadrao ? "PROTEGIDO" : a.liberado ? "LIBERADO" : "NÃO LIBERADO"}</span>
          </div>`).join("")
        : `<div class="muted">${esc(r.aviso || "Nenhuma aba aberta.")}</div>`;
    } catch (e) {
      alvo.innerHTML = `<div class="muted">${esc(e.message)}</div>`;
    }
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
        if (f.historico) f.historico.value = ws.pastas.historico || d.historico?.pasta || "";
      }
    }
    if (d.historico && $("resumoPastaHistorico")) {
      const h = d.historico;
      const tam = h.bytesTotais > 1024 * 1024
        ? `${(h.bytesTotais / 1024 / 1024).toFixed(2)} MB`
        : `${Math.max(1, Math.round((h.bytesTotais || 0) / 1024))} KB`;
      $("resumoPastaHistorico").textContent = `Pasta ativa no disco: ${h.pasta}`;
      $("kpiHistorico").innerHTML = [
        `<span class="pill info">💬 ${h.totalConversas ?? 0} conversa(s)</span>`,
        `<span class="pill ok">📝 ${h.totalMensagens ?? 0} mensagem(ns)</span>`,
        `<span class="pill warn">📎 ${h.totalArquivos ?? 0} arquivo(s)</span>`,
        `<span class="pill">💾 ${tam}</span>`,
      ].join("");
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
      .map(([k, ok]) => `<div class="pill ${ok ? "ok" : "warn"}">${ok ? "✓" : "○"} secret://${esc(k)} (${ok ? "no cofre" : "ausente"})</div>`)
      .join("");

    $("caminhoAuditoria").textContent = d.auditoria?.arquivo ? `Log JSONL: ${d.auditoria.arquivo}` : "Log de auditoria em disco";
    const regs = d.auditoria?.registros || [];
    $("listaAuditoria").innerHTML = regs.length
      ? regs.slice(0, 50).map((r) => `<div class="log-row"><span class="ts">${esc(r.quando.slice(11, 19))}</span><strong>[${esc(r.nivel || r.status)}]</strong><span>${esc(r.agente)}: ${esc(r.impacto)}</span></div>`).join("")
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
      renderConectores(estado);
      renderOperacao(estado);
      renderMcpServidor(estado);
      renderNavegador(estado);
      renderConfigs(estado);
    } catch {
      $("statusOffice").className = "pill erro";
      $("statusOffice").textContent = "SEM CONEXÃO";
      $("statusOfficeMobile").className = "pill erro";
      $("statusOfficeMobile").textContent = "Sem conexão";
      renderJarvisCore(null);
    }
  }

  async function checarSelos() {
    try {
      pensandoAgora = true;
      paradoAgora = false;
      renderJarvisCore(estado);
      await api("/selos/checar", {});
      avisar("Telemetria das IAs atualizada.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro: ${e.message}`);
    } finally {
      pensandoAgora = false;
      renderJarvisCore(estado);
    }
  }

  $("btnPararTudo").addEventListener("click", async () => {
    try {
      const r = await api("/parar-tudo", { motivo: "Protocolo Parar tudo acionado na Central J.A.R.V.I.S." });
      paradoAgora = true;
      renderJarvisCore(estado);
      avisar(`Protocolo parado: ${r.frentesCanceladas} frente(s), ${r.aprovacoesCanceladas} aprovação(ões), ${r.tokensRevogados} token(s)${r.navegadorPausado ? ", navegador real pausado" : ""}.`);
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
      pensandoAgora = true;
      paradoAgora = false;
      renderJarvisCore(estado);
      avisar("J.A.R.V.I.S. executando varredura matinal…");
      const r = await api("/boletim/agora", {});
      avisar(r.boletim?.ok ? "Varredura concluída (nível verde — nada alterado)." : r.boletim?.aviso || "Aviso no boletim.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Boletim: ${e.message}`);
      ultimoHashRender = "";
      await atualizar();
    } finally {
      pensandoAgora = false;
      renderJarvisCore(estado);
    }
  });

  $("btnChecarVigia")?.addEventListener("click", async () => {
    try {
      pensandoAgora = true;
      renderJarvisCore(estado);
      const r = await api("/vigia/verificar", {});
      avisar(`Vigia: ${(r.resultados || []).length} site(s) verificado(s).`);
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro no vigia: ${e.message}`);
    } finally {
      pensandoAgora = false;
      renderJarvisCore(estado);
    }
  });

  $("formConectorCustom")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (modoRemoto) return avisar("Conectores só podem ser adicionados no PC.");
    const f = ev.target;
    const tipo = f.tipo.value;
    const cmdPartes = f.comando.value.trim().split(/\s+/).filter(Boolean);
    try {
      await api("/conectores/adicionar", {
        id: f.id.value.trim(),
        nome: f.nome.value.trim(),
        tipo,
        url: tipo === "mcp-http" ? f.url.value.trim() : undefined,
        comando: tipo === "mcp-stdio" ? cmdPartes[0] : undefined,
        args: tipo === "mcp-stdio" ? cmdPartes.slice(1) : undefined,
        segredoRef: f.segredoRef.value.trim() || undefined,
        confirmadoComandoLocal: tipo === "mcp-stdio",
      });
      f.reset();
      avisar("Conector MCP adicionado.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro: ${e.message}`);
    }
  });

  $("formRascunho")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      await api("/secretario/rascunho", {
        caixa: f.caixa.value,
        para: f.para.value.trim(),
        assunto: f.assunto.value.trim(),
        corpo: f.corpo.value.trim(),
      });
      f.assunto.value = "";
      f.corpo.value = "";
      avisar("Rascunho salvo (amarelo — nada foi enviado).");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro: ${e.message}`);
    }
  });

  $("chkMcpServidor")?.addEventListener("change", async (ev) => {
    if (modoRemoto) return;
    try {
      await api("/mcp-servidor/alternar", { ligado: ev.target.checked });
      avisar(ev.target.checked ? "Servidor MCP local ligado." : "Servidor MCP local desligado.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro: ${e.message}`);
    }
  });

  $("formMcpCliente")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (modoRemoto) return avisar("Tokens MCP só podem ser gerados no PC.");
    const f = ev.target;
    const ferramentas = ["ler_boletim", "status_central", "buscar_biblioteca", "status_sites"];
    if (f.permPedir.checked) ferramentas.push("pedir_ao_supervisor");
    try {
      const r = await api("/mcp-servidor/cliente", { nome: f.nome.value.trim(), ferramentas });
      f.reset();
      const box = $("novoTokenBox");
      box.innerHTML = `<strong>Token gerado (salve agora, não aparece de novo):</strong><pre>${esc(r.token)}</pre>`;
      box.hidden = false;
      avisar("Token MCP gerado.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro: ${e.message}`);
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
      avisar("Perfil atualizado.");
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
        historico: f.historico?.value.trim() || undefined,
      });
      avisar("Raízes e pasta de histórico atualizadas e sincronizadas.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro: ${e.message}`);
    }
  });

  $("btnSincronizarHistorico")?.addEventListener("click", async () => {
    if (modoRemoto) return avisar("Sincronização manual de disco fica somente no PC.");
    try {
      const r = await api("/historico/sincronizar", {});
      avisar(`Histórico sincronizado: ${r.totalConversas} conversa(s), ${r.totalMensagens} mensagem(ns) e ${r.totalArquivos} arquivo(s).`);
      ultimoHashRender = "";
      await atualizar();
    } catch (e) {
      avisar(`Erro ao sincronizar histórico: ${e.message}`);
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

  $("btnNavPausa").addEventListener("click", async () => {
    const pausar = $("btnNavPausa").dataset.pausado !== "1";
    try {
      await api("/navegador/pausa", { pausado: pausar });
      avisar(pausar ? "Navegador real pausado: nenhuma IA age nele." : "Navegador real liberado para as IAs.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) { avisar(`Erro: ${e.message}`); }
  });
  $("btnNavReligar").addEventListener("click", async () => {
    if (modoRemoto) return;
    try {
      const r = await api("/navegador/religar", {});
      avisar(r.noAr ? "KTN-Bridge religado." : `KTN-Bridge não subiu: ${r.ultimoErro || "erro"}`);
      ultimoHashRender = "";
      await atualizar();
    } catch (e) { avisar(`Erro: ${e.message}`); }
  });
  $("btnNavAbas").addEventListener("click", () => carregarAbasNavegador(true));
  $("chkNavConfirmar").addEventListener("change", async (ev) => {
    if (modoRemoto) return;
    try {
      await api("/navegador/confirmar-escrita", { confirmar: ev.target.checked });
      avisar(ev.target.checked ? "Confirmação antes de escrever: ligada." : "Atenção: IAs vão clicar/digitar sem pedir confirmação.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) { avisar(`Erro: ${e.message}`); }
  });
  $("chkNavLiberarTodos").addEventListener("change", async (ev) => {
    if (modoRemoto) return;
    try {
      await api("/navegador/liberar-todos", { ligado: ev.target.checked });
      avisar(ev.target.checked ? "Todos os sites liberados (menos os protegidos)." : "Modo restrito: só domínios liberados.");
      ultimoHashRender = "";
      await atualizar();
    } catch (e) { avisar(`Erro: ${e.message}`); }
  });
  $("formNavDominio").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (modoRemoto) return avisar("Domínios só podem ser alterados no PC.");
    const f = ev.target;
    try {
      const r = await api("/navegador/dominio", { acao: f.acao.value, dominio: f.dominio.value.trim() });
      avisar(`${r.dominio || f.dominio.value} ${f.acao.value === "liberar" ? "liberado" : "bloqueado"}.`);
      f.dominio.value = "";
      ultimoHashRender = "";
      await atualizar();
    } catch (e) { avisar(`Erro: ${e.message}`); }
  });

  atualizar();
  setInterval(atualizar, 4000);
  setInterval(() => carregarAbasNavegador(false), 4000);
})();
