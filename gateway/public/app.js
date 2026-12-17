// Tela do CampoConta: duas colunas (uma por cooperativa), cada uma com o proprio login.
// Tudo passa pelo gateway, na mesma origem. O painel do laboratorio (8081) fica fora da tela.
// O token vive so na memoria da pagina: recarregar pede login de novo.
const brl = v => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const kg = v => `${Number(v).toLocaleString('pt-BR')} kg`;

function el(tag, attrs = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const f of filhos) e.append(f);
  return e;
}

// Le os claims do JWT sem conferir a assinatura: quem confere e o gateway.
function lerClaims(token) {
  const corpo = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(atob(corpo));
}

class Coluna {
  constructor(secao) {
    this.secao = secao;
    this.conteudo = secao.querySelector('.conteudo');
    this.token = null;
    this.ocupado = false;
    this.mostrarLogin();
  }

  // "dados" vai como JSON (cadastro); sem ele, so o cabecalho (as rotas antigas usam o endereco).
  async api(metodo, caminho, dados) {
    const r = await fetch(caminho, {
      method: metodo,
      headers: { Authorization: `Bearer ${this.token}`, ...(dados === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: dados === undefined ? undefined : JSON.stringify(dados),
    });
    const corpo = await r.json().catch(() => ({}));
    return { status: r.status, corpo, rid: r.headers.get('x-request-id') };
  }

  mostrarLogin() {
    this.token = null;
    this.conteudo.replaceChildren(document.getElementById('tpl-login').content.cloneNode(true));
    const form = this.conteudo.querySelector('.login');
    form.usuario.value = this.secao.dataset.usuario;
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const r = await fetch('/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: form.usuario.value, senha: form.senha.value }),
      });
      const corpo = await r.json().catch(() => ({}));
      if (r.status !== 200) { form.querySelector('.msg').textContent = `${r.status}: ${corpo.erro || 'falhou'}`; return; }
      this.papel = corpo.papel;
      if (corpo.provisoria) return this.mostrarTroca(corpo.token, form.usuario.value);
      this.token = corpo.token;
      this.mostrarLogado();
    });
  }

  // Quem entrou com a senha provisoria so consegue trocar a senha (o gateway responde 403 ao resto).
  mostrarTroca(token, usuario) {
    this.conteudo.replaceChildren(document.getElementById('tpl-troca').content.cloneNode(true));
    const form = this.conteudo.querySelector('.troca');
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const r = await fetch('/senha', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ atual: form.atual.value, nova: form.nova.value }),
      });
      const corpo = await r.json().catch(() => ({}));
      if (r.status !== 200) { form.querySelector('.msg').textContent = `${r.status}: ${corpo.erro || 'falhou'}`; return; }
      this.mostrarLogin();
      this.conteudo.querySelector('.login').usuario.value = usuario;
      const msg = this.conteudo.querySelector('.msg');
      msg.textContent = `Senha de ${usuario} trocada. Entre com a nova.`;
      msg.className = 'msg ok';
    });
  }

  mostrarLogado() {
    this.conteudo.replaceChildren(document.getElementById('tpl-logado').content.cloneNode(true));
    const c = lerClaims(this.token);
    this.tenant = c.tenant;  // vazamento se mede pelo token, nao pela coluna: ana pode entrar na coluna da Burica
    const dl = this.conteudo.querySelector('.claims');
    const linhas = [['sub', c.sub], ['tenant', c.tenant], ['iss', c.iss],
      ['exp', new Date(c.exp * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })]];
    for (const [k, v] of linhas) dl.append(el('dt', {}, k), el('dd', k === 'tenant' ? { class: 'destaque' } : {}, String(v)));

    this.conteudo.querySelector('.sair').addEventListener('click', () => this.mostrarLogin());
    this.conteudo.querySelector('.entrega').addEventListener('submit', ev => this.registrar(ev));
    this.conteudo.querySelector('.buscar').addEventListener('submit', ev => this.buscar(ev));
    this.conteudo.querySelector('.relatorio').addEventListener('click', () => this.relatorio());
    const gestor = this.papel === 'gestor';
    this.conteudo.querySelector('.cadastro').hidden = !gestor;
    this.conteudo.querySelector('.so-gestor').hidden = gestor;
    dl.append(el('dt', {}, 'papel'), el('dd', {}, String(this.papel || '-')));
    if (gestor) {
      this.conteudo.querySelector('.novo-associado').addEventListener('submit', ev => this.novoAssociado(ev));
      this.conteudo.querySelector('.nova-pessoa').addEventListener('submit', ev => this.novaPessoa(ev));
    }
    this.nomes = {};
    this.atualizarCadastro();
    this.atualizar();
  }

  ultima(texto, classe = '') {
    const p = this.conteudo.querySelector('.ultima');
    if (p) { p.textContent = texto; p.className = `ultima ${classe}`; }
  }

  // Atualiza em sequencia, para ocupar uma vaga so do limite da cooperativa (ADR 012).
  async atualizar() {
    if (!this.token || this.ocupado) return;
    this.ocupado = true;
    try {
      const cotas = await this.api('GET', '/cotas');
      if (cotas.status === 401) return this.mostrarLogin();
      if (cotas.status === 200) this.desenharCotas(cotas.corpo.cotas);
      const ent = await this.api('GET', '/entregas');
      if (ent.status === 200) this.desenharEntregas(ent.corpo.entregas);
      const tx = await this.api('GET', '/taxas');
      this.desenharTaxas(tx);
    } catch { /* gateway fora do ar: tenta de novo no proximo ciclo */ }
    finally { this.ocupado = false; }
  }

  desenharCotas(cotas) {
    const caixa = this.conteudo.querySelector('.cotas');
    const sel = this.conteudo.querySelector('.entrega select');
    if (!caixa) return;
    caixa.replaceChildren(...cotas.map(q => {
      const pct = Math.min(100, Math.round(q.entregue_kg / q.limite_kg * 100));
      const cheio = el('span');
      cheio.style.width = `${pct}%`;  // pela propriedade: a politica de conteudo bloqueia o atributo style
      const barra = el('div', { class: 'barra' }, cheio);
      const outro = q.tenant_id !== this.tenant ? ' vazou' : '';
      return el('div', { class: `cota${outro}` }, el('strong', {}, q.associado), el('span', { class: 'nome' }, this.nomes?.[q.associado] || ''),
        el('span', {}, `${kg(q.entregue_kg)} de ${kg(q.limite_kg)}`), barra);
    }));
    const atual = sel.value;
    sel.replaceChildren(...cotas.filter(q => q.tenant_id === this.tenant)
      .map(q => el('option', { value: q.associado }, this.nomes?.[q.associado] ? `${q.associado} · ${this.nomes[q.associado]}` : q.associado)));
    if (atual) sel.value = atual;
  }

  desenharEntregas(lista) {
    const t = this.conteudo.querySelector('.entregas');
    if (!t) return;
    t.replaceChildren(el('tr', {}, el('th', {}, 'nº'), el('th', {}, 'associado'), el('th', {}, 'kg'), el('th', {}, 'tenant')),
      ...lista.slice(-8).reverse().map(e => {
        const outro = e.tenant_id !== this.tenant;
        return el('tr', outro ? { class: 'vazou' } : {}, el('td', {}, String(e.id)), el('td', {}, e.associado),
          el('td', {}, kg(e.kg)), el('td', {}, e.tenant_id));
      }));
  }

  desenharTaxas({ status, corpo }) {
    const t = this.conteudo.querySelector('.taxas');
    const total = this.conteudo.querySelector('.total');
    if (!t) return;
    if (status !== 200) {
      total.textContent = '';
      t.replaceChildren(el('tr', {}, el('td', { class: 'fora' }, `cobrança indisponível (${status})`)));
      return;
    }
    total.textContent = `· total ${brl(corpo.total)}`;
    t.replaceChildren(el('tr', {}, el('th', {}, 'entrega'), el('th', {}, 'kg'), el('th', {}, 'taxa')),
      ...corpo.taxas.slice(-8).reverse().map(x => el('tr', {}, el('td', {}, String(x.entrega_id)), el('td', {}, kg(x.kg)), el('td', {}, brl(x.valor)))));
  }

  // ---- Cadastro (so o gestor; o gateway confere o papel a cada pedido) ----
  // Nao entra no ciclo de 2 s: redesenhar tiraria o que a pessoa esta digitando.
  async atualizarCadastro() {
    if (!this.token) return;
    const assoc = await this.api('GET', '/associados');
    if (assoc.status === 200) this.nomes = Object.fromEntries(assoc.corpo.associados.map(a => [a.codigo, a.nome]));
    if (this.papel !== 'gestor') return this.atualizar();
    const [cotas, pessoas] = await Promise.all([this.api('GET', '/cotas'), this.api('GET', '/usuarios')]);
    if (assoc.status === 200 && cotas.status === 200) this.desenharAssociados(assoc.corpo.associados, cotas.corpo.cotas);
    if (pessoas.status === 200) this.desenharPessoas(pessoas.corpo.usuarios);
    this.atualizar();
  }

  // Resultado de uma acao de cadastro, na linha de aviso do topo.
  resultado(r, texto) {
    if (r.status >= 200 && r.status < 300) this.ultima(texto, 'ok');
    else this.ultima(`${r.status}: ${r.corpo.erro || 'falhou'}`, 'erro');
  }

  desenharAssociados(associados, cotas) {
    const t = this.conteudo.querySelector('.associados');
    if (!t) return;
    const porCodigo = Object.fromEntries(cotas.filter(c => c.tenant_id === this.tenant && c.safra === '2026').map(c => [c.associado, c]));
    if (!associados.length) return t.replaceChildren(el('tr', {}, el('td', { class: 'vazio' }, 'Nenhum associado ainda. Cadastre o primeiro abaixo.')));
    t.replaceChildren(el('tr', {}, el('th', {}, 'código'), el('th', {}, 'nome'), el('th', {}, 'cota 2026 (kg)'), el('th', {}, 'entregue'), el('th', {}, '')),
      ...associados.map(a => {
        const q = porCodigo[a.codigo];
        const nome = el('input', { value: a.nome, maxlength: '100', 'aria-label': `nome de ${a.codigo}` });
        const limite = el('input', { type: 'number', min: '1', max: '1000000000', step: '1', value: q ? String(q.limite_kg) : '', 'aria-label': `cota de ${a.codigo}`, placeholder: 'sem cota' });
        const salvar = el('button', { type: 'button', class: 'secundario' }, 'Salvar');
        salvar.addEventListener('click', () => this.salvarAssociado(a, q, nome.value, limite.value));
        return el('tr', {}, el('td', {}, el('strong', {}, a.codigo)), el('td', {}, nome), el('td', {}, limite),
          el('td', {}, q ? kg(q.entregue_kg) : '-'), el('td', {}, salvar));
      }));
  }

  async salvarAssociado(a, q, nome, limite) {
    let ultimo;
    if (nome !== a.nome) { ultimo = await this.api('PUT', `/associados/${encodeURIComponent(a.codigo)}`, { nome }); if (ultimo.status !== 200) return this.resultado(ultimo); }
    if (limite !== '' && String(q?.limite_kg) !== limite) { ultimo = await this.api('PUT', `/cotas/${encodeURIComponent(a.codigo)}/2026`, { limite_kg: Number(limite) }); if (![200, 201].includes(ultimo.status)) return this.resultado(ultimo); }
    if (ultimo) this.resultado(ultimo, `${a.codigo} salvo.`); else this.ultima('Nada mudou.');
    this.atualizarCadastro();
  }

  async novoAssociado(ev) {
    ev.preventDefault();
    const f = ev.target;
    const a = await this.api('POST', '/associados', { codigo: f.codigo.value, nome: f.nome.value });
    if (a.status !== 201) return this.resultado(a);
    const q = await this.api('PUT', `/cotas/${encodeURIComponent(f.codigo.value)}/2026`, { limite_kg: Number(f.limite.value) });
    this.resultado(q, `Associado ${f.codigo.value} cadastrado, com cota de ${kg(f.limite.value)}.`);
    f.reset();
    this.atualizarCadastro();
  }

  desenharPessoas(usuarios) {
    const t = this.conteudo.querySelector('.pessoas');
    if (!t) return;
    t.replaceChildren(el('tr', {}, el('th', {}, 'acesso'), el('th', {}, 'papel'), el('th', {}, 'situação'), el('th', {}, '')),
      ...usuarios.map(u => {
        const situacao = el('button', { type: 'button', class: 'secundario' }, u.ativo ? 'Desativar' : 'Reativar');
        situacao.addEventListener('click', async () => {
          const r = await this.api('POST', `/usuarios/${encodeURIComponent(u.login)}/situacao`, { ativo: !u.ativo });
          this.resultado(r, `${u.login} ${u.ativo ? 'desativado: perde o acesso no próximo pedido' : 'reativado'}.`);
          this.atualizarCadastro();
        });
        const senha = el('button', { type: 'button', class: 'secundario' }, 'Senha nova');
        senha.addEventListener('click', async () => {
          const r = await this.api('POST', `/usuarios/${encodeURIComponent(u.login)}/senha`);
          if (r.status === 200) this.mostrarProvisoria(r.corpo.login, r.corpo.senha_provisoria); else this.resultado(r);
        });
        return el('tr', {}, el('td', {}, el('strong', {}, u.login)), el('td', {}, el('span', { class: `selo ${u.papel}` }, u.papel)),
          el('td', {}, el('span', { class: u.ativo ? 'ativo' : 'inativo' }, u.ativo ? 'ativo' : 'desativado')), el('td', { class: 'acoes-linha' }, situacao, senha));
      }));
  }

  async novaPessoa(ev) {
    ev.preventDefault();
    const f = ev.target;
    const r = await this.api('POST', '/usuarios', { nome: f.nome.value, papel: f.papel.value });
    if (r.status !== 201) return this.resultado(r);
    f.reset();
    this.mostrarProvisoria(r.corpo.login, r.corpo.senha_provisoria);
    this.atualizarCadastro();
  }

  // A senha provisoria aparece so aqui, so agora: o servidor nao a guarda em texto.
  mostrarProvisoria(login, senha) {
    const caixa = this.conteudo.querySelector('.provisoria');
    const fechar = el('button', { type: 'button', class: 'secundario' }, 'Já anotei');
    fechar.addEventListener('click', () => { caixa.hidden = true; caixa.replaceChildren(); });
    caixa.replaceChildren(el('strong', {}, `Senha provisória de ${login}`), el('code', { class: 'senha-grande' }, senha),
      el('p', { class: 'nota' }, 'Ela aparece só agora. Entregue à pessoa: no primeiro acesso, ela escolhe a senha dela.'), fechar);
    caixa.hidden = false;
  }

  async registrar(ev) {
    ev.preventDefault();
    const f = ev.target;
    const q = new URLSearchParams({ associado: f.associado.value, kg: f.kg.value });
    const r = await this.api('POST', `/entregas?${q}`);
    if (r.status === 201) this.ultima(`Entrega ${r.corpo.entrega_id} registrada (evento ${r.corpo.evento_id} na fila) · req=${r.rid}. A taxa aparece em instantes.`, 'ok');
    else this.ultima(`${r.status}: ${r.corpo.erro} · req=${r.rid || '-'}`, 'erro');
    this.atualizar();
  }

  async buscar(ev) {
    ev.preventDefault();
    const r = await this.api('GET', `/entregas/${ev.target.id.value}`);
    if (r.status === 200) this.ultima(`Entrega ${r.corpo.id}: ${r.corpo.associado}, ${kg(r.corpo.kg)} (tenant ${r.corpo.tenant_id}) · req=${r.rid}`, 'ok');
    else this.ultima(`${r.status}: ${r.corpo.erro} · para esta cooperativa, a entrega não existe · req=${r.rid || '-'}`, 'erro');
  }

  async relatorio() {
    this.ultima('Pedindo o relatório…');
    const r = await this.api('GET', '/relatorio');
    if (r.status !== 200) return this.ultima(`${r.status}: ${r.corpo.erro}`, 'erro');
    const parcial = typeof r.corpo.cobranca === 'string';
    this.ultima(parcial
      ? `Relatório PARCIAL em ${r.corpo.total_ms} ms: ${r.corpo.cobranca}`
      : `Relatório completo em ${r.corpo.total_ms} ms: ${r.corpo.producao.length} cotas, taxas ${brl(r.corpo.cobranca.total)}`,
      parcial ? 'erro' : 'ok');
  }
}

const colunas = [...document.querySelectorAll('.tenant')].map(s => new Coluna(s));
setInterval(() => colunas.forEach(c => c.atualizar()), 2000);
