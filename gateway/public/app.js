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

  async api(metodo, caminho) {
    const r = await fetch(caminho, { method: metodo, headers: { Authorization: `Bearer ${this.token}` } });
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
      this.token = corpo.token;
      this.mostrarLogado();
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
      return el('div', { class: `cota${outro}` }, el('strong', {}, q.associado),
        el('span', {}, `${kg(q.entregue_kg)} de ${kg(q.limite_kg)}`), barra);
    }));
    const atual = sel.value;
    sel.replaceChildren(...cotas.filter(q => q.tenant_id === this.tenant)
      .map(q => el('option', { value: q.associado }, q.associado)));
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
