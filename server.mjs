import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { methods, mercadoPago, ProviderError } from './payments.mjs';
import { products as defaultProducts, categories, priceCart, isDonut, ingredients, resolveChoices, legacySelections,
  productChoiceGroups, customizationLabel } from './public/catalog.mjs';
import { renderWhatsAppMenu } from './whatsapp-menu.mjs';
import { createWhatsAppConnection } from './whatsapp.mjs';
import { createAttendantCodex } from './attendant-codex.mjs';
import { createAttendant } from './whatsapp-attendant.mjs';

const mode = process.env.PAYMENT_MODE || 'mock';
const bindHost = process.env.HOST || '127.0.0.1';
const lanAddress = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/;
function adminLanUrl(socket) {
  if (bindHost === '127.0.0.1') return null;
  const address = socket.localAddress?.replace(/^::ffff:/, '');
  const interfaces = Object.entries(networkInterfaces()).sort(([a], [b]) =>
    Number(/wi-?fi|wlan/i.test(b)) - Number(/wi-?fi|wlan/i.test(a)));
  const candidate = address && lanAddress.test(address) ? address : interfaces
    .filter(([name]) => !/virtual|vethernet|wsl|docker|loopback/i.test(name))
    .flatMap(([, entries]) => entries ?? [])
    .find(entry => entry.family === 'IPv4' && !entry.internal && lanAddress.test(entry.address))?.address;
  return candidate ? `http://${candidate}:${socket.localPort}/admin` : null;
}
const adminPassword = process.env.ADMIN_PASSWORD || '';
if (bindHost !== '127.0.0.1' && adminPassword.length < 12) {
  throw new Error('Configure ADMIN_PASSWORD com pelo menos 12 caracteres antes de habilitar a rede local.');
}
const passwordHash = value => createHash('sha256').update(value).digest();
const configuredPassword = passwordHash(adminPassword);
const integrationKey = process.env.ORDER_API_KEY || '';
const integrationKeyHash = /^[a-f0-9]{64}$/.test(integrationKey) ? passwordHash(integrationKey) : null;
const adminSessions = new Map();
const loginAttempts = new Map();
const sessionSeconds = 8 * 60 * 60;
const sessionCookie = 'fof_admin';
function adminSession(req) {
  const token = (req.headers.cookie ?? '').match(/(?:^|;\s*)fof_admin=([a-f0-9]{64})(?:;|$)/)?.[1];
  return { token, valid: token && adminSessions.get(token) > Date.now() };
}
function cleanAuthState() {
  const now = Date.now();
  for (const [token, expiry] of adminSessions) if (expiry <= now) adminSessions.delete(token);
  for (const [ip, entry] of loginAttempts) if (entry.until <= now) loginAttempts.delete(ip);
}
function loginPage(res, status = 200, message = '') {
  return res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"
  }).end(`<!doctype html><html lang="pt-BR"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Painel Fof Donuts</title>
    <link rel="stylesheet" href="/styles.css"><main><section class="stage"><h1>Painel da loja</h1>
    ${message ? `<p role="alert">${message}</p>` : ''}
    <form method="post" action="/admin/login"><label for="password">Senha do painel</label>
    <input id="password" type="password" name="password" autocomplete="current-password" maxlength="128" required autofocus>
    <button class="primary">Entrar</button></form></section></main></html>`);
}
async function login(req, res, ip) {
  cleanAuthState();
  if (!adminPassword) return res.writeHead(303, { Location: '/admin' }).end();
  const entry = loginAttempts.get(ip) ?? { count: 0, until: Date.now() + 60_000 };
  if (entry.count >= 5) return loginPage(res, 429, 'Muitas tentativas. Aguarde um minuto.');
  const origin = req.headers.origin;
  if (origin && origin !== 'http://' + req.headers.host) return loginPage(res, 403);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024) return loginPage(res, 413);
    chunks.push(chunk);
  }
  const password = new URLSearchParams(Buffer.concat(chunks).toString()).get('password') ?? '';
  if (!timingSafeEqual(configuredPassword, passwordHash(password))) {
    loginAttempts.set(ip, { ...entry, count: entry.count + 1 });
    return loginPage(res, 401, 'Senha incorreta.');
  }
  loginAttempts.delete(ip);
  const token = randomBytes(32).toString('hex');
  adminSessions.set(token, Date.now() + sessionSeconds * 1000);
  return res.writeHead(303, {
    Location: '/admin', 'Cache-Control': 'no-store',
    'Set-Cookie': `${sessionCookie}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionSeconds}`
  }).end();
}
const production = mode === 'production';
const terminal = production ? process.env.MP_PRODUCTION_TERMINAL_ID :
  process.env.MP_TERMINAL_ID || 'NEWLAND_N950__SBX0000001';
if (!['mock', 'sandbox', 'production'].includes(mode)) throw new Error('Use PAYMENT_MODE=mock, sandbox ou production.');
if (mode === 'sandbox' && !/^[A-Z0-9_]+__SBX0000001$/.test(terminal)) {
  throw new Error('Esta versão usa apenas o terminal virtual do Mercado Pago.');
}
const accessToken = production ? process.env.MP_PRODUCTION_ACCESS_TOKEN : process.env.MP_ACCESS_TOKEN;
if (production && (!accessToken?.trim() || accessToken === process.env.MP_ACCESS_TOKEN)) {
  throw new Error('Configure MP_PRODUCTION_ACCESS_TOKEN com a credencial de produção.');
}
if (production && (!/^[A-Z0-9_]+__[A-Z0-9-]+$/i.test(terminal ?? '') || /__SBX/i.test(terminal))) {
  throw new Error('Configure MP_PRODUCTION_TERMINAL_ID com o ID da Point física.');
}
const provider = mode === 'mock' ? null : mercadoPago(accessToken, logPayment);

mkdirSync('data', { recursive: true });
let logUnavailable = false;
function logPayment(event, attempt, fields = {}) {
  const entry = {
    timestamp: new Date().toISOString(), event, orderId: attempt.order_id,
    attemptId: attempt.id, providerOrderId: attempt.provider_id ?? undefined,
    paymentMethod: attempt.method, ...fields
  };
  const line = JSON.stringify(entry);
  try {
    appendFileSync('data/' + mode + '-payments.jsonl', line + '\n');
    logUnavailable = false;
  } catch {
    if (!logUnavailable) console.warn('Registro de pagamentos indisponível em disco. Usando stderr.');
    logUnavailable = true;
    console.warn(line);
  }
}
const db = new DatabaseSync('data/' + mode + '.sqlite');
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, customer TEXT NOT NULL, items TEXT NOT NULL, cents INTEGER NOT NULL,
    preparation TEXT CHECK (preparation IN ('preparing', 'ready', 'delivered')),
    created_at INTEGER NOT NULL, dining TEXT CHECK (dining IN ('here', 'takeaway'))
  );
  CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), request_id TEXT NOT NULL UNIQUE,
    method TEXT NOT NULL, status TEXT NOT NULL, provider_id TEXT UNIQUE, provider_status TEXT,
    next_at INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
    cancel_key TEXT, cancel_requested INTEGER NOT NULL DEFAULT 0, simulation TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_open_payment ON attempts ((1))
    WHERE status IN ('pending', 'canceling', 'review');
  CREATE TABLE IF NOT EXISTS unavailable_products (id TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS whatsapp_orders (
    id TEXT PRIMARY KEY, customer TEXT NOT NULL, items TEXT NOT NULL, cents INTEGER NOT NULL,
    fulfillment TEXT NOT NULL, address TEXT, email TEXT, created_at INTEGER NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'pickup',
    provider_id TEXT UNIQUE, pix_code TEXT, paid_at INTEGER, confirmed_at INTEGER, courier_sent_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS product_changes (id TEXT PRIMARY KEY, product TEXT);
  CREATE TABLE IF NOT EXISTS archived_categories (id TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS category_changes (id TEXT PRIMARY KEY, name TEXT);
  CREATE TABLE IF NOT EXISTS product_photos (id TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL);
  CREATE TABLE IF NOT EXISTS prepared_items (
    order_id TEXT NOT NULL REFERENCES orders(id), item_index INTEGER NOT NULL,
    PRIMARY KEY (order_id, item_index)
  );
`);
if (!db.prepare('PRAGMA table_info(whatsapp_orders)').all().some(column => column.name === 'payment_method')) {
  db.exec(`BEGIN IMMEDIATE;
    ALTER TABLE whatsapp_orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'pickup';
    UPDATE whatsapp_orders SET payment_method='pix' WHERE email IS NOT NULL;
    COMMIT;`);
}
const codexAttendant = createAttendantCodex();
const attendant = createAttendant({ db, codex: codexAttendant, async localApi(path, body) {
  const response = await fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/integration' + path, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(12000),
    headers: { Authorization: 'Bearer ' + integrationKey, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (!response.ok) {
    throw new HttpError(response.status, 'Falha na API de pedidos.');
  }
  return path.endsWith('.png') ? Buffer.from(await response.arrayBuffer()) : response.json();
} });
const whatsapp = createWhatsAppConnection(db, message => attendant.reply(message));
const readPreference = key => db.prepare('SELECT value FROM attendant_settings WHERE key=?').get(key)?.value;
const savePreference = (key, on) => db.prepare('INSERT OR REPLACE INTO attendant_settings VALUES (?, ?)').run(key, on ? '1' : '0');
let codexConnected = false;
let checkingAttendant = false;
function attendantHealth() {
  return { whatsapp: whatsapp.connectionStatus, codex: codexConnected, active: attendant.active };
}
async function restoreAttendant() {
  if (checkingAttendant) return;
  checkingAttendant = true;
  try {
    const wantsReplies = readPreference('auto_replies') !== '0';
    const wantsWhatsApp = readPreference('auto_whatsapp') !== '0';
    if (wantsReplies && whatsapp.hasSavedSession) {
      codexConnected = (await codexAttendant.status()).connected;
    }
    attendant.setActive(wantsReplies && wantsWhatsApp && whatsapp.connectionStatus === 'connected' &&
      codexConnected && !!integrationKeyHash && whatsappPixConfigured);
  } catch {
    codexConnected = false;
    attendant.setActive(false);
  } finally {
    checkingAttendant = false;
  }
}
if (!db.prepare('PRAGMA table_info(orders)').all().some(column => column.name === 'dining')) {
  db.exec("ALTER TABLE orders ADD COLUMN dining TEXT CHECK (dining IN ('here', 'takeaway'))");
}
const orderColumns = db.prepare('PRAGMA table_info(orders)').all();
for (const column of ['paid_at', 'delivered_at', 'archived_at', 'preparing_at']) {
  if (!orderColumns.some(field => field.name === column)) db.exec('ALTER TABLE orders ADD COLUMN ' + column + ' INTEGER');
}
if (!orderColumns.some(field => field.name === 'source')) {
  db.exec("ALTER TABLE orders ADD COLUMN source TEXT CHECK (source IN ('manual', 'kiosk'))");
}
for (const column of ['customer_cpf', 'customer_phone']) {
  if (!orderColumns.some(field => field.name === column)) db.exec('ALTER TABLE orders ADD COLUMN ' + column + ' TEXT');
}

const latest = id => db.prepare('SELECT * FROM attempts WHERE order_id=? ORDER BY rowid DESC LIMIT 1').get(id);
const findOrder = id => db.prepare('SELECT * FROM orders WHERE id=?').get(id);
const pending = () => db.prepare("SELECT * FROM attempts WHERE status IN ('pending','canceling') ORDER BY next_at LIMIT 1").get();
const unavailable = id => db.prepare('SELECT 1 FROM unavailable_products WHERE id=?').get(id);
const productImages = new Set(defaultProducts.map(product => product.image));
const maxPhotoBytes = 2 * 1024 * 1024;
const photoIdPattern = /^upload-[0-9a-f-]{36}$/;
function decodeProductPhoto(value) {
  const match = typeof value === 'string' && value.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  requireInput(match, 'Escolha uma foto JPEG, PNG ou WebP.');
  const [, mime, encoded] = match;
  const bytes = Buffer.from(encoded, 'base64');
  requireInput(bytes.length <= maxPhotoBytes, 'A foto deve ter até 2 MB.', 413);
  const signature = mime === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
    : mime === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  requireInput(signature && bytes.toString('base64') === encoded, 'Arquivo de imagem inválido.');
  return { id: 'upload-' + randomUUID(), mime, bytes };
}
function currentProducts() {
  const products = new Map(defaultProducts.map(product => [product.id, product]));
  for (const row of db.prepare('SELECT id, product FROM product_changes ORDER BY rowid').all()) {
    if (row.product === null) products.delete(row.id);
    else {
      const product = JSON.parse(row.product);
      if (row.id !== 'teste' && product.category !== 'test') products.set(row.id, product);
    }
  }
  return products;
}
function currentCategories() {
  const result = new Map(Object.entries(categories));
  for (const row of db.prepare('SELECT id, name FROM category_changes ORDER BY rowid').all()) {
    if (row.name === null) result.delete(row.id);
    else result.set(row.id, row.name);
  }
  return result;
}
function archivedCategories() {
  return new Set(db.prepare('SELECT id FROM archived_categories').all().map(row => row.id));
}
function checkAvailability(lines) {
  const catalog = currentProducts();
  const archived = archivedCategories();
  const missing = lines.filter(line => !catalog.has(line.id) || archived.has(catalog.get(line.id)?.category) || unavailable(line.id) ||
    (line.nutella && (!catalog.has('nutella') || archived.has(catalog.get('nutella')?.category) || unavailable('nutella'))));
  requireInput(!missing.length, 'Indisponível no momento: ' + missing.map(line => line.name).join(', '), 409);
}
const publicOrder = row => {
  const attempt = latest(row.id);
  return {
    id: row.id, customer: row.customer, dining: row.dining, items: JSON.parse(row.items), cents: row.cents,
    createdAt: row.created_at,
    source: row.source ?? (attempt.method === 'cash' ? 'manual' : null),
    preparingAt: row.preparing_at ?? (row.preparation
      ? db.prepare('SELECT confirmed_at FROM whatsapp_orders WHERE id=?').get(row.id)?.confirmed_at ??
        row.paid_at ?? Math.max(row.created_at, attempt.next_at - 3000) : null),
    paidAt: row.paid_at ?? (attempt.status === 'paid' ? Math.max(row.created_at, attempt.next_at - 3000) : null),
    deliveredAt: row.delivered_at,
    preparation: row.preparation, payment: { requestId: attempt.request_id, method: attempt.method, status: attempt.status,
      terminalStatus: attempt.provider_status, canSimulate: !production && !!attempt.provider_id && attempt.status === 'pending' }
  };
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function requireInput(condition, message, status = 400) {
  if (!condition) throw new HttpError(status, message);
}
const uuid = x => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x);
const isMethod = value => Object.hasOwn(methods, value);
function addAttempt(orderId, requestId, method) {
  const timestamp = Date.now();
  db.prepare(`INSERT INTO attempts (id, order_id, request_id, method, status, next_at, created_at)
    VALUES (?, ?, ?, ?, 'queued', ?, ?)`).run(randomUUID(), orderId, requestId, method, timestamp, timestamp);
}

function checkout({ requestId, customer, items, method, dining = null, cpf = '', phone = '' }, manual = false) {
  const cash = manual && method === 'cash';
  requireInput(uuid(requestId) && (isMethod(method) || cash), 'Confira a forma de pagamento.');
  const previous = db.prepare('SELECT order_id FROM attempts WHERE request_id=?').get(requestId);
  if (previous) return publicOrder(findOrder(previous.order_id));
  const contact = manual ? validateContact(cpf, phone) : { cpf: null, phone: null };
  requireInput(dining === null || dining === 'here' || dining === 'takeaway', 'Confira onde vai consumir.');
  const name = typeof customer === 'string' ? customer.trim().replace(/\s+/g, ' ') : '';
  requireInput(name.length > 0 && name.length <= 60, 'Informe um nome de até 60 caracteres.');
  const { lines, total } = pricedItems(items);
  db.exec('BEGIN IMMEDIATE');
  try {
    checkAvailability(lines);
    db.prepare(`INSERT INTO orders (id, customer, items, cents, created_at, dining, source, customer_cpf, customer_phone)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(requestId, name, JSON.stringify(lines), total, Date.now(), dining, manual ? 'manual' : 'kiosk', contact.cpf, contact.phone);
    if (cash) {
      const now = Date.now();
      db.prepare("INSERT INTO attempts (id, order_id, request_id, method, status, next_at, created_at) VALUES (?, ?, ?, 'cash', 'paid', ?, ?)")
        .run(randomUUID(), requestId, requestId, now, now);
      db.prepare("UPDATE orders SET preparation='preparing', paid_at=?, preparing_at=? WHERE id=?").run(now, now, requestId);
    } else addAttempt(requestId, requestId, method);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  logPayment(cash ? 'cash_received' : 'attempt_queued', latest(requestId));
  schedule();
  return publicOrder(findOrder(requestId));
}
function pricedItems(items) {
  requireInput(Array.isArray(items) && items.length > 0 && items.length <= 60, 'Confira o carrinho.');
  const used = new Set();
  const products = currentProducts();
  const lines = items.map(line => {
    const product = products.get(line?.id);
    requireInput(product && Number.isInteger(line.quantity) &&
      line.quantity >= 1 && line.quantity <= 20, 'Produto ou quantidade inválida.');
    const { nutella = false, without = [] } = line;
    const options = ingredients(product);
    const selections = line.selections ?? (product.choiceGroups?.length ? null : legacySelections(product, line));
    const choices = resolveChoices(product, selections);
    requireInput(typeof nutella === 'boolean' && (!nutella || isDonut(product)) &&
      Array.isArray(without) && without.every(value => options.includes(value)) && choices,
      'Confira as opções dos produtos.');
    const removed = options.filter(value => without.includes(value));
    const key = JSON.stringify([product.id, nutella, removed, choices]);
    requireInput(!used.has(key), 'Produto repetido no carrinho.');
    used.add(key);
    return { ...product, quantity: line.quantity, nutella, without: removed, choices };
  });
  const { total, issue } = priceCart(lines);
  requireInput(!issue, issue);
  return { lines, total };
}
const whatsappOrder = id => db.prepare('SELECT * FROM whatsapp_orders WHERE id=?').get(id);
const whatsappDeliveryFee = 1000;
const whatsappPixToken = production ? process.env.MP_WHATSAPP_PIX_ACCESS_TOKEN
  : mode === 'sandbox' ? process.env.MP_WHATSAPP_PIX_TEST_ACCESS_TOKEN : null;
const whatsappQrPos = production ? process.env.MP_WHATSAPP_QR_POS_ID
  : mode === 'sandbox' ? process.env.MP_WHATSAPP_QR_TEST_POS_ID : null;
const whatsappPixConfigured = !!(whatsappPixToken && whatsappQrPos);
const courierSending = new Set();

async function onlinePix(path, options = {}) {
  requireInput(whatsappPixToken, 'Configure a credencial do Pix do WhatsApp.', 503);
  let response;
  try {
    response = await fetch('https://api.mercadopago.com/v1/orders' + path, {
      ...options, signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + whatsappPixToken, 'Content-Type': 'application/json', ...options.headers }
    });
  } catch {
    throw new HttpError(502, 'O Mercado Pago não respondeu. Repita com o mesmo requestId.');
  }
  requireInput(response.ok, 'O Mercado Pago retornou HTTP ' + response.status + ' no Pix do WhatsApp.', response.status === 429 ? 429 : 502);
  return response.json();
}
function whatsappOrderView(row) {
  return {
    id: row.id, customer: row.customer, items: JSON.parse(row.items), cents: row.cents,
    fulfillment: row.fulfillment, address: row.address, paid: !!row.paid_at,
    paymentMethod: row.payment_method, confirmed: !!row.confirmed_at, pixCode: row.pix_code,
    pixExpired: row.pixExpired === true
  };
}
async function registerWhatsAppOrder(body) {
  const { requestId, customer, items, fulfillment, paymentMethod, address } = body;
  requireInput(uuid(requestId), 'Informe um requestId válido.');
  let row = whatsappOrder(requestId);
  if (!row) {
    requireInput(typeof customer === 'string' && customer.trim().length > 0 && customer.trim().length <= 60,
      'Informe o nome do cliente.');
    requireInput(['pickup', 'delivery'].includes(fulfillment) && ['pix', 'pickup'].includes(paymentMethod) &&
      (fulfillment !== 'delivery' || paymentMethod === 'pix'), 'Tele-entrega aceita apenas Pix.');
    requireInput(fulfillment !== 'delivery' || (typeof address === 'string' && address.trim().length <= 240 &&
      /farroupilha/i.test(address)), 'Informe o endereço completo de Farroupilha.');
    if (paymentMethod === 'pix') requireInput(whatsappPixConfigured, 'Configure a credencial e o caixa do QR dinâmico do WhatsApp.', 503);
    const { lines, total } = pricedItems(items);
    checkAvailability(lines);
    const cents = total + (fulfillment === 'delivery' ? whatsappDeliveryFee : 0);
    requireInput(body.expectedCents === undefined || body.expectedCents === cents, 'O total mudou. Revise o pedido.', 409);
    db.prepare(`INSERT INTO whatsapp_orders (id, customer, items, cents, fulfillment, address, payment_method, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(requestId, customer.trim(), JSON.stringify(lines),
      cents, fulfillment,
      fulfillment === 'delivery' ? address.trim() : null, paymentMethod, Date.now());
    row = whatsappOrder(requestId);
  }
  if (row.payment_method === 'pix' && !row.provider_id) {
    requireInput(whatsappPixConfigured, 'Configure a credencial e o caixa do QR dinâmico do WhatsApp.', 503);
    requireInput(!row.email, 'Este pedido antigo precisa ser conferido pela loja antes de emitir outro Pix.', 503);
    const amount = (row.cents / 100).toFixed(2);
    const providerOrder = await onlinePix('', {
      method: 'POST', headers: { 'X-Idempotency-Key': row.id },
      body: JSON.stringify({
        type: 'qr', total_amount: amount, external_reference: row.id, expiration_time: 'PT30M',
        config: { qr: { external_pos_id: whatsappQrPos, mode: 'dynamic' } },
        transactions: { payments: [{ amount }] }
      })
    });
    const qr = providerOrder.type_response?.qr_data;
    requireInput(typeof providerOrder.id === 'string' && providerOrder.external_reference === row.id,
      'O Mercado Pago não retornou uma ordem correspondente ao pedido.', 502);
    const pix = typeof qr === 'string' && /^000201/i.test(qr) && /0014br\.gov\.bcb\.pix/i.test(qr) ? qr : null;
    db.prepare('UPDATE whatsapp_orders SET provider_id=?, pix_code=? WHERE id=?').run(providerOrder.id, pix, row.id);
    row = whatsappOrder(row.id);
  }
  requireInput(row.payment_method !== 'pix' || row.pix_code, 'O Mercado Pago não retornou um Pix Copia e Cola compatível.', 502);
  if (row.payment_method === 'pickup') await confirmWhatsAppOrder(row, 'unpaid_pickup');
  return whatsappOrderView(whatsappOrder(row.id));
}
async function verifyWhatsAppPix(row) {
  if (row.payment_method !== 'pix' || !row.provider_id || row.paid_at) return row;
  const order = await onlinePix('/' + encodeURIComponent(row.provider_id));
  if (order.id === row.provider_id && order.external_reference === row.id && order.status === 'expired') {
    return { ...row, pixExpired: true };
  }
  const payment = order.transactions?.payments?.[0];
  if (order.id === row.provider_id && order.external_reference === row.id && order.status === 'processed' &&
      payment?.status === 'processed' && payment.status_detail === 'accredited' &&
      payment.payment_method?.id === 'pix' && Number(payment.amount) === row.cents / 100 &&
      Number(payment.paid_amount ?? payment.amount) === row.cents / 100) {
    db.prepare('UPDATE whatsapp_orders SET paid_at=? WHERE id=? AND paid_at IS NULL').run(Date.now(), row.id);
    const paid = whatsappOrder(row.id);
    await confirmWhatsAppOrder(paid);
    return whatsappOrder(row.id);
  }
  return row;
}
let checkingWhatsAppPix = false;
let lastWhatsAppPixRow = 0;
setInterval(async () => {
  if (!whatsappPixToken || checkingWhatsAppPix) return;
  checkingWhatsAppPix = true;
  try {
    const pending = db.prepare(`SELECT rowid, * FROM whatsapp_orders
      WHERE rowid > ? AND payment_method='pix' AND provider_id IS NOT NULL AND confirmed_at IS NULL
        AND (paid_at IS NOT NULL OR created_at >= ?)
      ORDER BY rowid LIMIT 5`).all(lastWhatsAppPixRow, Date.now() - 35 * 60_000);
    if (!pending.length) lastWhatsAppPixRow = 0;
    for (const row of pending) {
      lastWhatsAppPixRow = row.rowid;
      if (row.paid_at) await confirmWhatsAppOrder(row);
      else await verifyWhatsAppPix(row);
    }
  } catch (error) {
    console.warn('Consulta do Pix WhatsApp:', error.status ?? error.name);
  } finally {
    checkingWhatsAppPix = false;
  }
}, 30000).unref();
async function switchWhatsAppToPickup(row) {
  if (row.payment_method === 'pickup') {
    await confirmWhatsAppOrder(row, 'unpaid_pickup');
    return whatsappOrderView(whatsappOrder(row.id));
  }
  requireInput(!row.confirmed_at && !row.paid_at, 'Só pedidos ainda não pagos permitem essa alteração.', 409);
  requireInput(row.provider_id && !(await verifyWhatsAppPix(row)).paid_at,
    'O pedido já foi pago ou ainda não possui Pix ativo.', 409);
  const result = await onlinePix('/' + encodeURIComponent(row.provider_id) + '/cancel', {
    method: 'POST', headers: { 'X-Idempotency-Key': 'pickup-' + row.id }
  });
  requireInput(result.id === row.provider_id && result.status === 'canceled', 'O cancelamento do Pix ainda não foi confirmado.', 409);
  const updated = db.prepare(`UPDATE whatsapp_orders SET payment_method='pickup', email=NULL, pix_code=NULL,
    fulfillment='pickup', address=NULL, cents=cents-? WHERE id=? AND payment_method='pix' AND paid_at IS NULL AND confirmed_at IS NULL`)
    .run(row.fulfillment === 'delivery' ? whatsappDeliveryFee : 0, row.id);
  const pickup = whatsappOrder(row.id);
  requireInput(updated.changes || pickup?.payment_method === 'pickup', 'O pedido mudou durante o cancelamento.', 409);
  await confirmWhatsAppOrder(pickup, 'unpaid_pickup');
  return whatsappOrderView(whatsappOrder(row.id));
}
async function confirmWhatsAppOrder(row, receivedAtPickup = false) {
  if (row.confirmed_at) return;
  const verified = await verifyWhatsAppPix(row);
  requireInput(verified.paid_at || (receivedAtPickup && verified.payment_method === 'pickup'),
    'O pagamento ainda não foi confirmado.', 409);
  if (whatsappOrder(row.id).confirmed_at) return;
  const now = Date.now();
  const paidAt = verified.paid_at ?? (receivedAtPickup === 'unpaid_pickup' ? null : now);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT INTO orders (id, customer, items, cents, preparation, created_at, dining, source, paid_at, preparing_at)
      VALUES (?, ?, ?, ?, 'preparing', ?, 'takeaway', 'manual', ?, ?)`)
      .run(row.id, row.customer, row.items, row.cents, row.created_at, paidAt, now);
    db.prepare(`INSERT INTO attempts (id, order_id, request_id, method, status, next_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), row.id, row.id,
      verified.payment_method, paidAt ? 'paid' : 'pay_at_pickup', now, now);
    db.prepare('UPDATE whatsapp_orders SET confirmed_at=?, paid_at=? WHERE id=?').run(now, paidAt, row.id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
function validateContact(cpf, phone) {
  requireInput(typeof cpf === 'string' && /^[\d.\s-]*$/.test(cpf) && typeof phone === 'string' &&
    /^[\d()\s-]*$/.test(phone), 'Confira o CPF e o telefone.');
  const cpfDigits = cpf.replace(/\D/g, '');
  const phoneDigits = phone.replace(/\D/g, '');
  requireInput(!cpf.trim() || cpfDigits.length === 11, 'Informe um CPF com 11 dígitos.');
  requireInput(!phone.trim() || [10, 11].includes(phoneDigits.length), 'Informe o telefone com DDD.');
  return { cpf: cpfDigits || null, phone: phoneDigits || null };
}

// Both polling and a future webhook can reconcile the same authoritative order response.
function applyProviderOrder(attempt, order) {
  if (order?.id !== attempt.provider_id ||
      (order.external_reference !== undefined && order.external_reference !== attempt.id)) {
    throw new ProviderError(502);
  }
  const payment = order.transactions?.payments?.[0];
  let status = attempt.status;
  if (order.status === 'processed') {
    const expected = (findOrder(attempt.order_id).cents / 100).toFixed(2);
    const received = String(payment?.paid_amount ?? order.total_paid_amount ?? '');
    const exact = /^\d+(\.\d{1,2})?$/.test(received) && Number(received).toFixed(2) === expected;
    status = order.external_reference === attempt.id && payment?.status === 'processed' &&
      payment.status_detail === 'accredited' && exact ? 'paid' : 'review';
  } else if (['failed', 'expired', 'canceled'].includes(order.status)) {
    status = order.status === 'failed' ? 'declined' : order.status;
  } else if (order.status === 'action_required' || order.status === 'refunded') {
    status = 'review';
  } else if (payment?.status_detail === 'cancellation_requested') {
    status = 'canceling';
  }
  let changed;
  db.exec('BEGIN IMMEDIATE');
  try {
    changed = db.prepare(`UPDATE attempts
      SET status=CASE WHEN ?='pending' AND cancel_requested>0 THEN 'canceling' ELSE ? END,
          provider_status=?, next_at=?, failures=0
      WHERE id=? AND status IN ('pending','canceling','review')`)
      .run(status, status, order.status, Date.now() + 3000, attempt.id);
    if (status === 'paid' && changed.changes) {
      const now = Date.now();
      db.prepare("UPDATE orders SET preparation='preparing', paid_at=?, preparing_at=? WHERE id=? AND preparation IS NULL")
        .run(now, now, attempt.order_id);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  if (changed.changes && (status !== attempt.status || order.status !== attempt.provider_status)) {
    logPayment('status_observed', attempt, {
      status, providerStatus: order.status, providerUpdatedAt: order.last_updated_date,
      elapsedMs: Date.now() - attempt.created_at
    });
  }
}

function mockOrder(attempt) {
  const status = attempt.cancel_requested ? 'canceled' : attempt.simulation
    || (Date.now() - attempt.created_at >= 300_000 ? 'expired' : 'at_terminal');
  return {
    id: attempt.provider_id, external_reference: attempt.id, status,
    transactions: { payments: [{ status, status_detail: 'accredited',
      paid_amount: (findOrder(attempt.order_id).cents / 100).toFixed(2) }] }
  };
}

async function reconcile(attempt) {
  if (!attempt.provider_id) {
    const order = provider ? await provider.create(attempt, findOrder(attempt.order_id).cents, terminal)
      : { id: 'mock-' + attempt.id, status: 'created' };
    if (typeof order?.id !== 'string') throw new ProviderError(502);
    db.prepare('UPDATE attempts SET provider_id=?, provider_status=?, next_at=?, failures=0 WHERE id=?')
      .run(order.id, order.status ?? 'created', Date.now() + 3000, attempt.id);
    return;
  }
  if (!provider) return applyProviderOrder(attempt, mockOrder(attempt));
  if (attempt.cancel_requested === 1) {
    try {
      const order = await provider.cancel(attempt);
      db.prepare('UPDATE attempts SET cancel_requested=2 WHERE id=?').run(attempt.id);
      if (order?.id) return applyProviderOrder(attempt, order);
    } catch (error) {
      if (!(error instanceof ProviderError) || error.status !== 409) throw error;
      const order = await provider.get(attempt);
      if (['created', 'at_terminal'].includes(order.status) &&
          order.transactions?.payments?.[0]?.status_detail !== 'cancellation_requested') {
        db.prepare("UPDATE attempts SET cancel_requested=0, status='pending' WHERE id=?").run(attempt.id);
        attempt.status = 'pending';
      } else {
        db.prepare('UPDATE attempts SET cancel_requested=2 WHERE id=?').run(attempt.id);
      }
      return applyProviderOrder(attempt, order);
    }
  }
  applyProviderOrder(attempt, await provider.get(attempt));
}

let timer;
let running = false;
let providerReadyAt = 0;
function schedule() {
  clearTimeout(timer);
  if (running) return;
  db.prepare(`
    UPDATE attempts SET status='pending', next_at=?
    WHERE id=(SELECT id FROM attempts WHERE status='queued' ORDER BY rowid LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM attempts WHERE status IN ('pending','canceling','review'))
  `).run(Date.now());
  const attempt = pending();
  if (!attempt) return;
  timer = setTimeout(async () => {
    running = true;
    try {
      await reconcile(attempt);
    } catch (error) {
      const code = error instanceof ProviderError ? error.status : 500;
      const delay = Math.max(error.retryAfter || 0, Math.min(60_000, 3000 * 2 ** Math.min(5, attempt.failures + 1)));
      if (code === 429) providerReadyAt = Date.now() + delay;
      if (!attempt.provider_id && [400, 401, 403, 404, 422].includes(code) && !attempt.failures) {
        db.prepare("UPDATE attempts SET status='error', provider_status='setup_error' WHERE id=?").run(attempt.id);
      } else if (!attempt.provider_id && Date.now() - attempt.created_at >= 3_600_000) {
        db.prepare("UPDATE attempts SET status='review' WHERE id=?").run(attempt.id);
      } else {
        db.prepare('UPDATE attempts SET next_at=?, failures=failures+1 WHERE id=?')
          .run(Date.now() + delay, attempt.id);
      }
      const current = latest(attempt.order_id);
      logPayment('reconciliation_error', attempt, {
        code, status: current.status, retryAt: ['pending', 'canceling'].includes(current.status)
          ? new Date(Math.max(current.next_at, providerReadyAt)).toISOString() : undefined
      });
    } finally {
      running = false;
      schedule();
    }
  }, Math.max(0, attempt.next_at - Date.now(), providerReadyAt - Date.now()));
}

async function jsonBody(req, maxLength = 8192) {
  requireInput(req.headers['content-type']?.startsWith('application/json'), 'Envie JSON.', 415);
  let input = '';
  for await (const chunk of req) {
    input += chunk;
    requireInput(input.length <= maxLength, 'Requisição grande demais.', 413);
  }
  try { return JSON.parse(input) ?? {}; } catch { throw new HttpError(400, 'JSON inválido.'); }
}

const files = {
  '/': ['index.html', 'text/html'],
  '/api-docs': ['api-docs.html', 'text/html'],
  '/api-docs/init.js': ['api-docs.js', 'text/javascript'],
  '/api-docs/openapi.json': ['openapi.json', 'application/json; charset=utf-8'],
  '/admin': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/catalog.mjs': ['catalog.mjs', 'text/javascript'],
  '/fof-logo.png': ['fof-logo.png', 'image/png'],
  '/donut-menu.jpg': ['donut-menu.jpg', 'image/jpeg'],
  '/sandwiches.jpg': ['sandwiches.jpg', 'image/jpeg'],
  '/xis-tudo.png': ['xis-tudo.png', 'image/png'],
  '/sides.jpg': ['sides.jpg', 'image/jpeg'],
  '/new-menu.jpg': ['new-menu.jpg', 'image/jpeg'],
  '/nutella.jpg': ['nutella.jpg', 'image/jpeg'],
  '/welcome.png': ['welcome.png', 'image/png'],
  '/styles.css': ['styles.css', 'text/css']
};
const swaggerFiles = {
  '/api-docs/swagger-ui.css': ['swagger-ui.css', 'text/css'],
  '/api-docs/swagger-ui-bundle.js': ['swagger-ui-bundle.js', 'text/javascript']
};
const send = (res, status, body) => res.writeHead(status, {
  'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff'
}).end(JSON.stringify(body));
const retryable = ['declined', 'expired', 'canceled', 'error'];

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const ip = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    const local = ip === '::1' || ip.startsWith('127.');
    const onLan = lanAddress.test(ip);
    if (!local && !onLan) return send(res, 403, { error: 'Acesso restrito à rede local.' });
    const apiDocs = path === '/api-docs' || path.startsWith('/api-docs/');
    if (apiDocs) requireInput(local, 'Documentação disponível apenas neste computador.', 403);
    const menuCategory = /^\/api\/integration\/menus\/(donuts|xis)\.png$/.exec(path)?.[1];
    const whatsappOrderPath = /^\/api\/integration\/orders\/whatsapp\/([0-9a-f-]{36})(\/pickup)?$/i.exec(path);
    if (['/api/integration/orders', '/api/integration/orders/quote', '/api/integration/catalog'].includes(path) || menuCategory || whatsappOrderPath) {
      requireInput(local, 'Integração disponível apenas neste computador.', 403);
      requireInput(integrationKeyHash, 'Integração de pedidos indisponível.', 503);
      const authorization = req.headers.authorization ?? '';
      const key = /^Bearer ([a-f0-9]{64})$/i.exec(authorization)?.[1];
      requireInput(key && timingSafeEqual(integrationKeyHash, passwordHash(key)), 'Chave de API inválida.', 401);
      if (path === '/api/integration/orders/quote') {
        requireInput(req.method === 'POST', 'Use POST para simular o total.', 405);
        const { items, fulfillment } = await jsonBody(req);
        requireInput(['pickup', 'delivery'].includes(fulfillment), 'Informe retirada ou entrega.');
        const { lines, total } = pricedItems(items);
        checkAvailability(lines);
        return send(res, 200, { cents: total + (fulfillment === 'delivery' ? whatsappDeliveryFee : 0),
          items: lines.map(item => ({ name: item.name, quantity: item.quantity, details: customizationLabel(item) }))
        });
      }
      if (whatsappOrderPath) {
        const [, id, pickup] = whatsappOrderPath;
        requireInput(req.method === (pickup ? 'POST' : 'GET'), 'Método não aceito.', 405);
        const row = whatsappOrder(id);
        requireInput(row, 'Pedido não encontrado.', 404);
        return send(res, 200, pickup ? await switchWhatsAppToPickup(row) : whatsappOrderView(await verifyWhatsAppPix(row)));
      }
      if (path !== '/api/integration/orders') {
        if (req.method !== 'GET') {
          res.setHeader('Allow', 'GET');
          return send(res, 405, { error: 'Use GET para consultar o cardápio.' });
        }
        const archived = archivedCategories();
        const activeCategories = new Map([...currentCategories()].filter(([id]) => !archived.has(id)));
        const products = [...currentProducts().values()].filter(product =>
          activeCategories.has(product.category) && !unavailable(product.id));
        if (!menuCategory) return send(res, 200, {
          categories: Object.fromEntries(activeCategories),
          products: products.map(product => ({
            ...product, removableIngredients: ingredients(product), choiceGroups: productChoiceGroups(product)
          }))
        });
        return res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
          .end(await renderWhatsAppMenu(menuCategory, products,
            id => db.prepare('SELECT bytes FROM product_photos WHERE id=?').get(id)?.bytes));
      }
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return send(res, 405, { error: 'Use POST para lançar pedidos.' });
      }
      requireInput(req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json',
        'Envie o pedido como application/json.', 415);
      const body = await jsonBody(req);
      return send(res, 200, body?.channel === 'whatsapp' ? await registerWhatsAppOrder(body) : checkout(body, true));
    }
    if (path === '/admin/login' && req.method === 'POST') return await login(req, res, ip);
    const session = adminSession(req);
    const administrative = path === '/admin' || path.startsWith('/api/admin/') || /\/prepare$/.test(path);
    if ((administrative || (!local && path.startsWith('/api/'))) && !session.valid && (adminPassword || !local)) {
      if (path === '/admin') return loginPage(res);
      return send(res, 401, { error: 'Entre no painel para continuar.' });
    }
    if (path === '/admin/logout' && req.method === 'POST') {
      if (session.valid) adminSessions.delete(session.token);
      return res.writeHead(303, { Location: '/admin', 'Set-Cookie': `${sessionCookie}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` }).end();
    }
    if (path === '/api/admin/whatsapp') {
      if (req.method === 'POST') {
        const { action, groupId } = await jsonBody(req);
        if (action === 'connect') {
          savePreference('auto_whatsapp', true);
          whatsapp.start();
        }
        else if (action === 'pause') {
          savePreference('auto_whatsapp', false);
          savePreference('auto_replies', false);
          attendant.setActive(false);
          whatsapp.pause();
        }
        else if (action === 'enable') {
          requireInput(integrationKeyHash, 'Configure ORDER_API_KEY antes de ativar o atendente.', 409);
          requireInput(whatsappPixConfigured, 'Configure o QR dinâmico antes de ativar o atendente.', 409);
          requireInput((await whatsapp.status()).status === 'connected', 'Conecte o WhatsApp primeiro.', 409);
          requireInput((await codexAttendant.status()).connected, 'Conecte o ChatGPT primeiro.', 409);
          savePreference('auto_replies', true);
          codexConnected = true;
          attendant.setActive(true);
        }
        else if (action === 'disable') {
          savePreference('auto_replies', false);
          attendant.setActive(false);
        }
        else if (action === 'group') {
          requireInput(groupId === null || typeof groupId === 'string', 'Selecione um grupo válido.');
          requireInput(await whatsapp.chooseGroup(groupId), 'Grupo não encontrado no WhatsApp conectado.', 404);
        } else throw new HttpError(400, 'Ação inválida.');
      } else requireInput(req.method === 'GET', 'Método não aceito.', 405);
      for (const paid of db.prepare('SELECT * FROM whatsapp_orders WHERE paid_at IS NOT NULL AND confirmed_at IS NULL').all()) {
        await confirmWhatsAppOrder(paid);
      }
      const state = await whatsapp.status();
      return send(res, 200, {
        ...state, active: attendant.active, pixConfigured: whatsappPixConfigured, testNumber: attendant.testNumber,
        orders: db.prepare('SELECT * FROM whatsapp_orders WHERE confirmed_at IS NULL ORDER BY created_at').all()
          .map(row => { const { pixCode, ...order } = whatsappOrderView(row); return order; })
      });
    }
    if (path === '/api/admin/whatsapp/reset-conversation' && req.method === 'POST') {
      const { phone } = await jsonBody(req);
      requireInput(typeof phone === 'string' && /^\+?[\d ()-]+$/.test(phone) && phone.length <= 30,
        'Informe o número com código do país e DDD.');
      const raw = phone.replace(/\D/g, '').replace(/^00/, '');
      const digits = !phone.trim().startsWith('+') && [10, 11].includes(raw.length) ? '55' + raw : raw;
      requireInput(/^[1-9]\d{9,14}$/.test(digits), 'Informe um número com DDD, com ou sem o +55.');
      const aliases = [digits];
      const mobile = /^(55\d{2})(9?)([6-9]\d{7})$/.exec(digits);
      if (mobile) aliases.push(mobile[1] + (mobile[2] ? '' : '9') + mobile[3]);
      const linked = await Promise.all(aliases.map(alias => whatsapp.linkedChat(alias).catch(() => undefined)));
      return send(res, 200, await attendant.resetConversation(digits, aliases, linked.filter(Boolean)));
    }
    if (path === '/api/admin/whatsapp/codex') {
      requireInput(local, 'Conecte o ChatGPT no computador do totem.', 403);
      try {
        if (req.method === 'GET') {
          const health = await codexAttendant.status();
          codexConnected = health.connected;
          return send(res, 200, health);
        }
        if (req.method === 'POST') return send(res, 200, { url: await codexAttendant.login() });
      } catch (error) {
        throw new HttpError(503, error.message);
      }
      throw new HttpError(405, 'Método não aceito.');
    }
    if (path === '/api/admin/whatsapp/groups' && req.method === 'GET') {
      return send(res, 200, await whatsapp.groups());
    }
    const whatsappAction = /^\/api\/admin\/whatsapp\/orders\/([0-9a-f-]{36})\/(verify|confirm|courier|received)$/i.exec(path);
    if (whatsappAction && req.method === 'POST') {
      const [, id, action] = whatsappAction;
      const row = whatsappOrder(id);
      requireInput(row, 'Pedido não encontrado.', 404);
      if (action === 'verify') return send(res, 200, { paid: !!(await verifyWhatsAppPix(row)).paid_at });
      if (action === 'confirm') {
        requireInput(row.payment_method === 'pickup', 'O Pix entra em preparo automaticamente após a confirmação.', 409);
        await confirmWhatsAppOrder(row, true);
        return send(res, 200, { confirmed: true });
      }
      if (action === 'received') {
        requireInput(row.confirmed_at && row.payment_method === 'pickup' && row.fulfillment === 'pickup',
          'Pedido não está configurado para pagamento na retirada.', 409);
        if (!row.paid_at) {
          const now = Date.now();
          db.exec('BEGIN IMMEDIATE');
          try {
            db.prepare("UPDATE attempts SET status='paid' WHERE order_id=? AND status='pay_at_pickup'").run(id);
            db.prepare('UPDATE orders SET paid_at=? WHERE id=?').run(now, id);
            db.prepare('UPDATE whatsapp_orders SET paid_at=? WHERE id=?').run(now, id);
            db.exec('COMMIT');
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
        }
        return send(res, 200, { received: true });
      }
      requireInput(row.confirmed_at && row.fulfillment === 'delivery', 'Pedido de entrega ainda não confirmado.', 409);
      if (row.courier_sent_at) return send(res, 200, { sent: true });
      requireInput(!courierSending.has(id), 'Envio em andamento.', 409);
      courierSending.add(id);
      try {
        requireInput(await whatsapp.sendCourier(row), 'Conecte o WhatsApp e selecione um grupo de motoboys.', 409);
        db.prepare('UPDATE whatsapp_orders SET courier_sent_at=? WHERE id=?').run(Date.now(), id);
        return send(res, 200, { sent: true });
      } finally {
        courierSending.delete(id);
      }
    }
    const swaggerAsset = Object.hasOwn(swaggerFiles, path);
    if (req.method === 'GET' && (swaggerAsset || Object.hasOwn(files, path))) {
      const [name, type] = (swaggerAsset ? swaggerFiles : files)[path];
      const asset = swaggerAsset ? new URL(name, import.meta.resolve('swagger-ui-dist'))
        : new URL('./public/' + name, import.meta.url);
      return res.writeHead(200, {
        'Content-Type': type.startsWith('text/') ? type + '; charset=utf-8' : type,
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; " +
          (apiDocs ? "style-src 'self' 'unsafe-inline'; " : '') + "frame-ancestors " +
          (path === '/admin' && url.searchParams.has('novo') ? "'self'" : "'none'"),
        'X-Content-Type-Options': 'nosniff'
      }).end(readFileSync(asset));
    }
    if (req.method === 'GET' && path === '/api/catalog') {
      const excluded = new Set(db.prepare('SELECT id FROM unavailable_products').all().map(row => row.id));
      const popular = db.prepare(`
        SELECT json_extract(item.value, '$.id') AS product_id,
          SUM(json_extract(item.value, '$.quantity')) AS quantity
        FROM orders, json_each(orders.items) AS item
        WHERE preparation IS NOT NULL
        GROUP BY product_id ORDER BY quantity DESC, product_id
      `).all().map(row => row.product_id);
      const catalog = [...currentProducts().values()].map(product => ({ ...product, available: !excluded.has(product.id) }));
      const archived = archivedCategories();
      const eligible = new Set(catalog.filter(product => !archived.has(product.category) && product.available && product.category !== 'test').map(product => product.id));
      const bestSellers = popular.filter(id => eligible.has(id)).slice(0, 6);
      return send(res, 200, { products: catalog, categories: Object.fromEntries(currentCategories()), bestSellers, archivedCategories: [...archived], mode });
    }
    if (req.method === 'POST' && path === '/api/admin/categories') {
      const { name } = await jsonBody(req);
      requireInput(typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 40, 'Informe um nome de até 40 caracteres.');
      const label = name.trim().replace(/\s+/g, ' ');
      const comparison = new Intl.Collator('pt-BR', { sensitivity: 'base' });
      requireInput(!['Recomendados', ...currentCategories().values()].some(value => comparison.compare(value, label) === 0),
        'Já existe uma categoria com esse nome.', 409);
      const id = 'cat-' + randomUUID();
      db.prepare('INSERT INTO category_changes (id, name) VALUES (?, ?)').run(id, label);
      return send(res, 200, { id, name: label });
    }
    const archiveCategory = path.match(/^\/api\/admin\/categories\/([a-z0-9-]+)\/archive$/);
    if (req.method === 'POST' && archiveCategory) {
      const id = archiveCategory[1];
      const { archived } = await jsonBody(req);
      requireInput(typeof archived === 'boolean', 'Informe se a categoria deve ser arquivada.');
      requireInput(currentCategories().has(id), 'Categoria não encontrada.', 404);
      if (archived) db.prepare('INSERT OR IGNORE INTO archived_categories (id) VALUES (?)').run(id);
      else db.prepare('DELETE FROM archived_categories WHERE id = ?').run(id);
      return send(res, 200, { id, archived });
    }
    const categoryRoute = path.match(/^\/api\/admin\/categories\/([a-z0-9-]+)$/);
    if (req.method === 'DELETE' && categoryRoute) {
      const id = categoryRoute[1];
      requireInput(currentCategories().has(id), 'Categoria não encontrada.', 404);
      requireInput(![...currentProducts().values()].some(product => product.category === id),
        'Mova ou exclua os produtos desta categoria antes de removê-la.', 409);
      db.prepare('INSERT OR REPLACE INTO category_changes (id, name) VALUES (?, NULL)').run(id);
      db.prepare('DELETE FROM archived_categories WHERE id = ?').run(id);
      return send(res, 200, { id });
    }
    if (req.method === 'GET' && path.startsWith('/photos/')) {
      const id = path.slice('/photos/'.length);
      const photo = photoIdPattern.test(id) && db.prepare('SELECT mime, bytes FROM product_photos WHERE id=?').get(id);
      requireInput(photo, 'Foto não encontrada.', 404);
      return res.writeHead(200, { 'Content-Type': photo.mime, 'X-Content-Type-Options': 'nosniff' }).end(photo.bytes);
    }
    const stock = path.match(/^\/api\/admin\/products\/([a-z0-9-]+)$/);
    if ((req.method === 'POST' && path === '/api/admin/products') || (req.method === 'PUT' && stock)) {
      const body = await jsonBody(req, Math.ceil(maxPhotoBytes / 3) * 4 + 8192);
      const previous = stock ? currentProducts().get(stock[1]) : null;
      requireInput(!stock || previous, 'Produto não encontrado.', 404);
      const { name, description, cents, category, image = previous?.image ?? null, removableIngredients, photo, choiceGroups = previous?.choiceGroups } = body;
      requireInput(typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 80 &&
        typeof description === 'string' && description.length <= 400 &&
        Number.isSafeInteger(cents) && cents >= 1 && cents <= 999999 && currentCategories().has(category) &&
        (image === null || productImages.has(image) || (image === previous?.image && photoIdPattern.test(image))) &&
        Array.isArray(removableIngredients) && removableIngredients.length <= 16 &&
        removableIngredients.every(ingredient => typeof ingredient === 'string' && ingredient.trim().length > 0 && ingredient.length <= 60),
      'Confira os dados do produto.');
      requireInput(previous?.id !== 'nutella' || cents === 400, 'O adicional de Nutella custa R$ 4,00.');
      requireInput(choiceGroups === undefined || (Array.isArray(choiceGroups) && choiceGroups.length <= 12 &&
        choiceGroups.every(group => group && typeof group.name === 'string' && group.name.trim() === group.name &&
          group.name.length > 0 && group.name.length <= 60 && typeof group.multiple === 'boolean' &&
          Array.isArray(group.options) && group.options.length > 0 && group.options.length <= 30 &&
          group.options.every(option => option && typeof option.name === 'string' && option.name.trim() === option.name &&
            option.name.length > 0 && option.name.length <= 80 && Number.isSafeInteger(option.cents) &&
            option.cents >= 0 && option.cents <= 999999) &&
          new Set(group.options.map(option => option.name)).size === group.options.length)),
        'Confira os grupos de opções. Use nomes diferentes dentro de cada grupo e valores válidos.');
      const upload = photo == null ? null : decodeProductPhoto(photo);
      const product = { id: previous?.id ?? randomUUID(), name: name.trim(), description: description.trim(), cents, category, image: upload?.id ?? image,
        choiceGroups, removableIngredients: [...new Set(removableIngredients.map(ingredient => ingredient.trim()))] };
      db.exec('BEGIN IMMEDIATE');
      try {
        if (upload) db.prepare('INSERT INTO product_photos (id, mime, bytes) VALUES (?, ?, ?)').run(upload.id, upload.mime, upload.bytes);
        db.prepare('INSERT OR REPLACE INTO product_changes (id, product) VALUES (?, ?)').run(product.id, JSON.stringify(product));
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return send(res, 200, product);
    }
    if (req.method === 'DELETE' && stock) {
      const id = stock[1];
      requireInput(currentProducts().has(id), 'Produto não encontrado.', 404);
      db.prepare('INSERT OR REPLACE INTO product_changes (id, product) VALUES (?, NULL)').run(id);
      return send(res, 200, { id });
    }
    if (req.method === 'POST' && stock) {
      const id = stock[1];
      requireInput(currentProducts().has(id), 'Produto não encontrado.', 404);
      const { available } = await jsonBody(req);
      requireInput(typeof available === 'boolean', 'Informe a disponibilidade.');
      if (available) db.prepare('DELETE FROM unavailable_products WHERE id=?').run(id);
      else db.prepare('INSERT OR IGNORE INTO unavailable_products (id) VALUES (?)').run(id);
      return send(res, 200, { id, available });
    }
    if (req.method === 'GET' && path === '/api/admin/orders') {
      const list = db.prepare('SELECT * FROM orders WHERE preparation IS NOT NULL ORDER BY created_at').all();
      const paymentQueue = db.prepare(`
        SELECT orders.* FROM attempts JOIN orders ON orders.id=attempts.order_id
        WHERE attempts.status IN ('queued','pending','canceling','review')
        ORDER BY attempts.status='queued', attempts.rowid
      `).all();
      const preparedItems = db.prepare(`
        SELECT order_id, item_index FROM prepared_items JOIN orders ON orders.id=prepared_items.order_id
        WHERE orders.preparation IN ('preparing','ready') ORDER BY order_id, item_index
      `).all().map(item => item.order_id + ':' + item.item_index);
      const deliveries = new Map(db.prepare("SELECT id, address, courier_sent_at FROM whatsapp_orders WHERE fulfillment='delivery' AND confirmed_at IS NOT NULL")
        .all().map(row => [row.id, { address: row.address, sent: !!row.courier_sent_at }]));
      return send(res, 200, { orders: list.map(row => ({ ...publicOrder(row), delivery: deliveries.get(row.id) })), paymentQueue: paymentQueue.map(publicOrder), preparedItems,
        mode, attendantHealth: attendantHealth(), authEnabled: !!adminPassword, adminLanUrl: adminLanUrl(req.socket) });
    }
    const preparationItem = path.match(/^\/api\/admin\/orders\/([0-9a-f-]{36})\/items\/(\d+)$/i);
    if (req.method === 'POST' && preparationItem) {
      const [, id, index] = preparationItem;
      const { checked } = await jsonBody(req);
      const order = findOrder(id);
      requireInput(order && ['preparing', 'ready'].includes(order.preparation), 'Pedido fora da fila de preparo.', 409);
      requireInput(typeof checked === 'boolean' && Number(index) < JSON.parse(order.items).length, 'Item inválido.');
      if (checked) db.prepare('INSERT OR IGNORE INTO prepared_items VALUES (?, ?)').run(id, Number(index));
      else db.prepare('DELETE FROM prepared_items WHERE order_id=? AND item_index=?').run(id, Number(index));
      return send(res, 200, { checked });
    }
    if (req.method === 'GET' && path === '/api/admin/history') {
      const start = Number(url.searchParams.get('from') ?? 0);
      const end = Number(url.searchParams.get('to') ?? Date.now() + 1);
      requireInput(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start < end, 'Período inválido.');
      const archived = url.searchParams.get('archived') === '1';
      const orders = db.prepare(`
        SELECT * FROM orders WHERE created_at>=? AND created_at<? AND (archived_at IS NOT NULL)=?
        ORDER BY created_at DESC
      `).all(start, end, Number(archived)).map(publicOrder);
      return send(res, 200, { orders });
    }
    const archiveRoute = path.match(/^\/api\/admin\/orders\/([0-9a-f-]{36})\/archive$/i);
    if (req.method === 'POST' && archiveRoute) {
      const id = archiveRoute[1];
      const { archived } = await jsonBody(req);
      requireInput(typeof archived === 'boolean', 'Escolha se o pedido deve ser arquivado.');
      requireInput(findOrder(id), 'Pedido não encontrado.', 404);
      db.prepare('UPDATE orders SET archived_at=CASE WHEN ? THEN COALESCE(archived_at, ?) ELSE NULL END WHERE id=?')
        .run(Number(archived), Date.now(), id);
      return send(res, 200, { archived });
    }
    const contactRoute = path.match(/^\/api\/admin\/orders\/([0-9a-f-]{36})\/contact$/i);
    if (contactRoute && ['GET', 'POST'].includes(req.method)) {
      const row = findOrder(contactRoute[1]);
      requireInput(row && (row.source === 'manual' || latest(row.id).method === 'cash'), 'Pedido manual não encontrado.', 404);
      if (req.method === 'POST') {
        const { cpf = '', phone = '' } = await jsonBody(req);
        const contact = validateContact(cpf, phone);
        db.prepare('UPDATE orders SET customer_cpf=?, customer_phone=? WHERE id=?').run(contact.cpf, contact.phone, row.id);
        return send(res, 200, contact);
      }
      return send(res, 200, { cpf: row.customer_cpf, phone: row.customer_phone });
    }
    if (req.method === 'POST' && ['/api/orders', '/api/admin/orders'].includes(path)) {
      return send(res, 200, checkout(await jsonBody(req), path === '/api/admin/orders'));
    }
    const match = path.match(/^\/api\/orders\/([0-9a-f-]{36})(?:\/(retry|cancel|simulate|prepare))?$/i);
    requireInput(match, 'Página não encontrada.', 404);
    const [, id, action] = match;
    if (req.method === 'GET' && !action) {
      const order = findOrder(id);
      requireInput(order, 'Pedido não encontrado.', 404);
      return send(res, 200, publicOrder(order));
    }
    requireInput(req.method === 'POST' && action, 'Operação inválida.', 405);
    const body = await jsonBody(req);
    const order = findOrder(id);
    requireInput(order, 'Pedido não encontrado.', 404);
    const attempt = latest(id);
    if (action === 'retry') {
      requireInput(uuid(body.requestId) && isMethod(body.method), 'Confira a forma de pagamento.');
      const previous = db.prepare('SELECT order_id FROM attempts WHERE request_id=?').get(body.requestId);
      requireInput(!previous || previous.order_id === id, 'Tentativa inválida.', 409);
      if (!previous) {
        requireInput(retryable.includes(attempt.status), 'A cobrança anterior ainda está em aberto.', 409);
        checkAvailability(JSON.parse(order.items));
        addAttempt(id, body.requestId, body.method);
        logPayment('attempt_queued', latest(id));
      }
    }
    if (action === 'cancel' && attempt.status === 'queued') {
      db.prepare("UPDATE attempts SET status='canceled' WHERE id=? AND status='queued'").run(attempt.id);
    } else if (action === 'cancel' && attempt.status === 'pending') {
      db.prepare(`UPDATE attempts SET status='canceling', cancel_key=?, cancel_requested=1,
        next_at=CASE WHEN failures=0 THEN ? ELSE next_at END WHERE id=?`)
        .run(randomUUID(), Date.now(), attempt.id);
    }
    if (action === 'simulate') {
      requireInput(!production, 'Simulação disponível apenas em ambiente de teste.', 403);
      requireInput(attempt.status === 'pending' && attempt.provider_id, 'Aguarde a criação da cobrança.', 409);
      requireInput(['processed', 'failed', 'expired'].includes(body.status), 'Resultado inválido.');
      logPayment('simulation_requested', attempt, { requestedStatus: body.status });
      if (provider) {
        if (providerReadyAt > Date.now()) {
          logPayment('simulation_delayed', attempt, { retryAt: new Date(providerReadyAt).toISOString() });
          throw new HttpError(429, 'Aguarde antes de simular novamente.');
        }
        try { await provider.simulate(attempt, body.status); } catch (error) {
          if (error.status === 429) providerReadyAt = Date.now() + Math.max(error.retryAfter, 6000);
          throw error;
        }
      } else {
        db.prepare('UPDATE attempts SET simulation=? WHERE id=? AND simulation IS NULL').run(body.status, attempt.id);
      }
    }
    if (action === 'prepare') {
      requireInput(attempt.status === 'paid' && body.status === 'delivered',
        'Somente pedidos pagos podem mudar de etapa.', 409);
      db.prepare("UPDATE orders SET preparation=?, delivered_at=COALESCE(delivered_at, ?) WHERE id=?")
        .run(body.status, Date.now(), id);
    }
    schedule();
    return send(res, 200, publicOrder(findOrder(id)));
  } catch (error) {
    if (error instanceof HttpError) return send(res, error.status, { error: error.message });
    if (error instanceof ProviderError) return send(res, error.status === 429 ? 429 : 502, {
      error: error.status === 429 ? 'Limite temporário do Mercado Pago. Aguarde e tente novamente.'
        : 'O Mercado Pago não confirmou a operação. Confira o status antes de repetir.'
    });
    console.error('Falha interna:', error.code ?? error.name);
    return send(res, 500, { error: 'Falha interna. O pedido pode ser retomado nesta tela.' });
  }
}).listen(Number(process.env.PORT || 3000), bindHost, () => {
  console.log('Totem Fof Donuts disponível em http://localhost:' + (process.env.PORT || 3000) + ' (' + mode + ')');
  schedule();
  if (readPreference('auto_whatsapp') !== '0' && whatsapp.hasSavedSession) {
    try { whatsapp.start(); } catch { /* WhatsApp reports its startup failure in the panel. */ }
  }
  void restoreAttendant();
  setInterval(restoreAttendant, 5000).unref();
});
