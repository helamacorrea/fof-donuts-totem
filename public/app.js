import { categories as defaultCategories, donutPrices, priceCart, isDonut, softDrinks,
  ingredients, abbreviations, customizationLabel, productChoiceGroups, resolveChoices, legacySelections, lineUnitCents } from './catalog.mjs';

const app = document.querySelector('#app');
const modeLabel = document.querySelector('#mode');
const notice = document.querySelector('#notice');
const manual = location.pathname === '/admin' && new URLSearchParams(location.search).has('novo');
const admin = location.pathname === '/admin' && !manual;
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = cents => currency.format(cents / 100);
function newRequestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
const methods = { pix: 'Pix', credit: 'Crédito', debit: 'Débito', cash: 'Dinheiro', pickup: 'Pagamento na retirada' };
const diningLabels = { here: 'Comer aqui', takeaway: 'Para levar' };
const labels = {
  pay_at_pickup: 'A receber',
  queued: 'Na fila da maquininha',
  pending: 'Aguardando pagamento', canceling: 'Aguardando cancelamento',
  paid: 'Pagamento confirmado', declined: 'Pagamento recusado', canceled: 'Pagamento cancelado',
  expired: 'Cobrança expirada', review: 'Pagamento em conferência', error: 'Falha ao enviar cobrança'
};
const descriptions = {
  pay_at_pickup: 'Seu pedido está em preparo. O pagamento será registrado na retirada.',
  queued: 'A maquininha está ocupada. Seu pagamento será enviado automaticamente quando chegar a vez.',
  canceling: 'Aguarde a confirmação do cancelamento antes de tentar de novo.',
  paid: 'Seu pedido já está na fila. Vamos chamar você pelo nome.',
  declined: 'Escolha uma forma de pagamento e tente novamente.',
  canceled: 'Você pode tentar novamente com este mesmo pedido.',
  expired: 'Escolha uma forma de pagamento para gerar outra cobrança.',
  review: 'Chame a equipe para conferir o pagamento na maquininha.',
  error: 'Peça à equipe para conferir a configuração da maquininha antes de tentar novamente.'
};
const active = status => ['queued', 'pending', 'canceling'].includes(status);
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const manualSession = new URLSearchParams(location.search).get('sessao') ?? '';
const draftKey = manual ? 'fof-manual-order' + manualSession : 'fof-order-draft';
const checkoutKey = manual ? 'fof-manual-checkout' + manualSession : 'fof-checkout-request';
const retryKey = manual ? 'fof-manual-retry' + manualSession : 'fof-retry-request';
let products = [];
let categories = defaultCategories;
let archivedCategories = new Set();
const orderable = product => !!product?.available && !archivedCategories.has(product.category);
const knownProducts = new Map();
let bestSellers = [];
let category = 'recommended';
const categoryPhotos = {
  recommended: 'fof-burger', xis: 'x-salada', burgers: 'bacon-burger',
  donuts: 'rosa', fries: 'fries', drinks: 'cola-can'
};
const suggestedProducts = ['x-bacon', 'x-salada', 'rosa', 'oreo', 'ouro-branco', 'refri-lata'];
let adminTab = 'preparing';
let adminPage = 0;
let adminOrders = [];
let paymentQueue = [];
let adminLanUrl = null;
let stockFilter = 'all';
let customer = '';
let customerContact = { cpf: '', phone: '' };
let dining;
let step = 'welcome';
let cart = new Map();
let upsellShown = false;
let order;
let timer;
let paymentResetTimer;
let inFlight = false;

async function api(path, body, method = 'POST') {
  const response = await fetch(path, body === undefined ? {} : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && (admin || manual)) window.top.location.href = '/admin';
    const error = new Error(data.error);
    error.status = response.status;
    throw error;
  }
  return data;
}
function message(text = '') {
  notice.textContent = text;
  notice.hidden = !text;
}
function setMode(mode) {
  modeLabel.textContent = { sandbox: 'Sandbox Mercado Pago', production: 'Mercado Pago · Produção', mock: 'Simulação local' }[mode];
}
function choices(disabled = false, cash = false) {
  return '<div class="payment-options">' +
    Object.entries(methods).filter(([id]) => (cash || id !== 'cash') && (manual || id !== 'pickup')).map(([id, label]) =>
      `<button class="payment-option" type="submit" name="method" value="${id}" ${disabled ? 'disabled' : ''}>
        <span class="payment-art payment-art--${id}" aria-hidden="true"><span></span></span>
        ${id === 'cash' ? 'Dinheiro' : label}</button>`
    ).join('') + '</div>';
}
function showStep(next) {
  step = next;
  window.scrollTo(0, 0);
  if (next === 'welcome') {
    app.innerHTML = `<section class="welcome">
      <h1>Faça seu pedido aqui<span>.</span></h1>
      <div class="welcome-photo" role="img" aria-label="Donuts e hambúrguer Fof">${foodImage('fof-burger')}</div>
      <div class="welcome-action"><button class="primary" data-step="dining">Toque para iniciar o pedido <span aria-hidden="true">→</span></button></div>
    </section>`;
  } else if (next === 'dining') {
    app.innerHTML = `<section class="stage"><h1>Onde você vai comer<span>?</span></h1>
      <div class="dining-options">
        <button data-dining="here"><span aria-hidden="true">🍽️</span>Comer aqui</button>
        <button data-dining="takeaway"><span aria-hidden="true">🛍️</span>Para levar</button>
      </div><button class="secondary" data-step="welcome">Voltar</button></section>`;
  } else if (next === 'menu') {
    menu();
  } else {
    showBasket();
  }
  app.querySelector('h1')?.setAttribute('tabindex', '-1');
  app.querySelector('h1')?.focus({ preventScroll: true });
}
function fitSidebar(sidebar) {
  if (!sidebar) return;
  const count = sidebar.childElementCount;
  const idealRow = parseFloat(getComputedStyle(sidebar).getPropertyValue('--category-row'));
  const top = Math.max(12, sidebar.getBoundingClientRect().top + window.scrollY);
  const footer = app.querySelector('#basket').getBoundingClientRect().height;
  const available = Math.max(0, window.innerHeight - top - footer - 8);
  const scale = Math.min(1, available / (count * idealRow + (count - 1) * 4));
  sidebar.style.setProperty('--category-scale', scale);
  sidebar.classList.toggle('compact-categories', idealRow * scale < 55);
}
function menu() {
  if (category !== 'recommended' && (!Object.hasOwn(categories, category) || archivedCategories.has(category))) category = 'recommended';
  const recommended = category === 'recommended';
  const navigation = { recommended: 'Recomendados', ...Object.fromEntries(
    Object.entries(categories).filter(([id]) => !archivedCategories.has(id))) };
  const choices = recommended
    ? [...new Set([...bestSellers, ...suggestedProducts])].map(id => products.find(p => p.id === id && orderable(p))).filter(Boolean).slice(0, 6)
    : products.filter(p => p.category === category && p.id !== 'nutella');
  const lines = cartLines();
  const donutInCart = lines.some(line => isDonut(line) && line.cents === donutPrices[1]);
  app.innerHTML = `
    <div class="kiosk">
      <nav class="kiosk-sidebar" aria-label="Categorias do cardápio">${Object.entries(navigation).map(([id, label]) =>
        `<button data-category="${id}" aria-pressed="${id === category}">${foodImage(categoryPhotos[id] ?? products.find(p => p.category === id)?.image)}
          <span>${escapeHtml(label)}</span></button>`).join('')}</nav>
      <section aria-labelledby="menu-title">
        <div class="intro"><button class="secondary" data-step="dining">‹ ${diningLabels[dining]}</button>
          <h1 id="menu-title">${escapeHtml(navigation[category])}<span>.</span></h1></div>
        ${recommended && bestSellers.length ? '<p class="recommendation-note">Mais pedidos e sugestões da casa</p>' : ''}
        ${category === 'donuts' ? `<p class="packs">${donutPrices.slice(1).map((price, i) =>
          `<span>${i + 1} ${i === 0 ? 'donut' : 'donuts'} <strong>${money(price)}</strong></span>`).join('')}</p>` : ''}
        <div class="products">${choices.map(p => {
          const count = lines.filter(line => line.id === p.id).reduce((sum, line) => sum + line.quantity, 0);
          return `
          <article class="product ${p.available ? '' : 'unavailable'}" ${p.available ? `data-product="${p.id}"` : ''}>
            ${foodImage(p.image)}
            <div class="product-detail"><h2>${escapeHtml(p.name)}</h2>
              ${recommended && bestSellers.includes(p.id) ? '<span class="popular-label">Mais pedido</span>' : ''}
              ${p.description ? `<p>${escapeHtml(p.description)}</p>` : ''}
              <div class="product-bottom"><strong>${donutInCart && isDonut(p) && p.cents === donutPrices[1]
                ? `<del>${money(p.cents)}</del> <span>${money(1499)}</span><small> por donut no combo</small>`
                : money(p.cents)}</strong>
              ${p.available ? (count ? `<span class="stepper product-stepper">
                <button type="button" data-card-delta="-1" aria-label="Remover ${escapeHtml(p.name)}">−</button>
                <span>${count}</span>
                <button type="button" data-card-delta="1" aria-label="Adicionar mais ${escapeHtml(p.name)}">+</button></span>`
                : `<button type="button" class="add" data-add="${p.id}" aria-label="Adicionar ${escapeHtml(p.name)}">+</button>`)
                : '<span class="stock-label">Indisponível</span>'}</div>
            </div>
          </article>`;
        }).join('')}</div>
        ${choices.length ? '' : '<p>Escolha uma categoria para ver os produtos.</p>'}
      </section>
      <footer class="checkout-bar" id="basket"></footer>
    </div><dialog id="product-options" class="product-sheet" aria-labelledby="product-title"></dialog>`;
  showBasket();
  fitSidebar(app.querySelector('.kiosk-sidebar'));
}
function foodImage(image) {
  if (!image) return '';
  if (/^upload-[0-9a-f-]{36}$/.test(image)) {
    return `<span class="food-image food-upload" aria-hidden="true"><img src="/photos/${image}" alt=""></span>`;
  }
  return `<span class="food-image food-${escapeHtml(image)}" aria-hidden="true"></span>`;
}
function cartLines() {
  return [...cart].map(([key, quantity]) => {
    const options = JSON.parse(key);
    const current = products.find(product => product.id === options.id);
    const product = { ...knownProducts.get(options.id), ...current };
    const choices = resolveChoices(product, options.selections ?? legacySelections(product, options));
    return { ...product, ...options, additions: [], drink: null, scoops: [], choices,
      available: orderable(current) && choices !== null, quantity, key };
  });
}
function changeCart(key, delta) {
  const quantity = Math.min(20, (cart.get(key) ?? 0) + delta);
  if (quantity > 0) cart.set(key, quantity);
  else cart.delete(key);
  if (!cart.size) upsellShown = false;
}
function cartKey(id, options = {}) {
  const { nutella = false, without = [], selections = [] } = options;
  return JSON.stringify({ id, nutella, without, selections });
}
function addProduct(id, options = {}) {
  changeCart(cartKey(id, options), 1);
  if (step === 'menu') {
    menu();
    app.querySelector(`[data-add="${id}"]`)?.focus({ preventScroll: true });
  }
}
function choiceFields(product, prefix, extra = false) {
  return productChoiceGroups(product).map((group, index) =>
    `<fieldset ${extra ? `data-extra-choices="${product.id}" hidden disabled` : ''}>
      <legend>${escapeHtml(group.name)}</legend><div class="sheet-choices">${group.options.map(option =>
        `<label><input type="${group.multiple ? 'checkbox' : 'radio'}" name="${prefix}-${index}"
          value="${escapeHtml(option.name)}" ${group.multiple ? '' : 'required'}>
          <span>${escapeHtml(option.name)}${option.cents ? ` <strong>+ ${money(option.cents)}</strong>` : ''}</span></label>`
      ).join('')}</div></fieldset>`).join('');
}
const selectedChoices = (product, values, prefix) =>
  productChoiceGroups(product).map((_, index) => values.getAll(prefix + '-' + index));

function chooseProduct(id) {
  const product = products.find(p => p.id === id && orderable(p));
  if (!product) return;
  const removable = ingredients(product);
  const fields = choiceFields(product, 'choice');
  const extraId = isDonut(product) ? 'nutella'
    : ['xis', 'burgers'].includes(product.category) ? 'fritas-adicional' : null;
  const extra = products.find(item => item.id === extraId && orderable(item));
  if (!removable.length && !extra && !fields) return addProduct(id);
  const sheet = document.querySelector('#product-options');
  sheet.innerHTML = `<form id="customize" data-product-id="${id}">
    <div class="sheet-heading product-sheet-heading"><div>${foodImage(product.image)}<h2 id="product-title">${escapeHtml(product.name)}</h2></div>
      <button type="button" class="secondary" data-close-sheet aria-label="Fechar">×</button></div>
    <div class="product-sheet-content">
    ${product.description ? `<p class="product-sheet-description">${escapeHtml(product.description)}</p>` : ''}
    ${fields}
    ${removable.length ? `<fieldset><legend>Desmarque o que quiser retirar</legend>
      <div class="sheet-ingredients">${removable.map(name => `<label><input type="checkbox" name="keep" value="${escapeHtml(name)}" checked> ${escapeHtml(name)}</label>`).join('')}</div></fieldset>` : ''}
    ${extra ? `<fieldset><legend>Adicional</legend><div class="sheet-choices">
      <label><input type="checkbox" name="extra" value="${extra.id}">
      <span>${extra.id === 'nutella' ? 'Trocar recheio por Nutella' : escapeHtml(extra.name)} <strong>+ ${money(extra.cents)}</strong></span></label>
    </div></fieldset>` : ''}
    ${extra && extra.id !== 'nutella' ? choiceFields(extra, 'extra-' + extra.id, true) : ''}
    </div><div class="product-sheet-footer"><button class="primary">Adicionar ao pedido</button></div></form>`;
  sheet.showModal();
}
function showUpsell() {
  const lines = cartLines();
  const sandwich = lines.some(line => ['xis', 'burgers'].includes(line.category));
  const savory = sandwich || lines.some(line => ['pizza', 'hotdogs'].includes(line.category));
  const ids = [
    !lines.some(line => line.category === 'fries') && (sandwich ? 'fritas-adicional' : savory && 'fritas-300g'),
    !lines.some(line => line.category === 'drinks') && 'refri-lata',
    savory && !lines.some(isDonut) && 'rosa'
  ];
  const offers = ids.map(id => products.find(item => item.id === id && orderable(item))).filter(Boolean);
  if (!offers.length) return false;
  const sheet = app.querySelector('#product-options');
  sheet.innerHTML = `<form id="order-upsell">
    <div class="sheet-heading product-sheet-heading"><h2 id="product-title">Algo a mais?</h2>
      <button type="button" class="secondary" data-close-sheet aria-label="Fechar">×</button></div>
    <div class="product-sheet-content">
      <div class="sheet-extras">${offers.map(item => `<label class="extra-card">
        <input type="checkbox" name="extra" value="${item.id}">
        ${foodImage(item.image)}<span class="extra-caption"><strong>${escapeHtml(item.name)}</strong>
        <span>+ ${money(item.cents)}</span></span></label>`).join('')}</div>
      ${offers.map(item => choiceFields(item, 'extra-' + item.id, true)).join('')}
    </div>
    <div class="product-sheet-footer upsell-actions">
      <button class="secondary" value="skip" formnovalidate>Agora não</button>
      <button class="primary" value="accept">Continuar para pagamento →</button>
    </div></form>`;
  sheet.showModal();
  upsellShown = true;
  return true;
}
function addSelectedExtras(values) {
  for (const id of values.getAll('extra').filter(id => id !== 'nutella')) {
    const product = products.find(item => item.id === id && orderable(item));
    if (product) changeCart(cartKey(id, { selections: selectedChoices(product, values, 'extra-' + id) }), 1);
  }
}

function showBasket() {
  const chosen = cartLines();
  const { total, discount, issue } = priceCart(chosen);
  const blocked = chosen.some(p => !p.available || (p.nutella && !orderable(products.find(item => item.id === 'nutella'))))
    ? 'Remova os itens indisponíveis para continuar.' : issue;
  if (step === 'menu') {
    const count = [...cart.values()].reduce((sum, quantity) => sum + quantity, 0);
    document.querySelector('#basket').innerHTML = `
      <button class="basket-review" data-step="review" ${count ? '' : 'disabled'}>
        <span><small>${count} ${count === 1 ? 'item' : 'itens'}</small><strong>${money(total)}</strong></span>
        <span class="primary">Revisar pedido →</span></button>`;
    return;
  }
  if (step === 'pay') {
    app.innerHTML = `<section class="stage payment-stage"><h1>Como você quer pagar<span>?</span></h1>
      <p>${escapeHtml(customer)} · ${diningLabels[dining]} · <strong>${money(total)}</strong></p>
      ${blocked ? `<p role="status">${blocked}</p>` : ''}
      <form id="checkout">${choices(!!blocked, manual)}</form>
      <button class="secondary" data-step="review">Voltar</button></section>`;
    return;
  }
  app.innerHTML = `<section class="stage"><h1>Revise seu pedido<span>.</span></h1>
    <p>${diningLabels[dining]}</p>
    <div class="cart-lines">${chosen.length ? chosen.map(p => `
      <div class="cart-row"><div><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(customizationLabel(p))}</small>
        <small>${p.available ? money(lineUnitCents(p) * p.quantity) : 'Indisponível'}</small></div>
      <div class="stepper"><button type="button" data-line-minus="${escapeHtml(p.key)}" aria-label="Remover ${escapeHtml(p.name)}">−</button>
      <span>${p.quantity}</span><button type="button" data-line-plus="${escapeHtml(p.key)}" aria-label="Adicionar ${escapeHtml(p.name)}" ${p.available ? '' : 'disabled'}>+</button></div></div>
    `).join('') : '<p class="muted">Seu carrinho está vazio.</p>'}</div>
    ${discount ? `<div class="total"><span>Desconto dos donuts</span><strong>−${money(discount)}</strong></div>` : ''}
    <div class="total"><span>Total</span><strong>${money(total)}</strong></div>
    ${blocked ? `<p role="status">${blocked}</p>` : ''}
    <form id="review" autocomplete="off">
      <label for="customer">Seu nome</label>
      <input id="customer" name="customer" maxlength="60" autocomplete="off" spellcheck="false" aria-required="true"
        ${manual ? '' : 'inputmode="none" readonly'} placeholder="Como podemos chamar você?" value="${escapeHtml(customer)}">
      <p id="customer-error" class="field-error" role="alert" hidden>Informe seu nome para continuar.</p>
      ${manual ? contactFields(customerContact) : ''}
      ${manual ? '' : '<div class="name-keyboard" aria-label="Teclado virtual" hidden></div>'}
      <button class="primary" ${chosen.length && !blocked ? '' : 'disabled'}>Finalizar pedido →</button>
    </form>
    <button class="secondary" data-step="menu">Voltar ao cardápio</button></section>
    <dialog id="product-options" class="product-sheet" aria-labelledby="product-title"></dialog>`;
}
function showOrder() {
  const { payment } = order;
  const status = payment.status;
  const qr = payment.integration === 'qr';
  const qrImage = qr && status === 'pending' && payment.pixQrImage;
  const atTerminal = status === 'pending' && payment.terminalStatus === 'at_terminal';
  let title = labels[status];
  let instruction = status === 'pending'
    ? (atTerminal ? 'Se ainda não pagou, conclua na maquininha. A confirmação aparece aqui automaticamente.' : 'Estamos preparando o pagamento na maquininha. Pode aguardar nesta tela.')
    : descriptions[status];
  if (qr) {
    if (status === 'queued') {
      title = 'Na fila de pagamento';
      instruction = 'Vamos gerar seu QR Code quando chegar a sua vez.';
    } else if (status === 'pending') {
      title = qrImage ? 'Pague com Pix' : payment.pixUnavailable ? 'QR Code indisponível' : 'Gerando QR Code…';
      instruction = qrImage ? 'Escaneie com o app do seu banco. A confirmação aparece aqui automaticamente.'
        : payment.pixUnavailable ? 'Cancele a cobrança para tentar novamente.' : 'Aguarde nesta tela.';
    } else if (status === 'canceling') {
      title = 'Cancelando cobrança…';
    } else if (status === 'review' || status === 'error') {
      instruction = 'Chame a equipe para conferir o Pix.';
    }
  }
  app.innerHTML = `<section class="payment panel ${qrImage ? 'payment-with-qr' : ''}">
    ${qrImage ? '' : `<div class="payment-icon ${status === 'paid' ? 'success' : ''}" aria-hidden="true">${atTerminal ? '<span class="payment-spinner"></span>' : status === 'paid' ? '✓' : '✿'}</div>`}
    <p class="payment-context">${escapeHtml(order.customer)} · ${methods[payment.method]}</p>
    <div role="status"><h1>${title}</h1><p>${instruction}</p></div><strong class="amount">${money(order.cents)}</strong>
    ${qrImage ? `<img class="payment-qr" src="${escapeHtml(qrImage)}" alt="QR Code para pagamento via Pix">` : ''}
    ${payment.canSimulate ? `<div class="simulation"><p>Simular resultado de teste</p><div class="actions">
      <button data-action="simulate" data-status="processed">Aprovar</button>
      <button data-action="simulate" data-status="failed">Recusar</button>
      <button data-action="simulate" data-status="expired">Expirar</button></div></div>` : ''}
    ${['queued', 'pending'].includes(status) ? '<button data-action="cancel" class="secondary">Cancelar cobrança</button>' : ''}
    ${['declined', 'canceled', 'expired', 'error'].includes(status) ? `
      <form id="retry" aria-label="Tentar novamente">${choices()}</form>` : ''}
    ${!active(status) && status !== 'review' ? `<button class="secondary" data-action="new">${manual && window.parent !== window ? 'Fechar pedido' : 'Novo pedido'}</button>` : ''}
    ${['paid', 'declined', 'canceled', 'expired'].includes(status) ? `<p class="payment-countdown">
      ${manual && window.parent !== window ? 'O modal fecha em' : 'Voltando ao início em'} <strong data-countdown>20</strong> s</p>` : ''}
  </section>`;
}
function updateOrder(next) {
  if (saved(retryKey)?.requestId === next.payment.requestId) sessionStorage.removeItem(retryKey);
  if (next.payment.status === 'paid' && order?.payment.status !== 'paid') message();
  if (JSON.stringify(next) !== JSON.stringify(order)) {
    order = next;
    showOrder();
    schedulePaymentReset();
  }
  watchOrder();
}
function schedulePaymentReset() {
  clearTimeout(paymentResetTimer);
  if (inFlight || !['paid', 'declined', 'canceled', 'expired'].includes(order?.payment.status)) return;
  const deadline = Date.now() + 20_000;
  const counter = app.querySelector('[data-countdown]');
  function tick() {
    if (inFlight) return;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return resetOrder();
    if (counter) counter.textContent = Math.ceil(remaining / 1000);
    paymentResetTimer = setTimeout(tick, remaining % 1000 || 1000);
  }
  tick();
}

function resetOrder() {
  clearTimeout(paymentResetTimer);
  clearTimeout(timer);
  sessionStorage.removeItem(draftKey);
  sessionStorage.removeItem(retryKey);
  order = undefined;
  cart = new Map();
  upsellShown = false;
  customer = '';
  customerContact = { cpf: '', phone: '' };
  dining = undefined;
  category = 'recommended';
  message();
  const modal = manual && window.frameElement?.closest('dialog#manual-order');
  if (modal?.open) {
    modal.close();
    return;
  }
  if (manual) history.replaceState(null, '', '/admin?novo&sessao=' + encodeURIComponent(manualSession));
  showStep(manual ? 'dining' : 'welcome');
}
function watchOrder() {
  clearTimeout(timer);
  if (!order || !active(order.payment.status)) return;
  timer = setTimeout(async () => {
    if (inFlight) return watchOrder();
    const current = order;
    try {
      const next = await api('/api/orders/' + current.id);
      if (order === current && !inFlight) updateOrder(next);
    } catch {
      message('A conexão caiu. Vamos continuar consultando o pedido.');
    } finally {
      watchOrder();
    }
  }, 1500);
}
async function runAction(button, work) {
  if (inFlight) return;
  inFlight = true;
  if (button) button.disabled = true;
  message();
  try { await work(); } catch (error) {
    message(error.message || 'Não foi possível conectar ao servidor.');
  } finally {
    inFlight = false;
    schedulePaymentReset();
    if (button?.isConnected) button.disabled = false;
  }
}
function saved(key) {
  return JSON.parse(sessionStorage.getItem(key) || 'null');
}
async function submitCheckout(payload) {
  sessionStorage.setItem(checkoutKey, JSON.stringify(payload));
  let next;
  try { next = await api(manual ? '/api/admin/orders' : '/api/orders', payload); } catch (error) {
    if ([400, 409, 415].includes(error.status)) sessionStorage.removeItem(checkoutKey);
    throw error;
  }
  sessionStorage.setItem(draftKey, next.id);
  sessionStorage.removeItem(checkoutKey);
  updateOrder(next);
}

function queueSize() {
  const columns = innerWidth >= 1220 ? 5 : innerWidth >= 970 ? 4 : innerWidth >= 740 ? 3 : innerWidth >= 490 ? 2 : 1;
  const rows = Math.min(6, Math.max(1, Math.floor((innerHeight - (innerWidth >= 740 ? 132 : 228)) / 150)));
  return columns * rows;
}
function itemContent(item) {
  const details = customizationLabel(item);
  const markers = [item.nutella && 'nut', ...(item.without ?? []).map(name => 's/' + (abbreviations[name] ?? name)),
    ...(item.additions ?? []).map(option => '+ ' + option.name), ...(item.scoops ?? []),
    ...(item.choices ?? []).map(option => option.name)]
    .filter(Boolean).map(label => `(${escapeHtml(label)})`).join(' ');
  return `${item.quantity}× ${escapeHtml(item.name)}${item.drink ? ' · ' + escapeHtml(softDrinks[item.drink]) : ''}
    ${markers ? `<span class="item-modification" title="${escapeHtml(details)}">${markers}</span>` : ''}`;
}
const itemText = item => `<li>${itemContent(item)}</li>`;
let checkedItems = new Set();
function queueItem(order, item, index) {
  if (adminTab !== 'preparing') return itemText(item);
  const key = `${order.id}:${index}`;
  return `<li><button type="button" class="queue-item" data-check-item="${key}"
    aria-pressed="${checkedItems.has(key)}">${itemContent(item)}</button></li>`;
}
const itemImage = item => Object.hasOwn(item, 'image') ? item.image : products.find(product => product.id === item.id)?.image;
const diningBadge = dining => diningLabels[dining]
  ? `<span><span aria-hidden="true">${dining === 'here' ? '🍽️' : '🛍️'}</span> ${diningLabels[dining]}</span>` : '';
const orderMeta = order => `${methods[order.payment.method]} · ${money(order.cents)}${order.dining ? ' · ' + diningBadge(order.dining) : ''}`;

function formatDuration(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = String(Math.floor(seconds / 60) % 60).padStart(2, '0');
  return (hours ? hours + ':' : '') + minutes + ':' + String(seconds % 60).padStart(2, '0');
}
function preparationTime(order) {
  return order.preparation === 'delivered' && order.preparingAt != null && order.deliveredAt >= order.preparingAt
    ? order.deliveredAt - order.preparingAt : null;
}
function updateClocks() {
  const now = Date.now();
  for (const clock of app.querySelectorAll('[data-preparing-at]')) {
    const elapsed = (Number(clock.dataset.deliveredAt) || now) - Number(clock.dataset.preparingAt);
    clock.textContent = formatDuration(elapsed);
    clock.dataset.color = elapsed > 1_800_000 ? 'red' : elapsed > 900_000 ? 'orange' : 'green';
  }
}

const localDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
let historyPeriod = { from: '', to: '' };
let historyPreset = 'today';
const historyPresets = { today: 'Hoje', week: '7 dias', month: '30 dias', all: 'Todo o período', custom: 'Personalizado' };
function localDay(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}
let historyOrders = null;
let historyArchived = false;
let historyRequest = 0;
function renderHistory() {
  const orders = historyOrders ?? [];
  const paid = orders.filter(order => order.payment.status === 'paid');
  const total = paid.reduce((sum, order) => sum + order.cents, 0);
  const durations = orders.map(preparationTime).filter(time => time !== null);
  const average = durations.length ? formatDuration(durations.reduce((sum, time) => sum + time, 0) / durations.length) : '—';
  return `<nav class="category-nav history-presets" aria-label="Arquivamento do histórico">
    <button type="button" data-history-archive-view="0" aria-pressed="${!historyArchived}">Pedidos</button>
    <button type="button" data-history-archive-view="1" aria-pressed="${historyArchived}">Arquivados</button></nav>
    <nav class="category-nav history-presets" aria-label="Período do histórico">${Object.entries(historyPresets).map(([id, label]) =>
    `<button type="button" data-history-preset="${id}" aria-pressed="${historyPreset === id}">${label}</button>`).join('')}</nav>
    ${historyPreset === 'custom' ? `<form id="history-period" class="history-period">
    <label>De <input type="date" name="from" value="${escapeHtml(historyPeriod.from)}"></label>
    <label>Até <input type="date" name="to" value="${escapeHtml(historyPeriod.to)}"></label>
    <button class="primary">Filtrar</button></form>` : ''}
    ${historyOrders === null ? '<p role="status">Carregando histórico…</p>' : `
    ${historyArchived ? '' : `<p class="history-summary"><strong>${orders.length}</strong> pedidos · <strong>${paid.length}</strong> pagos ·
      <strong>${money(total)}</strong> recebido · Tempo médio de preparo <strong>${average}</strong></p>`}
    ${orders.length ? `<div class="history-table"><table><thead><tr><th>Data</th><th>Cliente</th><th>Pagamento</th><th>Total</th><th>Tempo de preparo</th><th></th></tr></thead>
      <tbody>${orders.map(order => {
        const duration = preparationTime(order);
        return `<tr><td>${localDate.format(order.createdAt)}</td><td>${escapeHtml(order.customer)}</td>
          <td>${methods[order.payment.method]} · ${labels[order.payment.status]}</td><td>${money(order.cents)}</td>
          <td>${duration === null ? '—' : formatDuration(duration)}</td>
          <td class="history-actions"><button class="secondary" data-details="${order.id}" aria-label="Detalhes de ${escapeHtml(order.customer)}">Detalhes</button>
            <button class="secondary" data-archive-order="${order.id}">${historyArchived ? 'Restaurar' : 'Arquivar'}</button></td></tr>`;
      }).join('')}</tbody></table></div>`
      : '<p>Nenhum pedido no período.</p>'}`}`;
}
async function loadHistory() {
  const request = ++historyRequest;
  const params = new URLSearchParams();
  if (historyArchived) params.set('archived', '1');
  let { from, to } = historyPeriod;
  if (historyPreset !== 'custom') {
    const days = { today: 1, week: 7, month: 30 }[historyPreset];
    const today = new Date();
    const start = new Date(today);
    start.setDate(today.getDate() - (days ?? 1) + 1);
    from = days ? localDay(start) : '';
    to = days ? localDay(today) : '';
  }
  if (from) params.set('from', new Date(from + 'T00:00:00').getTime());
  if (to) {
    const end = new Date(to + 'T00:00:00');
    end.setDate(end.getDate() + 1);
    params.set('to', end.getTime());
  }
  try {
    const result = await api('/api/admin/history?' + params);
    if (request !== historyRequest || adminTab !== 'history') return;
    historyOrders = result.orders;
    showAdmin();
  } catch (error) {
    if (request === historyRequest && adminTab === 'history') message(error.message);
  }
}

let whatsappPanel;
let assistantHealth;
function attendantNotice() {
  if (!assistantHealth) return '';
  const problems = [
    assistantHealth.whatsapp !== 'connected' && (assistantHealth.whatsapp === 'connecting' ? 'WhatsApp conectando' : 'WhatsApp desconectado'),
    !assistantHealth.chatgpt && 'ChatGPT desconectado',
    !assistantHealth.active && 'atendimento desativado'
  ].filter(Boolean);
  return problems.length ? `<aside class="attendant-notice" role="status">
    <span><strong>Atendente IA</strong> · ${problems.join(' · ')}</span>
    <button class="secondary" data-admin-tab="assistant">Abrir Atendente IA</button>
  </aside>` : '';
}
let whatsappGroups = [];
let attendantChatGPTStatus;
let attendantLoginUrl;

function renderWhatsAppPanel() {
  const state = whatsappPanel;
  if (!state) return '<section class="panel" aria-live="polite">Carregando Atendente IA…</section>';
  const connection = { connected: 'Conectado', connecting: 'Aguardando conexão', disconnected: 'Desconectado', error: 'Falha na conexão' };
  return `<section class="assistant-panel">
    <article class="panel">
      <h2>WhatsApp</h2><p>${connection[state.status]}</p>
      ${state.connectionMessage ? `<p role="status">${escapeHtml(state.connectionMessage)}</p>` : ''}
      ${state.qr ? `<p>No WhatsApp, abra Aparelhos conectados → Conectar um aparelho e leia o QR Code.</p>
        <img width="240" height="240" src="${escapeHtml(state.qr)}" alt="QR Code de pareamento do WhatsApp">` : ''}
      <button class="secondary" data-whatsapp-action="${state.status === 'connected' || state.status === 'connecting' ? 'pause' : 'connect'}">${state.status === 'connected' || state.status === 'connecting' ? 'Pausar conexão' : 'Conectar WhatsApp'}</button>
      ${state.hasSavedSession || state.status === 'connected' || state.status === 'connecting'
        ? '<button class="secondary" data-whatsapp-action="disconnect">Desconectar WhatsApp</button>' : ''}
      <p>Conexão automática ao iniciar: <strong>${state.autoConnect ? 'ativada' : 'desativada'}</strong></p>
      <button class="secondary" data-whatsapp-action="${state.autoConnect ? 'disable-auto-connect' : 'enable-auto-connect'}">
        ${state.autoConnect ? 'Desativar conexão automática' : 'Ativar conexão automática'}
      </button>
    </article>
    <article class="panel">
      <h2>Grupo de motoboys</h2>
      <p>${state.group ? escapeHtml(state.group.name) : 'Nenhum grupo selecionado'}</p>
      <button class="secondary" data-whatsapp-action="groups" ${state.status === 'connected' ? '' : 'disabled'}>Carregar grupos</button>
      ${whatsappGroups.length ? `<form id="courier-group"><label>Grupo<select name="group">
        <option value="">Nenhum</option>${whatsappGroups.map(group =>
          `<option value="${escapeHtml(group.id)}" ${group.id === state.group?.id ? 'selected' : ''}>${escapeHtml(group.name)}</option>`).join('')}
      </select></label><button class="secondary">Salvar grupo</button></form>` : ''}
    </article>
    <article class="panel">
      <h2>ChatGPT</h2>
      <p>${(assistantHealth?.chatgpt ?? attendantChatGPTStatus?.connected) ? 'ChatGPT conectado' : 'Conecte sua conta do ChatGPT no computador do totem.'}</p>
      <button class="secondary" data-whatsapp-action="chatgpt-login">Conectar ChatGPT</button>
      <button class="secondary" data-whatsapp-action="chatgpt-status">Verificar conexão</button>
      ${attendantLoginUrl ? `<p><a href="${escapeHtml(attendantLoginUrl)}" target="_blank" rel="noopener noreferrer">Abrir login do ChatGPT</a></p>` : ''}
      <p>${state.active ? 'Respostas automáticas ativas' : 'Respostas automáticas pausadas'}</p>
      ${!state.pixConfigured ? '<p>Configure a credencial e o caixa do QR dinâmico para usar Pix no WhatsApp.</p>' : ''}
      <button class="primary" data-whatsapp-action="${state.active ? 'disable' : 'enable'}">${state.active ? 'Pausar respostas' : 'Ativar atendente'}</button>
    </article>
    <article class="panel">
      <h2>Conversa de teste</h2>
      <form id="attendant-test"><label>Número com DDD, com ou sem +55
        <input type="tel" name="phone" required maxlength="30" value="${escapeHtml(state.testNumber ?? '')}" placeholder="+55 54 99999-9999">
      </label><button class="secondary">Apagar histórico da conversa</button></form>
    </article>
    <article class="panel">
      <h2>Tempo de resposta</h2>
      <form id="attendant-response-mode">
        <label>Modo de atendimento
          <select name="responseMode">
            <option value="immediate" ${state.responseMode === 'humanized' ? '' : 'selected'}>Imediato</option>
            <option value="humanized" ${state.responseMode === 'humanized' ? 'selected' : ''}>Humanizado</option>
          </select>
        </label>
        <p>Os dois modos mostram “digitando” no WhatsApp.</p>
        <button class="secondary">Salvar modo</button>
      </form>
    </article>
    <article class="panel">
      <h2>Pedidos aguardando pagamento</h2>
      ${state.orders.length ? state.orders.map(order => `<article class="whatsapp-pending-order">
        <strong>${escapeHtml(order.customer)} · ${money(order.cents)}</strong>
        <p>${order.fulfillment === 'delivery' ? 'Tele-entrega · ' + escapeHtml(order.address) : 'Retirada'}
          · ${order.paymentMethod === 'pix' ? (order.paid ? 'Pix confirmado' : 'Pix a confirmar') : 'Pagamento na retirada'}</p>
        <ul>${order.items.map(itemText).join('')}</ul>
        ${order.paymentMethod === 'pix' && !order.paid
          ? `<button class="secondary" data-whatsapp-order="${order.id}" data-whatsapp-order-action="verify">Consultar Pix</button>` : ''}
        ${order.paymentMethod === 'pickup' ? `<button class="primary" data-whatsapp-order="${order.id}"
          data-whatsapp-order-action="confirm">Registrar pagamento na retirada</button>` : ''}
      </article>`).join('') : '<p>Nenhum pedido aguardando pagamento.</p>'}
    </article>
  </section>`;
}

async function refreshWhatsAppPanel() {
  const next = await api('/api/admin/whatsapp');
  if (adminTab !== 'assistant' || JSON.stringify(whatsappPanel) === JSON.stringify(next)) return;
  whatsappPanel = next;
  if (!app.querySelector('#courier-group :focus, #attendant-test :focus, #attendant-response-mode :focus')) showAdmin();
}

function renderKitchenRequest(order) {
  const request = order.customerRequest;
  if (!request || adminTab !== 'preparing') return '';
  const title = request.kind === 'cancel' ? 'Cancelamento solicitado'
    : request.kind === 'pickup' ? 'Troca para retirada solicitada' : 'Alteração solicitada';
  return `<div class="customer-order-note">
    <strong>${title}</strong>
    <div>${escapeHtml(request.message)}</div>
    ${request.items ? `<div>${request.items.map(item => escapeHtml(
      item.quantity + '× ' + item.name + (item.details ? ' (' + item.details + ')' : '')
    )).join('<br>')}</div>` : ''}
    ${request.address ? `<div>${escapeHtml(request.address)}</div>` : ''}
    ${request.cents !== undefined ? `<div>Total ${money(request.cents)}</div>` : ''}
    <div class="kitchen-request-actions">
      <button class="secondary" data-whatsapp-order="${order.id}" data-whatsapp-order-action="decide"
        data-request-id="${request.id}" data-approve="false">Recusar</button>
      <button class="primary" data-whatsapp-order="${order.id}" data-whatsapp-order-action="decide"
        data-request-id="${request.id}" data-approve="true">Aprovar</button>
    </div>
  </div>`;
}

function showAdmin() {
  const focused = document.activeElement?.dataset.id;
  const preparing = adminOrders.filter(order => order.preparation !== 'delivered');
  const today = localDay(new Date());
  const delivered = adminOrders.filter(order =>
    order.preparation === 'delivered' && localDay(new Date(order.deliveredAt ?? order.createdAt)) === today
  ).reverse();
  const size = queueSize();
  const pages = Math.max(1, Math.ceil(delivered.length / size));
  adminPage = Math.min(adminPage, pages - 1);
  const orders = adminTab === 'preparing' ? preparing : delivered.slice(adminPage * size, (adminPage + 1) * size);
  const tabs = { preparing: `Em preparo (${preparing.length})`, delivered: `Entregues (${delivered.length})`,
    payments: `Pagamentos (${paymentQueue.length})`, stock: 'Produtos', history: 'Histórico', assistant: 'Atendente IA' };
  app.innerHTML = `<div class="admin-toolbar"><h1>Painel da loja</h1>
    <button class="new-manual-order" data-manual="new">+ Pedido manual</button>
    <nav class="category-nav" aria-label="Painel">${Object.entries(tabs).map(([id, label]) =>
      `<button data-admin-tab="${id}" aria-pressed="${adminTab === id}">${label}</button>`).join('')}</nav>
    ${adminLanUrl ? `<span class="admin-lan-address">No celular: <a href="${escapeHtml(adminLanUrl)}">${escapeHtml(adminLanUrl.replace('http://', ''))}</a></span>` : ''}
    ${adminTab === 'delivered' && pages > 1 ? `<div class="pagination">
      <button data-page="-1" aria-label="Página anterior" ${adminPage ? '' : 'disabled'}>‹</button>
      <span>${adminPage + 1} / ${pages}</span>
      <button data-page="1" aria-label="Próxima página" ${adminPage + 1 < pages ? '' : 'disabled'}>›</button>
    </div>` : ''}</div>
    ${adminTab === 'preparing' ? attendantNotice() : ''}
    ${adminTab === 'stock' ? `<div class="stock-toolbar"><button class="secondary" data-edit-product="new" ${Object.keys(categories).length ? '' : 'disabled'}>+ Novo produto</button>
      <button class="secondary" data-manage-categories>Categorias</button>
      <label for="stock-category">Categoria</label>
      <select id="stock-category"><option value="all">Todas</option>${Object.entries(categories).map(([id, label]) =>
        `<option value="${id}" ${stockFilter === id ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></div>
      <div class="stock-list">${products.filter(p => stockFilter === 'all' || stockFilter === p.category).map(p =>
        `<article class="stock-product">
          <button type="button" class="stock-edit" data-edit-product="${p.id}" aria-label="Editar ${escapeHtml(p.name)}">
            ${foodImage(p.image)} <strong>${escapeHtml(p.name)}</strong><span>${money(p.cents)}</span></button>
          <label><input type="checkbox" data-stock="${p.id}" ${p.available ? 'checked' : ''}> Disponível</label></article>`).join('')}</div>`
    : adminTab === 'payments' ? (paymentQueue.length ? `<div class="payment-queue">${paymentQueue.map(order =>
      `<article class="panel"><strong>${escapeHtml(order.customer)}</strong>
        <p>${labels[order.payment.status]} · ${money(order.cents)}</p>
        <button class="secondary" data-manual="${order.id}">Acompanhar pagamento</button></article>`).join('')}</div>`
      : '<p class="muted">Nenhum pagamento na fila.</p>')
    : adminTab === 'history' ? renderHistory()
    : adminTab === 'assistant' ? renderWhatsAppPanel()
    : orders.length ? `<div class="order-grid">${orders.map(order =>
      `<article class="queue-card"><div class="queue-heading"><button class="queue-details" data-details="${order.id}" aria-label="Detalhes de ${escapeHtml(order.customer)}">
        <span class="thumb-stack">${order.items.slice(0, 3).map(item => foodImage(itemImage(item))).join('')}</span>
        <strong title="${escapeHtml(order.customer)}">${escapeHtml(order.customer)}</strong></button>
        ${order.preparingAt && (adminTab === 'preparing' || order.deliveredAt) ? `<time class="queue-clock" data-preparing-at="${order.preparingAt}"
          data-delivered-at="${order.deliveredAt ?? ''}" aria-label="Tempo de preparo"></time>` : ''}</div>
        <ul>${order.items.map((item, index) => queueItem(order, item, index)).join('')}</ul>
        ${order.customerNote ? `<p class="customer-order-note"><strong>Solicitação do cliente:</strong> ${escapeHtml(order.customerNote)}</p>` : ''}
        ${renderKitchenRequest(order)}
        <div class="queue-footer">
          ${order.delivery ? '🏍️ Tele-entrega' : diningBadge(order.dining)}
          ${adminTab === 'preparing' && order.delivery ? `<button class="secondary" data-whatsapp-order="${order.id}"
            data-whatsapp-order-action="courier" aria-label="Enviar endereço ao grupo de motoboys" ${order.delivery.sent ? 'disabled' : ''}>${order.delivery.sent ? 'Enviado' : '🏍️ Enviar'}</button>` : ''}
          ${adminTab === 'preparing' && order.payment.status === 'pay_at_pickup' ? `<button class="payment-pending-badge"
            data-whatsapp-order="${order.id}" data-whatsapp-order-action="received">Pagamento pendente</button>` : ''}
          ${adminTab === 'preparing' ? `<button class="deliver" data-id="${order.id}" aria-label="Marcar pedido de ${escapeHtml(order.customer)} como entregue">Entregue</button>` : ''}
        </div></article>`).join('')}</div>`
    : '<p class="muted">Nenhum pedido nesta etapa.</p>'}
    <dialog id="order-details"></dialog><dialog id="product-editor" aria-labelledby="product-editor-title"></dialog>
    <dialog id="category-editor" aria-labelledby="category-editor-title"></dialog>`;
  const itemLists = [...app.querySelectorAll('.queue-card ul')];
  // Measure the wrapped text at full width before deciding which lists need two columns.
  const longLists = itemLists.filter(list => list.getBoundingClientRect().height > 88);
  longLists.forEach(list => list.classList.add('queue-items-columns'));
  updateClocks();
  if (focused) app.querySelector(`[data-id="${focused}"]`)?.focus();
}

function contactFields({ cpf, phone }) {
  return `<label>CPF (opcional)<input name="cpf" inputmode="numeric" autocomplete="off" maxlength="14"
    pattern="([0-9]{11}|[0-9]{3}\\.[0-9]{3}\\.[0-9]{3}-[0-9]{2})" value="${escapeHtml(cpf ?? '')}"></label>
    <label>Telefone com DDD (opcional)<input name="phone" type="tel" autocomplete="off" maxlength="20"
      value="${escapeHtml(phone ?? '')}"></label>`;
}

async function showOrderDetails(id) {
  const order = (adminTab === 'history' ? historyOrders ?? [] : adminOrders).find(order => order.id === id);
  if (!order) return;
  const dialog = document.querySelector('#order-details');
  dialog.innerHTML = `<form method="dialog"><button class="secondary" aria-label="Fechar detalhes">Fechar</button></form>
    <h2>${escapeHtml(order.customer)}</h2><p>${orderMeta(order)}</p>
    <ul>${order.items.map(itemText).join('')}</ul>
    ${order.source === 'manual' ? '<section data-order-contact><p>Carregando contato…</p></section>' : ''}`;
  dialog.showModal();
  const contact = dialog.querySelector('[data-order-contact]');
  if (!contact) return;
  try {
    const fields = await api('/api/admin/orders/' + id + '/contact');
    contact.innerHTML = `<form data-contact-order="${id}" autocomplete="off"><h3>Dados para envio da nota</h3>
      ${contactFields(fields)}<button class="primary">Salvar dados</button><p role="status"></p></form>`;
  } catch (error) {
    contact.textContent = error.message;
  }
}
function showCategoryEditor() {
  const dialog = app.querySelector('#category-editor');
  dialog.innerHTML = `<div class="sheet-heading"><h2 id="category-editor-title">Categorias</h2>
    <button class="secondary" type="button" data-close-editor aria-label="Fechar">×</button></div>
    <form id="create-category"><label>Nome da categoria<input name="name" maxlength="40" required></label>
      <button class="primary">Criar categoria</button></form>
    <p class="editor-message" role="status"></p>
    <ul class="category-editor-list">${Object.entries(categories).map(([id, label]) => {
      const count = products.filter(product => product.category === id).length;
      const archived = archivedCategories.has(id);
      return `<li><span><strong>${escapeHtml(label)}</strong> · ${count} ${count === 1 ? 'produto' : 'produtos'}${archived ? ' · Arquivada' : ''}</span>
        <div class="category-editor-actions">
        <button class="secondary" type="button" data-archive-category="${id}" aria-label="${archived ? 'Reativar' : 'Arquivar'} categoria ${escapeHtml(label)}">${archived ? 'Reativar' : 'Arquivar'}</button>
        <button class="secondary" type="button" data-delete-category="${id}" aria-label="Excluir categoria ${escapeHtml(label)}">Excluir</button></div></li>`;
    }).join('')}</ul>`;
  if (!dialog.open) {
    dialog.addEventListener('close', refreshAdmin, { once: true });
    dialog.showModal();
  }
}
async function changeCategory(button, work) {
  await runAction(button, async () => {
    try {
      await work();
      await readCatalog();
      if (app.querySelector('#category-editor')?.open) showCategoryEditor();
    } catch (error) {
      const status = app.querySelector('#category-editor .editor-message');
      if (status) status.textContent = error.message;
    }
  });
}

function choiceGroupEditor(group = { name: '', multiple: false, options: [] }) {
  const options = group.options.map(option =>
    option.name + (option.cents ? ' | ' + (option.cents / 100).toFixed(2).replace('.', ',') : '')).join('\n');
  return `<fieldset class="choice-group-editor"><legend>Grupo de opções</legend>
    <label>Nome do grupo<input name="choiceName" required maxlength="60" value="${escapeHtml(group.name)}"></label>
    <label>Tipo de escolha<select name="choiceType">
      <option value="single" ${group.multiple ? '' : 'selected'}>Única (obrigatória)</option>
      <option value="multiple" ${group.multiple ? 'selected' : ''}>Múltipla (opcional)</option>
    </select></label>
    <label>Opções, uma por linha<textarea name="choiceOptions" required>${escapeHtml(options)}</textarea></label>
    <small>Para cobrar um adicional, use o formato Nutella | 4,00.</small>
    <button type="button" class="secondary" data-remove-choice>Remover grupo</button>
  </fieldset>`;
}

function readChoiceGroups(form) {
  return [...form.querySelectorAll('.choice-group-editor')].map(group => ({
    name: group.querySelector('[name="choiceName"]').value.trim(),
    multiple: group.querySelector('[name="choiceType"]').value === 'multiple',
    options: group.querySelector('[name="choiceOptions"]').value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
      const [name, amount, ...extra] = line.split('|').map(part => part.trim());
      if (extra.length || (amount !== undefined && !/^\d{1,4}([.,]\d{1,2})?$/.test(amount))) {
        throw new Error('Confira o adicional da opção “' + name + '”. Use o formato 4,00.');
      }
      return { name, cents: amount === undefined ? 0 : Math.round(Number(amount.replace(',', '.')) * 100) };
    })
  }));
}

function showProductEditor(id) {
  const product = products.find(item => item.id === id);
  const dialog = app.querySelector('#product-editor');
  const options = (entries, selected) => [...entries].map(([value, label]) =>
    `<option value="${value}" ${value === selected ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('');
  dialog.innerHTML = `<form id="edit-product" data-product-id="${product?.id ?? ''}" data-current-image="${escapeHtml(product?.image ?? '')}">
    <div class="sheet-heading"><h2 id="product-editor-title">${product ? 'Editar produto' : 'Novo produto'}</h2>
      <button class="secondary" type="button" data-close-editor aria-label="Fechar formulário">×</button></div>
    <label>Nome<input name="name" required maxlength="80" value="${escapeHtml(product?.name ?? '')}"></label>
    <label>Descrição<textarea name="description" maxlength="400">${escapeHtml(product?.description ?? '')}</textarea></label>
    <label>Preço (R$)<input name="price" type="number" min="0.01" max="9999.99" step="0.01" required
      value="${product ? (product.cents / 100).toFixed(2) : ''}" ${id === 'nutella' ? 'readonly' : ''}></label>
    <label>Categoria<select name="category">${options(Object.entries(categories),
      product?.category ?? (stockFilter === 'all' ? 'xis' : stockFilter))}</select></label>
    <div class="editor-photo"><div data-photo-preview>${foodImage(product?.image)}</div>
      <div><label>Foto do produto (opcional)<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></label>
      <small>JPEG, PNG ou WebP, até 2 MB.</small>
      ${product?.image ? '<label class="remove-product-photo"><input name="removePhoto" type="checkbox"> Remover foto atual</label>' : ''}</div></div>
    <label>Ingredientes removíveis, separados por vírgula
      <textarea name="ingredients">${escapeHtml(product ? ingredients(product).join(', ') : '')}</textarea></label>
    <section aria-labelledby="choice-editor-heading">
      <h3 id="choice-editor-heading">Grupos de opções</h3>
      <div data-choice-groups>${product ? productChoiceGroups(product).map(choiceGroupEditor).join('') : ''}</div>
      <button type="button" class="secondary" data-add-choice>+ Adicionar grupo</button>
    </section>
    <p role="status" class="editor-message"></p>
    <button class="primary">Salvar produto</button>
    <div class="product-editor-actions"><button class="secondary" type="button" data-close-editor>Cancelar</button>
      ${product ? `<button class="secondary" type="button" data-delete-product="${product.id}">Excluir produto</button>` : ''}</div></form>`;
  dialog.showModal();
}
function readPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Não foi possível ler a foto.'));
    reader.readAsDataURL(file);
  });
}

async function readCatalog() {
  const data = await api('/api/catalog');
  const nextBestSellers = data.bestSellers ?? [];
  const nextCategories = data.categories ?? defaultCategories;
  const nextArchived = data.archivedCategories ?? [];
  const changed = JSON.stringify([products, bestSellers, categories, [...archivedCategories]]) !==
    JSON.stringify([data.products, nextBestSellers, nextCategories, nextArchived]);
  archivedCategories = new Set(nextArchived);
  products = data.products;
  for (const product of products) knownProducts.set(product.id, product);
  bestSellers = nextBestSellers;
  categories = nextCategories;
  if (!Object.hasOwn(categories, stockFilter)) stockFilter = 'all';
  return { changed, mode: data.mode };
}

let snapshot;
async function refreshAdmin() {
  clearTimeout(timer);
  try {
    const [data] = await Promise.all([api('/api/admin/orders'), readCatalog()]);
    setMode(data.mode);
    document.querySelector('#admin-logout').hidden = !data.authEnabled;
    const addressChanged = adminLanUrl !== (data.adminLanUrl ?? null);
    const current = JSON.stringify([localDay(new Date()), data.orders, data.paymentQueue, data.preparedItems, products, categories, [...archivedCategories], data.adminLanUrl, data.attendantHealth]);
    if (snapshot !== current && !inFlight && !document.querySelector('dialog[open]')) {
      snapshot = current;
      assistantHealth = data.attendantHealth;
      adminOrders = data.orders;
      paymentQueue = data.paymentQueue ?? [];
      checkedItems = new Set(data.preparedItems ?? []);
      adminLanUrl = data.adminLanUrl ?? null;
      if (adminTab !== 'history' || addressChanged) showAdmin();
    }
  } catch {
    message('Não foi possível atualizar a fila. Tentaremos novamente.');
  } finally {
    timer = setTimeout(refreshAdmin, 2000);
  }
}

function updateCustomer(input) {
  customer = input.value;
  if (customer.trim() && input.hasAttribute('aria-invalid')) {
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
    app.querySelector('#customer-error').hidden = true;
  }
}
app.addEventListener('input', event => {
  if (event.target.name === 'customer') updateCustomer(event.target);
  if (manual && ['cpf', 'phone'].includes(event.target.name)) customerContact[event.target.name] = event.target.value;
});
app.addEventListener('submit', event => {
  if (event.target.method === 'dialog') return;
  event.preventDefault();
  const form = event.target;
  if (form.id === 'attendant-test') {
    runAction(event.submitter, async () => {
      const result = await api('/api/admin/whatsapp/reset-conversation', { phone: form.elements.phone.value });
      await refreshWhatsAppPanel();
      message(result.deleted ? 'Conversa reiniciada. Envie uma nova mensagem pelo WhatsApp.' : 'Nenhuma conversa encontrada para esse número.');
    });
    return;
  }
  if (form.id === 'courier-group') {
    runAction(event.submitter, async () => {
      await api('/api/admin/whatsapp', { action: 'group', groupId: form.elements.group.value || null });
      await refreshWhatsAppPanel();
    });
    return;
  }
  if (form.id === 'attendant-response-mode') {
    runAction(event.submitter, async () => {
      const responseMode = form.elements.responseMode.value;
      const state = await api('/api/admin/whatsapp', { action: 'response-mode', responseMode });
      if (adminTab === 'assistant') {
        whatsappPanel = state;
        showAdmin();
      }
      message('Modo de resposta salvo.');
    });
    return;
  }
  if (form.id === 'create-category') {
    const name = new FormData(form).get('name');
    return changeCategory(event.submitter, () => api('/api/admin/categories', { name }));
  }
  if (form.dataset.contactOrder) {
    const values = new FormData(form);
    const status = form.querySelector('[role="status"]');
    runAction(event.submitter, async () => {
      try {
        await api('/api/admin/orders/' + form.dataset.contactOrder + '/contact', {
          cpf: values.get('cpf'), phone: values.get('phone')
        });
        status.textContent = 'Dados salvos.';
      } catch (error) {
        status.textContent = error.message;
      }
    });
    return;
  }
  if (form.id === 'edit-product') {
    const formValues = new FormData(form);
    const id = form.dataset.productId;
    runAction(event.submitter, async () => {
      try {
        const file = form.elements.photo.files[0];
        const photo = file ? await readPhoto(file) : null;
        await api('/api/admin/products' + (id ? '/' + id : ''), {
          name: formValues.get('name'), description: formValues.get('description'),
          cents: Math.round(Number(formValues.get('price')) * 100),
          category: formValues.get('category'),
          image: formValues.has('removePhoto') ? null : undefined,
          photo, choiceGroups: readChoiceGroups(form),
          removableIngredients: formValues.get('ingredients').split(',').map(value => value.trim()).filter(Boolean)
        }, id ? 'PUT' : 'POST');
      } catch (error) {
        form.querySelector('.editor-message').textContent = error.message;
        return;
      }
      form.closest('dialog').close();
    }).then(refreshAdmin);
    return;
  }
  if (form.id === 'customize') {
    const values = new FormData(form);
    const id = form.dataset.productId;
    const chosen = values.getAll('extra');
    const product = products.find(p => p.id === id);
    document.querySelector('#product-options').close();
    addSelectedExtras(values);
    addProduct(id, {
      nutella: chosen.includes('nutella'),
      without: ingredients(product).filter(name => !values.getAll('keep').includes(name)),
      selections: selectedChoices(product, values, 'choice')
    });
    return;
  }
  if (form.id === 'order-upsell') {
    if (event.submitter?.value === 'accept') addSelectedExtras(new FormData(form));
    showStep('pay');
    return;
  }
  const selected = event.submitter?.value;
  if (form.id === 'history-period') {
    const values = new FormData(form);
    const from = values.get('from');
    const to = values.get('to');
    if (from && to && from > to) return message('A data inicial deve ser anterior ou igual à data final.');
    message();
    historyPeriod = { from, to };
    loadHistory();
  } else if (form.id === 'review') {
    customer = customer.trim();
    if (!customer) {
      const input = form.elements.customer;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', 'customer-error');
      form.querySelector('#customer-error').hidden = false;
      input.focus();
      return;
    }
    message();
    if (manual || upsellShown || !showUpsell()) showStep('pay');
  } else if (form.id === 'checkout' && selected) {
    runAction(event.submitter, () => submitCheckout(saved(checkoutKey) || {
      requestId: newRequestId(), customer, dining, method: selected, ...(manual && customerContact),
      items: [...cart].map(([key, quantity]) => ({ ...JSON.parse(key), quantity }))
    }));
  } else if (form.id === 'retry' && selected) {
    runAction(event.submitter, async () => {
      const key = saved(retryKey) || { requestId: newRequestId(), method: selected };
      sessionStorage.setItem(retryKey, JSON.stringify(key));
      try {
        updateOrder(await api('/api/orders/' + order.id + '/retry', key));
      } catch (error) {
        if ([400, 409].includes(error.status)) sessionStorage.removeItem(retryKey);
        throw error;
      }
    });
  }
});
app.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (inFlight) return;
  const productCard = event.target.closest('[data-product]');
  if (productCard) {
    const id = productCard.dataset.product;
    if (!button?.dataset.cardDelta) return chooseProduct(id);
    const variant = cartLines().findLast(line => line.id === id);
    if (variant) {
      changeCart(variant.key, Number(button.dataset.cardDelta));
      menu();
      const card = app.querySelector(`[data-product="${id}"]`);
      (card?.querySelector(`[data-card-delta="${button.dataset.cardDelta}"]`) ?? card?.querySelector('[data-add]'))?.focus({ preventScroll: true });
    }
    return;
  }
  if (!button) return;
  if (button.dataset.whatsappAction) {
    return runAction(button, async () => {
      const action = button.dataset.whatsappAction;
      if (action === 'chatgpt-login') {
        const data = await api('/api/admin/whatsapp/chatgpt', {});
        attendantLoginUrl = data.url;
        showAdmin();
      } else if (action === 'chatgpt-status') {
        attendantChatGPTStatus = await api('/api/admin/whatsapp/chatgpt');
        if (assistantHealth) assistantHealth.chatgpt = attendantChatGPTStatus.connected;
        if (attendantChatGPTStatus.connected) attendantLoginUrl = null;
        showAdmin();
      } else if (action === 'groups') {
        whatsappGroups = await api('/api/admin/whatsapp/groups');
        showAdmin();
      } else {
        await api('/api/admin/whatsapp', { action });
        await refreshWhatsAppPanel();
      }
    });
  }
  if (button.dataset.whatsappOrder) {
    return runAction(button, async () => {
      const action = button.dataset.whatsappOrderAction;
      const body = action === 'decide' ? {
        requestId: button.dataset.requestId, approve: button.dataset.approve === 'true'
      } : {};
      const result = await api('/api/admin/whatsapp/orders/' + button.dataset.whatsappOrder + '/' + action, body);
      if (['courier', 'received', 'decide'].includes(action)) await refreshAdmin();
      else await refreshWhatsAppPanel();
      if (action === 'verify' && !result.paid) message('Pix ainda não confirmado.');
    });
  }
  if (button.dataset.historyArchiveView !== undefined) {
    historyArchived = button.dataset.historyArchiveView === '1';
    historyOrders = null;
    showAdmin();
    return loadHistory();
  }
  if (button.dataset.archiveOrder) {
    await runAction(button, () => api('/api/admin/orders/' + button.dataset.archiveOrder + '/archive', { archived: !historyArchived }));
    return loadHistory();
  }
  if (button.hasAttribute('data-add-choice')) {
    const groups = button.form.querySelector('[data-choice-groups]');
    if (groups.childElementCount >= 12) {
      button.form.querySelector('.editor-message').textContent = 'Cada produto aceita até 12 grupos.';
      return;
    }
    groups.insertAdjacentHTML('beforeend', choiceGroupEditor());
    groups.lastElementChild.querySelector('input').focus();
    return;
  }
  if (button.hasAttribute('data-remove-choice')) {
    const add = button.form.querySelector('[data-add-choice]');
    button.closest('fieldset').remove();
    add.focus();
    return;
  }
  if (button.hasAttribute('data-close-editor')) return button.closest('dialog').close();
  if (button.hasAttribute('data-manage-categories')) return showCategoryEditor();
  if (button.dataset.archiveCategory) {
    const id = button.dataset.archiveCategory;
    return changeCategory(button, () => api('/api/admin/categories/' + id + '/archive', { archived: !archivedCategories.has(id) }));
  }
  if (button.dataset.deleteCategory) {
    const id = button.dataset.deleteCategory;
    if (products.some(product => product.category === id)) {
      button.closest('dialog').querySelector('.editor-message').textContent = 'Mova ou exclua os produtos desta categoria antes de removê-la.';
      return;
    }
    if (!window.confirm(`Excluir a categoria “${categories[id]}”?`)) return;
    return changeCategory(button, () => api('/api/admin/categories/' + id, {}, 'DELETE'));
  }
  if (button.dataset.editProduct) return showProductEditor(button.dataset.editProduct);
  if (button.dataset.deleteProduct) {
    const id = button.dataset.deleteProduct;
    const product = products.find(item => item.id === id);
    if (!product || !window.confirm(`Excluir “${product.name}” do catálogo?`)) return;
    await runAction(button, async () => {
      try {
        await api('/api/admin/products/' + id, {}, 'DELETE');
        button.closest('dialog').close();
      } catch (error) {
        button.closest('form').querySelector('.editor-message').textContent = error.message;
      }
    });
    return refreshAdmin();
  }
  if (button.dataset.historyPreset) {
    historyPreset = button.dataset.historyPreset;
    message();
    if (historyPreset === 'custom') {
      ++historyRequest;
      showAdmin();
      app.querySelector('#history-period input').focus();
      return;
    }
    historyOrders = null;
    showAdmin();
    loadHistory();
    return;
  }
  const { action, status, id, linePlus, lineMinus } = button.dataset;
  if (button.hasAttribute('data-close-sheet')) return document.querySelector('#product-options').close();
  if (button.hasAttribute('data-keyboard-key')) return typeCustomerKey(button.dataset.keyboardKey);
  if (button.dataset.checkItem) {
    const key = button.dataset.checkItem;
    const [orderId, index] = key.split(':');
    await runAction(button, async () => {
      const { checked } = await api(`/api/admin/orders/${orderId}/items/${index}`, { checked: !checkedItems.has(key) });
      if (checked) checkedItems.add(key);
      else checkedItems.delete(key);
      button.setAttribute('aria-pressed', String(checked));
    });
    return refreshAdmin();
  }
  if (button.dataset.category) {
    category = button.dataset.category;
    menu();
    window.scrollTo(0, 0);
    app.querySelector(`.kiosk-sidebar [data-category="${category}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (button.dataset.adminTab) {
    if (button.dataset.adminTab === 'history' && adminTab !== 'history') {
      historyPreset = 'today';
      historyArchived = false;
      historyOrders = null;
    }
    adminTab = button.dataset.adminTab;
    adminPage = 0;
    showAdmin();
    if (adminTab === 'history') loadHistory();
    if (adminTab === 'assistant') refreshWhatsAppPanel().catch(error => message(error.message));
    return app.querySelector(`[data-admin-tab="${adminTab}"]`)?.focus();
  }
  if (button.dataset.manual) {
    const modal = document.querySelector('#manual-order');
    const id = button.dataset.manual;
    const params = new URLSearchParams({ novo: '', sessao: newRequestId() });
    if (id !== 'new') params.set('pedido', id);
    modal.querySelector('iframe').src = '/admin?' + params;
    modal.showModal();
    return;
  }
  if (button.dataset.page) {
    adminPage += Number(button.dataset.page);
    return showAdmin();
  }
  if (button.dataset.details) return showOrderDetails(button.dataset.details);
  if (button.dataset.dining) {
    dining = button.dataset.dining;
    return showStep('menu');
  }
  if (button.dataset.step) return showStep(button.dataset.step);
  if (linePlus || lineMinus) {
    const key = linePlus || lineMinus;
    changeCart(key, linePlus ? 1 : -1);
    showBasket();
    const direction = linePlus ? 'linePlus' : 'lineMinus';
    const replacement = [...app.querySelectorAll('.stepper button')].find(control => control.dataset[direction] === key);
    (replacement ?? app.querySelector('[data-step="menu"]'))?.focus({ preventScroll: true });
    return;
  }
  if (action === 'new') {
    return resetOrder();
  }
  if (action === 'simulate' || action === 'cancel') {
    return runAction(button, async () => {
      updateOrder(await api('/api/orders/' + order.id + '/' + action, { status }));
    });
  }
  if (id && admin) {
    await runAction(button, () => api('/api/orders/' + id + '/prepare', { status: 'delivered' }));
    await refreshAdmin();
  }
});
document.addEventListener('pointerdown', schedulePaymentReset);
document.addEventListener('keydown', schedulePaymentReset);
function backdropDialog(event) {
  const dialog = event.target;
  if (!(dialog instanceof HTMLDialogElement) || !dialog.open) return null;
  const { left, top, right, bottom } = dialog.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom
    ? dialog : null;
}
let pressedBackdrop = null;
document.addEventListener('pointerdown', event => { pressedBackdrop = backdropDialog(event); });
document.addEventListener('click', event => {
  const dialog = backdropDialog(event);
  if (dialog && dialog === pressedBackdrop) dialog.close();
  pressedBackdrop = null;
});
document.addEventListener('click', event => {
  if (admin || manual || step !== 'welcome' || !app.querySelector('.welcome')) return;
  event.preventDefault();
  showStep('dining');
});

function showKeyboard() {
  const keyboard = app.querySelector('.name-keyboard');
  if (!keyboard || !keyboard.hidden) return;
  const rows = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
  keyboard.innerHTML = rows.map(row => `<div>${[...row].map(key =>
    `<button type="button" data-keyboard-key="${key}">${key}</button>`).join('')}</div>`).join('') +
    '<div><button type="button" data-keyboard-key=" ">Espaço</button><button type="button" data-keyboard-key="done">Concluir</button><button type="button" data-keyboard-key="erase" aria-label="Apagar caractere">⌫</button></div>';
  keyboard.hidden = false;
}
app.addEventListener('focusin', event => { if (event.target.id === 'customer') showKeyboard(); });
app.addEventListener('keydown', event => {
  if (manual || event.target.id !== 'customer' || event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key === 'Backspace' ? 'erase' : /^[a-z ]$/i.test(event.key) ? event.key : null;
  if (!key) return;
  event.preventDefault();
  typeCustomerKey(key);
});
app.addEventListener('pointerdown', event => {
  if (event.target.closest('[data-keyboard-key]')) event.preventDefault();
});
function typeCustomerKey(key) {
  const input = app.querySelector('#customer');
  const keyboard = app.querySelector('.name-keyboard');
  if (key === 'done') {
    keyboard.hidden = true;
    return app.querySelector('#review button.primary').focus();
  }
  const start = input.selectionStart;
  const end = input.selectionEnd;
  if (key === 'erase') input.setRangeText('', start === end ? Math.max(0, start - 1) : start, end, 'end');
  else if (input.value.length - (end - start) < input.maxLength) input.setRangeText(key, start, end, 'end');
  updateCustomer(input);
}

app.addEventListener('change', async event => {
  const input = event.target;
  if (input.form?.id === 'edit-product' && ['photo', 'removePhoto'].includes(input.name)) {
    const form = input.form;
    const fileInput = form.elements.photo;
    const preview = form.querySelector('[data-photo-preview]');
    fileInput.setCustomValidity('');
    const remove = form.elements.removePhoto;
    if (input === remove && remove.checked) fileInput.value = '';
    if (input === fileInput && fileInput.files.length && remove) remove.checked = false;
    preview.innerHTML = foodImage(remove?.checked ? null : form.dataset.currentImage);
    const file = fileInput.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      fileInput.setCustomValidity('Escolha uma foto JPEG, PNG ou WebP de até 2 MB.');
      fileInput.reportValidity();
      return;
    }
    try {
      const photo = await readPhoto(file);
      if (fileInput.files[0] !== file) return;
      const image = document.createElement('img');
      image.alt = 'Prévia da nova foto';
      image.src = photo;
      preview.replaceChildren(image);
    } catch (error) {
      if (fileInput.files[0] === file) form.querySelector('.editor-message').textContent = error.message;
    }
    return;
  }
  if (input.name === 'extra') {
    for (const fields of input.form.querySelectorAll('[data-extra-choices]')) {
      if (fields.dataset.extraChoices === input.value) fields.disabled = fields.hidden = !input.checked;
    }
    return;
  }
  if (input.id === 'stock-category') {
    stockFilter = input.value;
    showAdmin();
    document.querySelector('#stock-category')?.focus();
  }
  if (!input.dataset.stock) return;
  const available = input.checked;
  const id = input.dataset.stock;
  if (inFlight) {
    input.checked = !available;
    return;
  }
  await runAction(input, async () => {
    try {
      await api('/api/admin/products/' + id, { available });
      products.find(product => product.id === id).available = available;
    } catch (error) {
      input.checked = !available;
      throw error;
    }
  });
});

if (admin) {
  document.body.classList.add('store-admin');
  setInterval(updateClocks, 1000);
  setInterval(() => {
    if (adminTab === 'assistant' && !inFlight && !app.querySelector('#courier-group :focus, #attendant-test :focus, #attendant-response-mode :focus')) {
      refreshWhatsAppPanel().catch(() => {});
    }
  }, 3000);
  document.querySelector('#manual-order').addEventListener('close', event => {
    event.target.querySelector('iframe').removeAttribute('src');
    refreshAdmin();
    if (adminTab === 'history') loadHistory();
  });
  const fontControls = document.querySelector('#admin-font-controls');
  const smaller = fontControls.querySelector('[data-font-step="-1"]');
  const larger = fontControls.querySelector('[data-font-step="1"]');
  const maxFontLevel = 4;
  let fontLevel = Math.min(maxFontLevel, Math.max(0, parseInt(localStorage.getItem('fof-admin-font'), 10) || 0));
  function updateFont() {
    document.documentElement.dataset.adminFont = fontLevel;
    smaller.disabled = fontLevel === 0;
    larger.disabled = fontLevel === maxFontLevel;
  }
  updateFont();
  fontControls.hidden = false;
  fontControls.addEventListener('click', event => {
    const button = event.target.closest('[data-font-step]');
    if (!button) return;
    fontLevel = Math.min(maxFontLevel, Math.max(0, fontLevel + Number(button.dataset.fontStep)));
    localStorage.setItem('fof-admin-font', String(fontLevel));
    updateFont();
    if (button.disabled) (button === larger ? smaller : larger).focus();
    if (adminTab !== 'stock' && !document.querySelector('dialog[open]')) showAdmin();
  });
  window.addEventListener('resize', () => {
    if (adminTab !== 'stock' && !document.querySelector('dialog[open]')) showAdmin();
  });
  await refreshAdmin();
} else {
  document.body.classList.add('customer-kiosk');
  window.addEventListener('resize', () => fitSidebar(app.querySelector('.kiosk-sidebar')));
  const activeTouches = new Set();
  let lastTouchEnd = -Infinity;
  if (manual) {
    if (window.parent !== window) document.body.classList.add('manual-embedded');
  } else {
    document.body.classList.add('touch-kiosk');
    app.addEventListener('pointerdown', event => {
      if (event.pointerType === 'touch') activeTouches.add(event.pointerId);
    });
    const endTouch = event => {
      if (activeTouches.delete(event.pointerId)) lastTouchEnd = performance.now();
    };
    window.addEventListener('pointerup', endTouch, true);
    window.addEventListener('pointercancel', endTouch, true);
    app.addEventListener('contextmenu', event => {
      if (!event.target.closest('input, textarea, [contenteditable="true"]')) event.preventDefault();
    });
    app.addEventListener('dragstart', event => {
      if (event.target instanceof HTMLImageElement) event.preventDefault();
    });
  }
  try {
    const data = await readCatalog();
    setMode(data.mode);
    showStep(manual ? 'dining' : 'welcome');
    const id = (manual && new URLSearchParams(location.search).get('pedido')) || sessionStorage.getItem(draftKey);
    if (id) updateOrder(await api('/api/orders/' + id));
    else if (saved(checkoutKey)) await submitCheckout(saved(checkoutKey));
  } catch (error) {
    message(error.message || 'Não foi possível abrir o totem.');
  }
  const canRefreshCatalog = () => !order && !inFlight && !activeTouches.size &&
    performance.now() - lastTouchEnd > 350 &&
    !app.querySelector('dialog[open], .name-keyboard:not([hidden])') && ['menu', 'review', 'pay'].includes(step);
  let catalogNeedsRender = false;
  setInterval(async () => {
    if (!canRefreshCatalog()) return;
    try {
      const { changed } = await readCatalog();
      catalogNeedsRender ||= changed;
      if (catalogNeedsRender && canRefreshCatalog()) {
        catalogNeedsRender = false;
        if (step === 'menu') menu();
        if (['review', 'pay'].includes(step)) showBasket();
      }
    } catch {
      // Checkout still checks current availability on the server.
    }
  }, 3000);
}
