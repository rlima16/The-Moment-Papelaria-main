// admin-lote.js — envio de vários arquivos .studio3 de uma vez (painel admin)
import { auth, db } from './firebase-auth.js?v=20261015';
import { collection, getDocs, doc, updateDoc } from "https://www.gstatic.com/firebasejs/10.4.0/firebase-firestore.js";

const PAYMENT_API_URL = 'https://the-moment-papelaria-main.rodrigoalveslima5533.workers.dev';
const MAX = 95 * 1024 * 1024;

const view = document.getElementById('lote-view');
const btnAba = document.getElementById('show-lote-view-btn');
const inPasta = document.getElementById('lote-pasta');
const inArquivos = document.getElementById('lote-arquivos');
const chkReenviar = document.getElementById('lote-reenviar');
const btnIniciar = document.getElementById('lote-iniciar');
const resumo = document.getElementById('lote-resumo');
const lista = document.getElementById('lote-lista');

const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mb = (n) => `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, ' ').trim();

let produtos = {};   // id -> dados
let itens = [];      // { file, produtoId, nome, status, msg }
let enviando = false;

// Troca de abas: as outras abas escondem esta
['show-orders-view-btn', 'show-add-view-btn', 'show-manage-view-btn'].forEach(id => {
    const b = document.getElementById(id);
    if (b) b.addEventListener('click', () => { view.classList.add('hidden'); btnAba.classList.remove('active'); });
});
btnAba.addEventListener('click', async () => {
    ['orders-view', 'add-product-view', 'manage-products-view'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
    document.querySelectorAll('.admin-sidebar button, nav button').forEach(b => b.classList.remove('active'));
    btnAba.classList.add('active');
    view.classList.remove('hidden');
    await carregarProdutos();
    render();
});

async function carregarProdutos() {
    const snap = await getDocs(collection(db, 'products'));
    produtos = {};
    snap.forEach(d => { produtos[d.id] = d.data(); });
    itens.forEach(identificar);
}

function identificar(item) {
    const nomeArq = item.file.name;
    const m = nomeArq.match(/^([A-Za-z0-9]{15,40})__(.+)$/);
    if (m && produtos[m[1]]) {
        item.produtoId = m[1];
        item.nome = m[2];
    } else {
        // sem o código no nome: tenta achar um produto com exatamente o mesmo nome
        const alvo = norm(nomeArq);
        const achado = Object.entries(produtos).filter(([, p]) => norm(p.title) === alvo);
        item.produtoId = achado.length === 1 ? achado[0][0] : null;
        item.nome = nomeArq;
    }
    if (!item.status || item.status === 'sem-produto' || item.status === 'pronto' || item.status === 'ja-tem') {
        if (!item.produtoId) item.status = 'sem-produto';
        else if (produtos[item.produtoId].hasFile && !chkReenviar.checked) item.status = 'ja-tem';
        else item.status = 'pronto';
    }
}

function escolher(files) {
    if (enviando) return;
    itens = Array.from(files)
        .filter(f => !f.name.startsWith('.') && f.size > 0 && !/desktop\.ini$/i.test(f.name))
        .map(file => ({ file, status: '' }));
    itens.forEach(identificar);
    render();
}
inPasta.addEventListener('change', () => escolher(inPasta.files));
inArquivos.addEventListener('change', () => escolher(inArquivos.files));
chkReenviar.addEventListener('change', () => { itens.forEach(i => { if (['pronto', 'ja-tem'].includes(i.status)) i.status = ''; identificar(i); }); render(); });

const ROTULO = {
    'pronto': ['wait', 'Pronto para enviar'],
    'ja-tem': ['ok', 'Já tem arquivo (pula)'],
    'sem-produto': ['bad', 'Produto não encontrado'],
    'enviando': ['wait', 'Enviando…'],
    'ok': ['ok', 'Enviado ✔'],
    'erro': ['bad', 'Erro'],
};

function render() {
    const prontos = itens.filter(i => i.status === 'pronto').length;
    const ok = itens.filter(i => i.status === 'ok').length;
    const erros = itens.filter(i => i.status === 'erro').length;
    const semProd = itens.filter(i => i.status === 'sem-produto').length;
    const totalProd = Object.keys(produtos).length;
    const comArquivo = Object.values(produtos).filter(p => p.hasFile).length;
    resumo.innerHTML = itens.length
        ? `${itens.length} arquivo(s): <strong>${prontos}</strong> para enviar, ${ok} enviado(s), ${erros} com erro, ${semProd} sem produto. · Produtos com arquivo no site: <strong>${comArquivo} de ${totalProd}</strong>`
        : (totalProd ? `Produtos com arquivo no site: <strong>${comArquivo} de ${totalProd}</strong>` : '');
    btnIniciar.disabled = enviando || !prontos;
    if (!itens.length) { lista.innerHTML = ''; return; }
    lista.innerHTML = `<table class="product-manage-list"><tr><th>Arquivo</th><th>Produto</th><th>Tamanho</th><th>Situação</th></tr>${
        itens.map(i => {
            const p = i.produtoId ? produtos[i.produtoId] : null;
            const [cls, txt] = ROTULO[i.status] || ['wait', i.status];
            return `<tr><td>${esc(i.nome)}</td><td>${p ? esc(p.title) : '—'}</td><td>${mb(i.file.size)}</td>
                <td><span class="status-badge ${cls}">${txt}</span>${i.msg ? `<br><small>${esc(i.msg)}</small>` : ''}</td></tr>`;
        }).join('')}</table>`;
}

async function enviarUm(item) {
    if (item.file.size > MAX) throw new Error('Arquivo maior que 95 MB.');
    const token = await auth.currentUser.getIdToken();
    const resp = await fetch(`${PAYMENT_API_URL}/admin/arquivo?produto=${encodeURIComponent(item.produtoId)}&tipo=arquivo`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/octet-stream',
            'X-Nome-Arquivo': encodeURIComponent(item.nome),
        },
        body: item.file,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `Falha (${resp.status})`);
    await updateDoc(doc(db, 'products', item.produtoId), { hasFile: true, fileName: item.nome });
    produtos[item.produtoId].hasFile = true;
    produtos[item.produtoId].fileName = item.nome;
}

btnIniciar.addEventListener('click', async () => {
    if (enviando) return;
    if (!auth.currentUser) { alert('Entre com a conta de administrador primeiro.'); return; }
    enviando = true;
    for (const item of itens) {
        if (item.status !== 'pronto') continue;
        item.status = 'enviando'; item.msg = ''; render();
        try {
            await enviarUm(item);
            item.status = 'ok';
        } catch (e) {
            item.status = 'erro'; item.msg = e.message;
        }
        render();
    }
    enviando = false;
    render();
    window.__loteResultado = itens.map(i => ({ nome: i.nome, produto: i.produtoId, status: i.status, msg: i.msg || '' }));
});
