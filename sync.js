// sync.js (versão 5) - horários bloqueados + agendamentos + cadastro e carimbos (Supabase)
// + serviços e preços salvos no Supabase (editar pelo painel admin vale para todos).
// + aba "Clientes" no painel admin: alertas de 15 e 30 dias e aniversários.
// Carregue DEPOIS do script principal do index.html.

const SB_URL = 'https://aykqgrmllckigcmophre.supabase.co'; // Project URL
const SB_KEY = 'sb_publishable_LLMA-Yx9ZKdlAe0xEcEyng_c-yyhP0a'; // chave publishable
const SB_H = {
  apikey: SB_KEY,
  'Content-Type': 'application/json'
};
// a chave antiga (eyJ...) também vai no Authorization; a nova (sb_publishable_...) só no apikey
if (SB_KEY.startsWith('eyJ')) SB_H.Authorization = 'Bearer ' + SB_KEY;
const call = (fn, body) =>
  fetch(SB_URL + '/rest/v1/rpc/' + fn, {
    method: 'POST',
    headers: SB_H,
    body: JSON.stringify(body || {})
  });

// ---------- PIN do administrador (o mesmo definido no Supabase) ----------
let askedPin = false;
let pinSessao = null; // guarda o PIN só na memória enquanto o app está aberto
function getPin(force) {
  let pin = localStorage.getItem('cs_srvpin') || pinSessao;
  if (!pin && (force || !askedPin)) {
    askedPin = true;
    pin = prompt('PIN do administrador (o mesmo que você definiu no Supabase):');
    if (pin) pinSessao = pin;
  }
  return pin || null;
}
function pinErrado() {
  localStorage.removeItem('cs_srvpin');
  pinSessao = null;
  askedPin = false;
  alert('PIN do administrador incorreto.');
}

// ---------- conversão servidor -> formato do app ----------
const toApp = r => ({
  id: Number(r.id), date: r.day, time: r.slot, svc: r.svc, svcId: r.svc_id,
  cut: r.cut, price: Number(r.price), dur: r.dur, name: r.name, wa: r.wa,
  free: r.free, status: r.status
});

// só redesenha quando a tela mostra dados (não apaga formulários)
const telaComDados = () =>
  (S.tab === 'book' && (S.step === 'time' || S.step === 'svc')) || S.tab === 'pts' ||
  (S.tab === 'adm' && (S.at === 'bloq' || S.at === 'hoje' || S.at === 'cli'));

// ---------- carregar bloqueios ----------
async function loadBlocked() {
  try {
    const r = await fetch(
      SB_URL + '/rest/v1/blocked_slots?select=day,slot&order=day,slot&day=gte.' + iso(new Date()),
      { headers: SB_H }
    );
    if (r.status === 401 || r.status === 403) {
      if (!window.__avisoChave) {
        window.__avisoChave = true;
        alert('Chave ou URL do Supabase incorreta no sync.js. Confira as duas primeiras linhas do arquivo.');
      }
      return false;
    }
    if (!r.ok) return false;
    const rows = await r.json(), b = {};
    rows.forEach(x => { (b[x.day] = b[x.day] || []).push(x.slot); });
    const mudou = JSON.stringify(b) !== JSON.stringify(blocked);
    blocked = b;
    return mudou;
  } catch (e) { return false; }
}

// ---------- carregar agendamentos ----------
async function loadAppts() {
  try {
    let novos;
    if (S.adm) {
      // administrador: vê todos os agendamentos (último ano, para calcular 15/30 dias)
      const pin = getPin(false);
      if (!pin) return false;
      const d = new Date(); d.setDate(d.getDate() - 400);
      const r = await call('admin_get_appts', { p_pin: pin, p_from: iso(d) });
      if (!r.ok) {
        const t = await r.text();
        if (t.includes('PIN incorreto')) pinErrado();
        return false;
      }
      novos = (await r.json()).map(toApp);
    } else {
      // cliente: vê os próprios + horários ocupados (sem dados de outros)
      const rb = await call('get_busy', { p_from: iso(new Date()) });
      if (!rb.ok) return false;
      const ocupados = await rb.json();
      let proprios = [];
      if (client) {
        const rm = await call('get_my_appts', { p_wa: client.wa });
        if (!rm.ok) return false;
        proprios = (await rm.json()).map(toApp);
      }
      const meus = new Set(
        proprios.filter(a => a.status !== 'cancelado').map(a => a.date + '|' + a.time)
      );
      const outros = ocupados
        .filter(x => !meus.has(x.day + '|' + x.slot))
        .map(x => ({ id: 0, date: x.day, time: x.slot, status: 'agendado', wa: '', ghost: true }));
      novos = [...proprios, ...outros];
    }
    const mudou = JSON.stringify(novos) !== JSON.stringify(appts);
    appts = novos;
    return mudou;
  } catch (e) { return false; }
}

// ---------- ADMIN: lista de clientes (nome, WhatsApp, nascimento) ----------
// Precisa da função admin_get_clients no Supabase. Se ainda não existir,
// o app segue normal e só não mostra os aniversários.
let clientesSrv = [];
async function loadClientes() {
  if (!S.adm) return false;
  const pin = getPin(false);
  if (!pin) return false;
  try {
    const r = await call('admin_get_clients', { p_pin: pin });
    if (!r.ok) return false;
    const rows = await r.json();
    const novos = Array.isArray(rows) ? rows : [];
    const mudou = JSON.stringify(novos) !== JSON.stringify(clientesSrv);
    clientesSrv = novos;
    return mudou;
  } catch (e) { return false; }
}

// ---------- serviços e preços (vêm do Supabase; se falhar, usa o que está no aparelho) ----------
async function loadServices() {
  try {
    const r = await call('get_services', {});
    if (!r.ok) return false;
    const rows = await r.json();
    if (!Array.isArray(rows) || !rows.length) return false;
    const novos = rows.map(x => ({ id: x.id, name: x.name, price: Number(x.price), dur: Number(x.dur), cut: !!x.cut }));
    const mudou = JSON.stringify(novos) !== JSON.stringify(services);
    services = novos;
    sv('cs_services', services);
    return mudou;
  } catch (e) { return false; }
}

async function loadAll() {
  const [a, b, c, d] = await Promise.all([loadBlocked(), loadAppts(), loadClientes(), loadServices()]);
  if ((a || b || c || d) && telaComDados()) render();
}

// ---------- ADMIN: salvar serviços/preços no Supabase ----------
async function salvarServicos(antes) {
  const pin = getPin(true);
  const volta = msg => { services = antes; sv('cs_services', services); render(); if (msg) alert(msg); };
  if (!pin) return volta();
  try {
    const r = await call('admin_set_services', { p_pin: pin, p_services: services });
    if (!r.ok) {
      const txt = await r.text();
      if (txt.includes('PIN incorreto')) { pinErrado(); return volta(); }
      throw new Error('falhou');
    }
    localStorage.setItem('cs_srvpin', pin);
    sv('cs_services', services);
    render();
  } catch (e) {
    volta('Não consegui salvar o serviço. Confira a internet e o PIN.');
  }
}
const copiaServ = () => JSON.parse(JSON.stringify(services));

window.editSvc = async function (id) {
  const s = services.find(x => x.id === id);
  if (!s) return;
  const p = parseFloat($('#ep_' + id).value.replace(',', '.')), d = parseInt($('#ed_' + id).value);
  if (isNaN(p) || isNaN(d) || p < 0 || d <= 0) return;
  const antes = copiaServ();
  s.price = p; s.dur = d;
  await salvarServicos(antes);
};
window.delSvc = async function (id) {
  if (services.length <= 1 || !confirm('Excluir este serviço?')) return;
  const antes = copiaServ();
  services = services.filter(x => x.id !== id);
  await salvarServicos(antes);
};
window.addSvc = async function () {
  const n = $('#sn').value.trim(), p = parseFloat($('#sp').value.replace(',', '.')), d = parseInt($('#sd').value);
  if (!n || isNaN(p) || isNaN(d)) return;
  const antes = copiaServ();
  services.push({ id: 's' + Date.now(), name: n, price: p, dur: d, cut: $('#sc').checked });
  await salvarServicos(antes);
};

// ---------- ADMIN: bloquear / liberar horário ----------
window.togB = async function (t) {
  const day = S.bd;
  const pin = getPin(true);
  if (!pin) return;

  const antes = blocked[day] || [];
  const vaiBloquear = !antes.includes(t);
  blocked[day] = vaiBloquear ? [...antes, t] : antes.filter(x => x !== t);
  render();

  try {
    const r = await call('set_block', { p_pin: pin, p_day: day, p_slot: t, p_blocked: vaiBloquear });
    if (!r.ok) {
      const txt = await r.text();
      if (txt.includes('PIN incorreto')) pinErrado();
      throw new Error('falhou');
    }
    localStorage.setItem('cs_srvpin', pin);
  } catch (e) {
    blocked[day] = antes;
    render();
    alert('Não consegui salvar o bloqueio. Confira a internet e o PIN.');
  }
};

// ---------- ADMIN: concluir / cancelar agendamento ----------
window.setSt = async function (id, st) {
  const pin = getPin(true);
  if (!pin) return;
  try {
    const r = await call('admin_set_status', { p_pin: pin, p_id: id, p_status: st });
    if (!r.ok) {
      const txt = await r.text();
      if (txt.includes('PIN incorreto')) pinErrado();
      throw new Error('falhou');
    }
    localStorage.setItem('cs_srvpin', pin);
  } catch (e) {
    alert('Não consegui salvar. Confira a internet e o PIN.');
    return;
  }
  const a = appts.find(x => x.id === id);
  if (a) a.status = st;
  render();
};

// ---------- CLIENTE: confirmar agendamento ----------
window.confirmB = async function (free) {
  const a = {
    id: Date.now(), date: S.date, time: S.time, svc: S.svc.name, svcId: S.svc.id,
    cut: S.svc.cut, price: free ? 0 : S.svc.price, dur: S.svc.dur,
    name: client.name, wa: client.wa, free: !!free, status: 'agendado'
  };
  if (busy(a.date, a.time) || isBlk(a.date, a.time)) { S.step = 'time'; return render(); }

  try {
    const r = await call('book_appt', {
      p_id: a.id, p_day: a.date, p_slot: a.time, p_svc: a.svc, p_svc_id: a.svcId,
      p_cut: a.cut, p_price: a.price, p_dur: a.dur, p_name: a.name, p_wa: a.wa, p_free: a.free
    });
    if (!r.ok) {
      const txt = await r.text();
      if (txt.includes('HORARIO_INDISPONIVEL')) {
        alert('Esse horário acabou de ser ocupado. Escolha outro.');
        await loadAll();
        S.step = 'time';
        return render();
      }
      throw new Error('falhou');
    }
  } catch (e) {
    alert('Não consegui agendar. Confira sua internet e tente de novo.');
    return;
  }
  appts.push(a);
  S.last = a;
  S.step = 'ok';
  render();
};

// ---------- CLIENTE: cadastro / entrada (reconhece pelo WhatsApp + nascimento) ----------
window.doReg = async function () {
  const n = $('#rn').value.trim(), b = $('#rb').value, w = $('#rw').value.replace(/\D/g, '');
  if (n.length < 2) return $('#re').textContent = 'Informe seu nome.';
  if (!b) return $('#re').textContent = 'Informe a data de nascimento.';
  if (w.length !== 11 || w[2] !== '9') return $('#re').textContent = 'WhatsApp inválido. Use DDD + 9 dígitos.';
  $('#re').textContent = 'Entrando...';
  try {
    const r = await call('register_client', { p_wa: w, p_name: n, p_birth: b });
    if (!r.ok) {
      const t = await r.text();
      if (t.includes('DADOS_NAO_CONFEREM')) {
        return $('#re').textContent = 'Esse WhatsApp já tem cadastro com outra data de nascimento. Confira os dados.';
      }
      throw new Error('falhou');
    }
    const c = await r.json();
    client = { name: c.name, birth: c.birth, wa: w, stamps: Number(c.stamps) || 0, legacy: 0 };
  } catch (e) {
    // sem internet: segue só neste aparelho e sincroniza depois
    client = { name: n, birth: b, wa: w, stamps: 0, legacy: 0 };
  }
  sv('cs_client', client);
  loadAll();
  render();
};

// ---------- BARBEIRO: carimbar corte (PIN conferido no servidor) ----------
window.stamp = async function () {
  const el = $('#sp2');
  const pin = el.value;
  if (!pin) return;
  try {
    const r = await call('admin_add_stamp', { p_pin: pin, p_wa: client.wa });
    if (!r.ok) {
      const t = await r.text();
      el.value = '';
      if (t.includes('PIN incorreto')) { el.placeholder = 'PIN incorreto'; return; }
      if (t.includes('CLIENTE_NAO_ENCONTRADO')) { el.placeholder = 'Cliente ainda não sincronizou'; return; }
      throw new Error('falhou');
    }
    const n = await r.json();
    client.stamps = Number(n) + (client.legacy || 0);
    sv('cs_client', client);
    render();
  } catch (e) {
    el.value = '';
    el.placeholder = 'Sem internet. Tente de novo.';
  }
};

// ---------- clientes antigos: sobe o cadastro para o servidor (uma vez) ----------
async function syncClient() {
  if (!client) return;
  try {
    if (client.legacy === undefined) { client.legacy = client.stamps || 0; sv('cs_client', client); }
    const r = await call('register_client', { p_wa: client.wa, p_name: client.name, p_birth: client.birth });
    if (!r.ok) return;
    const c = await r.json();
    const novo = (Number(c.stamps) || 0) + (client.legacy || 0);
    if (novo !== client.stamps) {
      client.stamps = novo;
      sv('cs_client', client);
      if (S.tab === 'pts' || (S.tab === 'book' && S.step === 'svc')) render();
    }
  } catch (e) {}
}

// ---------- atualiza os carimbos vindos do servidor ----------
async function refreshStamps() {
  if (!client || S.tab === 'adm') return;
  try {
    const r = await call('get_client', { p_wa: client.wa });
    if (!r.ok) return;
    const c = await r.json();
    if (!c) return;
    const novo = (Number(c.stamps) || 0) + (client.legacy || 0);
    if (novo !== client.stamps) {
      client.stamps = novo;
      sv('cs_client', client);
      if (S.tab === 'pts' || (S.tab === 'book' && S.step === 'svc')) render();
    }
  } catch (e) {}
}

// =====================================================================
// PAINEL ADMIN: alertas de 15/30 dias e aniversários (aba "Clientes")
// =====================================================================
const APP_LINK = 'https://csbarbervip.github.io/Agende/';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
  m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const dmy = k => { const p = String(k).slice(0, 10).split('-'); return p[2] + '/' + p[1]; };
const dia0 = k => { const p = String(k).slice(0, 10).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
function diasDesde(k) {
  const h = new Date(); h.setHours(0, 0, 0, 0);
  return Math.round((h - dia0(k)) / 864e5);
}
function diasParaAniv(birth) {
  if (!birth) return null;
  const p = String(birth).slice(0, 10).split('-').map(Number);
  if (!p[1] || !p[2]) return null;
  const h = new Date(); h.setHours(0, 0, 0, 0);
  let n = new Date(h.getFullYear(), p[1] - 1, p[2]);
  if (n < h) n = new Date(h.getFullYear() + 1, p[1] - 1, p[2]);
  return Math.round((n - h) / 864e5);
}

// junta agendamentos + cadastro (servidor) em uma lista de clientes
function resumoClientes() {
  const hoje = iso(new Date());
  const mapa = {};
  const pega = (wa, nome) => mapa[wa] || (mapa[wa] = { wa: wa, name: nome || '', last: null, next: null, birth: null });
  appts.forEach(a => {
    if (a.ghost || !a.wa) return;
    const c = pega(a.wa, a.name);
    if (a.name) c.name = a.name;
    // "último corte" = último agendamento de corte marcado como Concluído
    if (a.status === 'concluido' && a.cut && (!c.last || a.date > c.last)) c.last = a.date;
    if (a.status === 'agendado' && a.date >= hoje && (!c.next || a.date < c.next)) c.next = a.date;
  });
  clientesSrv.forEach(s => {
    if (!s.wa) return;
    const c = pega(s.wa, s.name);
    if (s.name) c.name = s.name;
    c.birth = s.birth || null;
  });
  return Object.values(mapa).map(c => { c.dias = c.last ? diasDesde(c.last) : null; return c; });
}

const g15 = l => l.filter(c => c.last && c.dias >= 15 && c.dias < 30 && !c.next).sort((a, b) => b.dias - a.dias);
const g30 = l => l.filter(c => c.last && c.dias >= 30 && !c.next).sort((a, b) => b.dias - a.dias);

function bannerAlertas() {
  const l = resumoClientes();
  const n15 = g15(l).length, n30 = g30(l).length;
  const an = l.filter(c => diasParaAniv(c.birth) === 0).length;
  if (!n15 && !n30 && !an) return '';
  const linhas = [];
  if (an) linhas.push('🎂 ' + an + (an > 1 ? ' aniversariantes hoje' : ' aniversariante hoje'));
  if (n30) linhas.push('⚠️ ' + n30 + (n30 > 1 ? ' clientes sem cortar há 30+ dias' : ' cliente sem cortar há 30+ dias'));
  if (n15) linhas.push('🔔 ' + n15 + (n15 > 1 ? ' clientes passaram de 15 dias' : ' cliente passou de 15 dias'));
  return '<div class="gift" style="border-color:var(--red);color:var(--red);background:#2a1512;cursor:pointer;text-align:left;line-height:1.7" onclick="S.at=\'cli\';render()">' +
    linhas.join('<br>') + '<div class="mut" style="margin-top:4px">Toque para ver</div></div>';
}

function cardCli(c, tag, info, msg) {
  const link = 'https://wa.me/55' + c.wa + '?text=' + encodeURIComponent(msg);
  return '<div class="card"><div class="row"><b>' + esc(c.name || 'Cliente') + '</b>' + tag + '</div>' +
    '<div class="mut">' + info + '</div>' +
    '<div style="margin-top:10px"><a class="btn sm ghost" target="_blank" rel="noopener" href="' + link + '">WhatsApp</a></div></div>';
}

function viewClientes() {
  const l = resumoClientes();
  const prim = c => esc((c.name || '').split(' ')[0]);
  const rotulo = (t, n) => '<h3 style="margin:16px 0 8px;font-size:15px">' + t + ' (' + n + ')</h3>';
  const tagRed = t => '<span class="tag" style="border-color:var(--red);color:var(--red)">' + t + '</span>';
  const infoCorte = c => 'Último corte: ' + dmy(c.last) + ' · há ' + c.dias + (c.dias === 1 ? ' dia' : ' dias');
  let h = '';

  const aniv = l.filter(c => { const n = diasParaAniv(c.birth); return n !== null && n <= 7; })
    .sort((a, b) => diasParaAniv(a.birth) - diasParaAniv(b.birth));
  if (aniv.length) {
    h += rotulo('🎂 Aniversários (próximos 7 dias)', aniv.length) + aniv.map(c => {
      const n = diasParaAniv(c.birth);
      const quando = n === 0 ? 'Hoje!' : n === 1 ? 'Amanhã' : 'Em ' + n + ' dias';
      const msg = 'Parabéns, ' + (c.name || '').split(' ')[0] + '! 🎂 Que seu dia seja incrível. Um abraço do Cláudio, da Barbearia VIP!';
      return cardCli(c, '<span class="tag">' + quando + '</span>', 'Aniversário em ' + dmy(c.birth), msg);
    }).join('');
  } else if (!clientesSrv.length) {
    h += '<div class="mut" style="margin:8px 0">Os aniversários aparecem aqui assim que a lista de clientes for liberada no Supabase.</div>';
  }

  const a30 = g30(l);
  if (a30.length) {
    h += rotulo('⚠️ Sem cortar há 30+ dias', a30.length) + a30.map(c => cardCli(c, tagRed('30+ dias'), infoCorte(c),
      'Fala, ' + (c.name || '').split(' ')[0] + '! Faz um tempinho que não te vejo por aqui. Bora marcar seu corte? Agende pelo link: ' + APP_LINK)).join('');
  }

  const a15 = g15(l);
  if (a15.length) {
    h += rotulo('🔔 Passaram de 15 dias', a15.length) + a15.map(c => cardCli(c, tagRed('15+ dias'), infoCorte(c),
      'Fala, ' + (c.name || '').split(' ')[0] + '! Já faz ' + c.dias + ' dias do seu último corte. Bora deixar o visual em dia? Agende pelo link: ' + APP_LINK)).join('');
  }

  const ok = l.filter(c => c.last && (c.dias < 15 || c.next)).sort((a, b) => a.dias - b.dias);
  if (ok.length) {
    h += rotulo('✅ Em dia', ok.length) + ok.map(c =>
      '<div class="card"><div class="row"><b>' + esc(c.name || 'Cliente') + '</b><span class="mut">há ' + c.dias + (c.dias === 1 ? ' dia' : ' dias') + '</span></div>' +
      (c.next ? '<div class="mut">Próximo agendamento: ' + dmy(c.next) + '</div>' : '') + '</div>').join('');
  }

  const sem = l.filter(c => !c.last);
  if (sem.length) {
    h += rotulo('Sem corte concluído ainda', sem.length) + sem.map(c =>
      '<div class="card"><div class="row"><b>' + esc(c.name || 'Cliente') + '</b></div><div class="mut">Nenhum corte marcado como Concluído</div></div>').join('');
  }

  if (!h) h = '<div class="mut">Ainda não há clientes para mostrar.</div>';
  return '<p class="mut">O prazo conta a partir do último corte marcado como <b>Concluir</b> na aba Agenda.</p>' + h;
}

// envolve o painel original: banner de alertas + aba Clientes
const _admin = admin;
window.admin = function () {
  let h = _admin();
  if (!S.adm) return h;
  h = h.replace('<div class="tabs">', () => bannerAlertas() + '<div class="tabs">');
  h = h.replace(/<button class="[^"]*" onclick="S\.at='serv'/, m =>
    '<button class="' + (S.at === 'cli' ? 'on' : '') + '" onclick="S.at=\'cli\';render()">Clientes</button>' + m);
  if (S.at === 'cli') {
    const sair = '<button class="btn ghost" onclick="S.adm=false;render()">Sair do painel</button>';
    h = h.replace(sair, () => viewClientes() + sair);
  }
  return h;
};

// ---------- carrega assim que o admin entra no painel ----------
let admCarregado = false;
const _render = render;
window.render = function () {
  _render();
  if (S.adm && !admCarregado) { admCarregado = true; loadAll(); }
  if (!S.adm) admCarregado = false;
};

loadAll();
syncClient();
setInterval(loadAll, 20000);
setInterval(refreshStamps, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadAll(); refreshStamps(); } });
