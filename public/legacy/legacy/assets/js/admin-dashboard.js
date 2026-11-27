const normalizeAdminBackend = value => String(value || '').trim().replace(/\/+$/, '');
const isLocalAdmin = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const BACKEND_BASE_URL = normalizeAdminBackend(isLocalAdmin ? (window.__EE_BACKEND_BASE_URL__ || 'http://localhost:5000') : location.origin);
const BACKEND_FALLBACK_URL = normalizeAdminBackend(isLocalAdmin ? (window.__EE_BACKEND_FALLBACK_URL__ || '') : '');
let activeAdminBackend = BACKEND_BASE_URL;
const ADMIN_TOKEN_KEY = 'ee_admin_token_v1';
const PRODUCT_CATALOGUE_PAGE = location.pathname.replace(/\/+$/, '') === '/admin/products';
const ANALYTICS_PAGE = location.pathname.replace(/\/+$/, '') === '/admin/analytics';
let adminToken = localStorage.getItem(ADMIN_TOKEN_KEY) || null;
const ADMIN_DEDICATED_PAGE = PRODUCT_CATALOGUE_PAGE || ANALYTICS_PAGE;
const loginCard = document.getElementById('login-card');
const dashboardEl = document.getElementById('dashboard');
const adminStatus = document.getElementById('admin-status');
const ordersTbody = document.getElementById('orders-tbody');
const usersTbody = document.getElementById('users-tbody');
const btnLogin = document.getElementById('btn-admin-login');
const btnLogout = document.getElementById('btn-logout');
const loginMsg = document.getElementById('admin-login-msg');
let orders = [], filtered = [], page = 1, rowsPerPage = 10;
let users = [];
let adminCoupons = [];
let dateFilter = { startDate: null, endDate: null };
let editingProductId = null;
let adminProducts = [];
let adminCatalogVisibility = [];
let hardcodedProducts = [];
let inventoryByProductId = new Map();
let inventoryRows = [];
let selectedInventoryIds = new Set();
let adminOffers = [];
let emailCampaignState = null;
let editingCouponId = null;
let editingOfferId = null;
let selectedOrder = null;
let salesChart = null;
let statusChart = null;
let dailyOrdersChart = null;
const ADMIN_PRICE_FACTORS = {
Perfume:{'8ml':0.2985971943887776,'20ml':0.6993987,'30ml':1,'50ml':1.4008,'100ml':2.4028,'30mlgift':1.2,'50mlgift':1.601,'100mlgift':2.6032},
Attar:{'3ml':1,'6ml':1.85,'8ml':2.3,'12ml':3.2}
};
let productPerformanceChart = null;
let paymentMixChart = null;
let orderValueChart = null;
let bundleRules = [];
let knownOrderIds = new Set();
let orderNotificationsReady = false;
let orderNotificationPoller = null;
let adminDealers = [];
let editingDealerId = null;
const DEALER_FACTOR_FIELDS = [
{ key: 'ml3', label: '3 ml', defaultValue: 0.80, group: 'Attar' },
{ key: 'ml6', label: '6 ml', defaultValue: 0.80, group: 'Attar' },
{ key: 'ml8', label: '8 ml', defaultValue: 0.80, group: 'Shared' },
{ key: 'ml12', label: '12 ml', defaultValue: 0.80, group: 'Attar' },
{ key: 'ml20', label: '20 ml', defaultValue: 0.75, group: 'Perfume' },
{ key: 'ml30', label: 'Retired 30 ml', defaultValue: 0.70, group: 'Legacy' },
{ key: 'gift30', label: '30 ml', defaultValue: 0.70, group: 'Perfume' },
{ key: 'ml50', label: 'Retired 50 ml', defaultValue: 0.65, group: 'Legacy' },
{ key: 'gift50', label: '50 ml', defaultValue: 0.65, group: 'Perfume' },
{ key: 'ml100', label: 'Retired 100 ml', defaultValue: 0.60, group: 'Legacy' },
{ key: 'gift100', label: '100 ml', defaultValue: 0.60, group: 'Perfume' }
];
function notifyNewOrders(nextOrders) {
const nextIds = new Set(nextOrders.map(order => String(order._id || order.orderId)));
if (orderNotificationsReady) {
const newOrders = nextOrders.filter(order => !knownOrderIds.has(String(order._id || order.orderId)));
if (newOrders.length) {
const message = `${newOrders.length} new order${newOrders.length > 1 ? 's' : ''} received.`;
document.title = `(${newOrders.length}) New order — Eternal Essence Admin`;
if ('Notification' in window && Notification.permission === 'granted') new Notification('Eternal Essence', { body: message });
else alert(message);
}
}
knownOrderIds = nextIds;
orderNotificationsReady = true;
}
function setAuthUI() {
if (adminToken) {
adminStatus.textContent = 'Authenticated';
loginCard.classList.add('hidden');
dashboardEl.classList.remove('hidden');
btnLogout.classList.remove('hidden');
} else {
adminStatus.textContent = 'Not authenticated';
loginCard.classList.remove('hidden');
dashboardEl.classList.add('hidden');
btnLogout.classList.add('hidden');
ordersTbody.innerHTML = '';
}
}
let adminSessionInvalidated = false;
let adminPageInitializing = false;
let adminInitialLoadDone = false;
let adminReconnectTimer = null;
let adminCapabilities = null;
function safeAdminFailover(path, opts = {}) {
const method = String(opts.method || 'GET').toUpperCase();
return ['GET', 'HEAD', 'OPTIONS'].includes(method) || (method === 'POST' && path === '/api/admin/login');
}
async function adminBackendFetch(path, opts = {}) {
const safeRetry = safeAdminFailover(path, opts);
const bases = [activeAdminBackend];
if (safeRetry && BACKEND_FALLBACK_URL && BACKEND_FALLBACK_URL !== activeAdminBackend) bases.push(BACKEND_FALLBACK_URL);
let lastError = null;
for (let index = 0; index < bases.length; index += 1) {
const base = bases[index];
try {
const res = await fetch(base + path, opts);
const unavailable = [502, 503, 504, 521, 522, 523, 524].includes(res.status);
const htmlNotFound = res.status === 404 && String(res.headers.get('content-type') || '').includes('text/html');
if (index + 1 < bases.length && (unavailable || htmlNotFound)) continue;
if (res.ok && base !== activeAdminBackend) {
activeAdminBackend = base;
console.warn('Admin switched to the Render backup backend.');
}
return res;
} catch (err) {
lastError = err;
if (index + 1 >= bases.length) throw err;
}
}
throw lastError || new Error('No backend is available.');
}
async function adminFetch(path, opts = {}) {
const headers = new Headers(opts.headers || {});
if (adminToken) headers.set('Authorization', `Bearer ${adminToken}`);
try {
const res = await adminBackendFetch(path, { cache: 'no-store', ...opts, headers });
const contentType=String(res.headers.get('content-type')||'');
let json;
try { json=contentType.includes('json')?await res.json():null; } catch { json=null; }
if (!json || typeof json!=='object') {
  return {ok:false,status:res.status,body:{error:'The backend returned '+res.status+' without JSON for '+path.split('?')[0]+'. Check the API Worker route and backend deployment.'}};
}
if (res.status === 401) {
const msg = String(json.error || '').toLowerCase();
const realAuthFailure =
msg.includes('invalid token') ||
msg.includes('expired') ||
msg.includes('missing token') ||
msg.includes('jwt');
if (realAuthFailure) invalidateAdminSession(json.error || 'Admin session expired.');
}
return { ok: res.ok, status: res.status, body: json };
} catch (err) {
if (/Failed to fetch|NetworkError|Load failed/i.test(String(err.message || err))) {
throw new Error('Backend is waking up or unreachable. Please try again in a few seconds.');
}
throw err;
}
}
async function loadAdminCapabilities() {
try {
const { ok, body } = await adminFetch('/api/health?adminCheck='+Date.now());
if (!ok) throw new Error('Health check failed');
return {
adminOffers: body.apiVersion >= 2 && body.features?.adminOffers === true,
adminCouponMutations: body.apiVersion >= 2 && body.features?.adminCouponMutations === true,
adminWhatsAppCampaigns: body.apiVersion >= 2 && body.features?.adminWhatsAppCampaigns === true,
adminWhatsAppPopupSetting: body.apiVersion >= 2 && body.features?.adminWhatsAppPopupSetting === true,
adminEmailCampaigns: body.apiVersion >= 2 && body.features?.adminEmailCampaigns === true
};
} catch (err) {
console.warn('Could not confirm the current backend feature set:', err);
return { adminOffers: false, adminCouponMutations: false, adminWhatsAppCampaigns: false, adminWhatsAppPopupSetting: false, adminEmailCampaigns: false };
}
}
function outdatedBackendMessage() {
return 'The admin API could not confirm offer support. Check the backend connection and refresh this page.';
}
function showOutdatedOffersNotice() {
ensurePromotionAdminUI();
const list = document.getElementById('offers-list');
if (list) list.innerHTML = `<p class="text-amber-700 text-sm">${escapeHtml(outdatedBackendMessage())}</p>`;
const button = document.querySelector('#offers-admin-section button[onclick="createOffer()"]');
if (button) { button.disabled = true; button.title = outdatedBackendMessage(); }
}
function invalidateAdminSession(message) {
if (adminSessionInvalidated) return;
adminSessionInvalidated = true;
localStorage.removeItem(ADMIN_TOKEN_KEY);
adminToken = null;
if (orderNotificationPoller) {
clearInterval(orderNotificationPoller);
orderNotificationPoller = null;
}
if (adminReconnectTimer) {
clearTimeout(adminReconnectTimer);
adminReconnectTimer = null;
}
adminPageInitializing = false;
setAuthUI();
if (loginMsg) {
loginMsg.textContent = message || 'Please sign in again.';
loginMsg.style.color = 'red';
}
}
async function validateAdminSession() {
if (!adminToken) {
setAuthUI();
return false;
}
try {
const { ok, status, body } = await adminFetch('/api/admin/session');
if (ok) {
adminSessionInvalidated = false;
return true;
}
if (status === 401) return false;
console.warn('Could not validate admin session:', body.error || `HTTP ${status}`);
return null;
} catch (err) {
console.warn('Admin session check temporarily failed:', err.message);
return null;
}
}
function formatINR(n){ return '₹' + Number(n||0).toLocaleString('en-IN'); }
function escapeHtml(s){ if (!s && s !== 0) return ''; return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function adminSectionHeading(node) {
const headings = [...(node.matches?.('h2,h3') ? [node] : []), ...node.querySelectorAll('h2,h3')].map(item => item.textContent.replace(/\s+/g, ' ').trim().toLowerCase());
return headings.join(' | ');
}
function adminNodeTab(node, current = 'overview') {
const id = node.id || '';
const heading = adminSectionHeading(node);
if (id === 'visitor-analytics-section' || id === 'advanced-analytics' || /analytics|visitor/.test(id)) return 'analytics';
if (id === 'product-catalogue-shortcut' || id === 'analytics-shortcut') return 'overview';
if (id === 'whatsapp-campaign-section') return 'whatsapp';
if (id === 'offers-admin-section' || /discount coupons|custom perfume set offers/.test(heading)) return 'offers';
if (/orders management|custom perfume card orders/.test(heading)) return 'orders';
if (/verified users/.test(heading)) return 'users';
if (id === 'dealer-management' || /dealer management/.test(heading)) return 'dealers';
if (/add product|products catalog/.test(heading)) return 'products';
if (/business overview|top selling products/.test(heading)) return 'overview';
return current;
}
function showAdminTab(tab, options = {}) {
const allowed = ['overview','orders','products','analytics','offers','whatsapp','users','dealers'];
const active = allowed.includes(tab) ? tab : 'overview';
document.querySelectorAll('#admin-tabs [data-admin-tab]').forEach(button => {
button.classList.toggle('active', button.dataset.adminTab === active);
button.setAttribute('aria-selected', button.dataset.adminTab === active ? 'true' : 'false');
});
document.querySelectorAll('#admin-panels [data-admin-panel]').forEach(panel => {
panel.classList.toggle('active', panel.dataset.adminPanel === active);
panel.hidden = panel.dataset.adminPanel !== active;
});
if (!options.skipUrl) {
const url = new URL(location.href);
url.searchParams.set('tab', active);
history.replaceState(null, '', url.pathname + url.search);
}
if (active === 'orders' && options.status) {
const select = document.getElementById('status-filter');
if (select) { if (options.status === 'PENDING_GROUP' && !select.querySelector('option[value="PENDING_GROUP"]')) select.insertAdjacentHTML('afterbegin','<option value="PENDING_GROUP">Pending / processing</option>'); select.value = options.status; page = 1; applyOrderFilters(); }
}
}
function ensureAdminTabs() {
if (!dashboardEl || PRODUCT_CATALOGUE_PAGE || ANALYTICS_PAGE || document.getElementById('admin-tabs')) return;
const children = [...dashboardEl.children];
const tabbar = document.createElement('div');
tabbar.id = 'admin-tabs';
tabbar.className = 'admin-tabs';
tabbar.setAttribute('role', 'tablist');
const navTabs = [
['overview','Overview','fa-gauge-high'],['orders','Orders','fa-box'],['offers','Offers & promotions','fa-tags'],['whatsapp','WhatsApp offers','fa-whatsapp'],['users','Verified users','fa-users'],['dealers','Dealer access','fa-store']
];
const panelDefinitions = [
...navTabs, ['products','Product catalogue','fa-flask'], ['analytics','Analytics','fa-chart-line']
];
tabbar.innerHTML = navTabs.map(([value,label,icon]) => `<button type="button" role="tab" data-admin-tab="${value}" aria-selected="false"><i class="fas ${icon}"></i><span>${label}</span></button>`).join('');
const panels = document.createElement('div');
panels.id = 'admin-panels';
panels.className = 'admin-panels';
const panelMap = new Map(panelDefinitions.map(([value]) => {
const panel = document.createElement('section');
panel.className = 'admin-tab-panel';
panel.dataset.adminPanel = value;
panel.hidden = true;
return [value, panel];
}));
let current = 'overview';
children.forEach(node => {
current = adminNodeTab(node, current);
panelMap.get(current)?.appendChild(node);
});
panelDefinitions.forEach(([value]) => panels.appendChild(panelMap.get(value)));
tabbar.querySelectorAll('[data-admin-tab]').forEach(button => button.addEventListener('click', () => showAdminTab(button.dataset.adminTab)));
dashboardEl.append(tabbar, panels);
const pending = document.getElementById('kpi-pending')?.closest('.card');
const delivered = document.getElementById('kpi-success')?.closest('.card');
pending?.classList.add('admin-kpi-clickable');
delivered?.classList.add('admin-kpi-clickable');
pending?.addEventListener('click', () => showAdminTab('orders', { status: 'PENDING_GROUP' }));
delivered?.addEventListener('click', () => showAdminTab('orders', { status: 'DELIVERED' }));
const initial = new URL(location.href).searchParams.get('tab') || 'overview';
showAdminTab(initial, { skipUrl: true });
}
function ensureAdvancedAnalytics() {
if (!dashboardEl || document.getElementById('advanced-analytics')) return;
const section = document.createElement('section');
section.id = 'advanced-analytics';
section.className = 'admin-analytics-section';
section.innerHTML = `
<div class="admin-analytics-heading"><div><span>PERFORMANCE INTELLIGENCE</span><h2>Advanced Analytics</h2><p>Revenue, orders, customer behaviour and product performance for the selected reporting period.</p></div><div id="analytics-period-label">Live reporting</div></div>
<div id="analytics-error" class="admin-analytics-error"></div>
<div class="admin-analytics-kpis">
  <article><small>TOTAL ORDERS</small><strong id="analytics-total-orders">0</strong><em>selected KPI period</em></article>
  <article><small>REPEAT CUSTOMERS</small><strong id="analytics-repeat-customers">0</strong><em id="analytics-repeat-rate">0% of customers</em></article>
  <article><small>CANCELLATION RATE</small><strong id="analytics-cancel-rate">0%</strong><em>cancelled or rejected</em></article>
</div>
<div class="admin-analytics-grid">
  <article class="admin-analytics-chart wide"><header><div><h3>Daily business pulse</h3><p>Completed revenue and all orders, day by day</p></div><span class="chart-badge">30 DAY VIEW</span></header><div class="admin-chart-tall"><canvas id="dailyOrdersChart"></canvas></div></article>
  <article class="admin-analytics-chart"><header><div><h3>Payment mix</h3><p>Orders by payment method</p></div></header><div class="admin-chart-tall"><canvas id="paymentMixChart"></canvas></div></article>
  <article class="admin-analytics-chart wide"><header><div><h3>Product momentum</h3><p>Top products ranked by units sold</p></div></header><div class="admin-chart-tall"><canvas id="productPerformanceChart"></canvas></div></article>
  <article class="admin-analytics-chart"><header><div><h3>Order value profile</h3><p>Completed orders by basket value</p></div></header><div class="admin-chart-tall"><canvas id="orderValueChart"></canvas></div></article>
</div>`;
dashboardEl.insertBefore(section, document.getElementById('dealer-management'));
}
function ensureDealerSection() {
if (!dashboardEl || document.getElementById('dealer-management')) return;
const section = document.createElement('section');
section.id = 'dealer-management';
section.className = 'card p-6 mt-8 admin-dealer-section';
section.innerHTML = `
<div class="admin-dealer-heading">
  <div><div class="admin-dealer-kicker">SECURED TRADE ACCESS</div><h2>Dealer Management</h2><p>Create dealer credentials and set an independent website-price factor for every regular and gift size.</p></div>
  <a href="/dealer" target="_blank" rel="noopener">Open dealer sign-in ↗</a>
</div>
<div class="admin-dealer-layout">
  <form id="dealer-form" class="admin-dealer-form">
    <h3 id="dealer-form-title">Create dealer account</h3>
    <label>Dealer display name<input id="dealer-display-name" maxlength="120" placeholder="e.g. Mumbai Central Distributor" required></label>
    <label>Dealer login ID<input id="dealer-login-id" minlength="3" maxlength="64" pattern="[a-z0-9._-]+" placeholder="e.g. mumbai-distributor" required></label>
    <fieldset class="admin-dealer-factor-fieldset"><legend>Price factors by size</legend><p>Each value multiplies that size's current website selling price.</p><div class="admin-dealer-factor-grid">${DEALER_FACTOR_FIELDS.map(field => `<label><span>${field.label}<em>${field.group}</em></span><input id="dealer-factor-${field.key}" data-dealer-factor="${field.key}" type="number" min="0.10" max="1" step="0.01" value="${field.defaultValue.toFixed(2)}" required></label>`).join('')}</div><small>Example: 0.80 = 80%, 0.65 = 65%, and 0.60 = 60% of the website price.</small></fieldset>
    <label>Password <em id="dealer-password-optional"></em><div class="admin-dealer-password"><input id="dealer-password" type="text" minlength="10" placeholder="Minimum 10 characters" required><button id="generate-dealer-password" type="button">Generate</button></div><small>Save or share this once. Only its secure hash is stored and it cannot be retrieved later.</small></label>
    <label class="admin-dealer-check"><input id="dealer-active" type="checkbox" checked> Account active</label>
    <div id="dealer-form-message" class="admin-dealer-message"></div>
    <div class="admin-dealer-form-actions"><button id="save-dealer" type="submit">Create dealer</button><button id="cancel-dealer-edit" type="button" class="secondary hidden">Cancel edit</button></div>
  </form>
  <div class="admin-dealer-list"><div class="admin-dealer-list-head"><div><h3>Authorised accounts</h3><p><span id="active-dealer-count">0</span> active dealer accounts</p></div><button id="refresh-dealers" type="button">Refresh</button></div><div id="dealer-list-body" class="admin-dealer-table"></div></div>
</div>`;
dashboardEl.appendChild(section);
document.getElementById('dealer-form').addEventListener('submit', saveDealer);
document.getElementById('generate-dealer-password').addEventListener('click', generateDealerPassword);
document.getElementById('cancel-dealer-edit').addEventListener('click', resetDealerForm);
document.getElementById('refresh-dealers').addEventListener('click', loadDealers);
document.getElementById('dealer-login-id').addEventListener('input', event => { event.target.value = event.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''); });
}
function setDealerMessage(message = '', type = '') {
const node = document.getElementById('dealer-form-message');
if (!node) return;
node.textContent = message;
node.className = `admin-dealer-message ${type}`.trim();
}
function generateDealerPassword() {
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
const bytes = window.crypto.getRandomValues(new Uint8Array(16));
let value = 'Ee7!';
bytes.forEach(byte => { value += alphabet[byte % alphabet.length]; });
document.getElementById('dealer-password').value = value;
setDealerMessage('Strong password generated. Copy it before saving the account.', 'info');
}
function resetDealerForm() {
editingDealerId = null;
const form = document.getElementById('dealer-form');
if (!form) return;
form.reset();
DEALER_FACTOR_FIELDS.forEach(field => { document.getElementById(`dealer-factor-${field.key}`).value = field.defaultValue.toFixed(2); });
document.getElementById('dealer-active').checked = true;
document.getElementById('dealer-password').required = true;
document.getElementById('dealer-password-optional').textContent = '';
document.getElementById('dealer-form-title').textContent = 'Create dealer account';
document.getElementById('save-dealer').textContent = 'Create dealer';
document.getElementById('cancel-dealer-edit').classList.add('hidden');
setDealerMessage();
}
function renderDealers() {
const body = document.getElementById('dealer-list-body');
if (!body) return;
const active = adminDealers.filter(dealer => dealer.isActive).length;
document.getElementById('active-dealer-count').textContent = active;
body.innerHTML = adminDealers.map(dealer => `
<article class="admin-dealer-row ${dealer.isActive ? '' : 'inactive'}">
  <div class="admin-dealer-row-title"><div><strong>${escapeHtml(dealer.displayName)}</strong><code>${escapeHtml(dealer.dealerId)}</code></div><span class="${dealer.isActive ? 'active' : ''}">${dealer.isActive ? 'ACTIVE' : 'INACTIVE'}</span></div>
  <div class="admin-dealer-facts"><div><small>SIZE FACTORS</small><b>8 ml ${Number(dealer.priceFactors?.ml8 ?? dealer.priceFactor).toFixed(2)} · 50 ml ${Number(dealer.priceFactors?.ml50 ?? dealer.priceFactor).toFixed(2)} · 100 ml ${Number(dealer.priceFactors?.ml100 ?? dealer.priceFactor).toFixed(2)}</b><em>Regular and gift factors can be edited independently</em></div><div><small>LAST LOGIN</small><b>${dealer.lastLoginAt ? new Date(dealer.lastLoginAt).toLocaleString('en-IN') : 'Never'}</b><em>Updated ${new Date(dealer.updatedAt).toLocaleString('en-IN')}</em></div></div>
  <div class="admin-dealer-row-actions"><button type="button" onclick="editDealer('${dealer.id}')">Edit / reset password</button><button type="button" class="${dealer.isActive ? 'deactivate' : 'activate'}" onclick="toggleDealerStatus('${dealer.id}')">${dealer.isActive ? 'Deactivate' : 'Reactivate'}</button></div>
</article>`).join('') || '<div class="admin-dealer-empty">No dealer accounts yet. Create the first account using the form.</div>';
}
async function loadDealers() {
ensureDealerSection();
if (!adminToken) return;
const body = document.getElementById('dealer-list-body');
if (body && !adminDealers.length) body.innerHTML = '<div class="admin-dealer-empty">Loading dealer accounts…</div>';
try {
const { ok, body: response } = await adminFetch('/api/admin/dealers');
if (!ok) throw new Error(response.error || 'Unable to load dealer accounts.');
adminDealers = response.dealers || [];
renderDealers();
} catch (err) {
if (body) body.innerHTML = `<div class="admin-dealer-empty error">${escapeHtml(err.message)}</div>`;
}
}
function editDealer(id) {
const dealer = adminDealers.find(item => String(item.id) === String(id));
if (!dealer) return;
editingDealerId = String(dealer.id);
document.getElementById('dealer-display-name').value = dealer.displayName || '';
document.getElementById('dealer-login-id').value = dealer.dealerId || '';
DEALER_FACTOR_FIELDS.forEach(field => { document.getElementById(`dealer-factor-${field.key}`).value = Number(dealer.priceFactors?.[field.key] ?? dealer.priceFactor ?? field.defaultValue).toFixed(2); });
document.getElementById('dealer-active').checked = !!dealer.isActive;
document.getElementById('dealer-password').value = '';
document.getElementById('dealer-password').required = false;
document.getElementById('dealer-password-optional').textContent = '(leave blank to keep current password)';
document.getElementById('dealer-form-title').textContent = 'Edit dealer account';
document.getElementById('save-dealer').textContent = 'Save changes';
document.getElementById('cancel-dealer-edit').classList.remove('hidden');
setDealerMessage('Changing the password or deactivating the account revokes its current sessions.', 'info');
document.getElementById('dealer-management').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function saveDealer(event) {
event.preventDefault();
const button = document.getElementById('save-dealer');
const password = document.getElementById('dealer-password').value;
const payload = {
displayName: document.getElementById('dealer-display-name').value.trim(),
dealerId: document.getElementById('dealer-login-id').value.trim().toLowerCase(),
priceFactors: Object.fromEntries(DEALER_FACTOR_FIELDS.map(field => [field.key, Number(document.getElementById(`dealer-factor-${field.key}`).value)])),
isActive: document.getElementById('dealer-active').checked,
password
};
if (editingDealerId && !password) delete payload.password;
button.disabled = true;
setDealerMessage(editingDealerId ? 'Saving dealer changes…' : 'Creating secured dealer account…', 'info');
try {
const { ok, body } = await adminFetch(editingDealerId ? `/api/admin/dealers/${editingDealerId}` : '/api/admin/dealers', { method: editingDealerId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
if (!ok) throw new Error(body.error || 'Unable to save dealer account.');
const success = `${body.dealer.displayName} ${editingDealerId ? 'updated' : 'created'} successfully. Passwords are stored only as secure hashes.`;
resetDealerForm();
setDealerMessage(success, 'success');
await loadDealers();
} catch (err) { setDealerMessage(err.message, 'error'); }
finally { button.disabled = false; }
}
async function toggleDealerStatus(id) {
const dealer = adminDealers.find(item => String(item.id) === String(id));
if (!dealer) return;
try {
const { ok, body } = await adminFetch(`/api/admin/dealers/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isActive: !dealer.isActive }) });
if (!ok) throw new Error(body.error || 'Unable to update dealer status.');
await loadDealers();
} catch (err) { setDealerMessage(err.message, 'error'); }
}
const CARD_ASSET_BASE = `${BACKEND_BASE_URL}/card/`;
const CARD_PRODUCT_IMAGES = { attar_2ml: 'card2a.webp', attar_3ml: 'card3a.webp', perfume_8ml: 'card8p.webp' };
function renderAdminCardPreview(meta = {}, small = false) {
const names = meta.occasion === 'birthday'
? `${escapeHtml(meta.personName || 'Name')} ${meta.age ? '- ' + escapeHtml(meta.age) : ''}`
: meta.occasion === 'mehndi'
? `${escapeHtml(meta.brideName || 'Bride')} Ki Mehndi`
: `${escapeHtml(meta.brideName || 'Bride')} & ${escapeHtml(meta.groomName || 'Groom')}`;
const design = meta.design || `${meta.occasion || 'mehndi'}_bg1`;
const productImg = meta.productImage || CARD_PRODUCT_IMAGES[meta.productType] || 'card3a.webp';
return `
<div class="admin-card-preview ${small ? 'small' : ''}">
<img class="bg" src="${CARD_ASSET_BASE}${design}.png" onerror="this.style.display='none'">
<div class="txt">
<strong>${escapeHtml(meta.occasionLabel || meta.occasion || '')}</strong>
<div style="margin-top:6px;font-weight:bold;">${names}</div>
${small ? '' : `<div style="margin-top:8px;">${escapeHtml(meta.eventDate || '')}</div><div>${escapeHtml(meta.location || '')}</div><p style="margin-top:10px;line-height:1.4;">${escapeHtml(meta.message || '')}</p>`}
</div>
<img class="prod" src="${CARD_ASSET_BASE}${productImg}" onerror="this.style.display='none'">
</div>
`;
}
function renderCardOrdersTable() {
const tbody = document.getElementById('card-orders-tbody');
if (!tbody) return;
const cardOrders = orders.filter(order => order.orderType === 'perfume_card' || (order.items || []).some(item => item.itemType === 'perfume_card'));
tbody.innerHTML = cardOrders.map(order => {
const item = (order.items || []).find(i => i.itemType === 'perfume_card') || {};
const meta = item.cardMeta || order.cardMeta || {};
return `
<tr class="hover:bg-gray-50 border-b border-gray-100">
<td class="p-3 font-semibold monospace tiny">${escapeHtml(order.orderId || order._id)}</td>
<td class="p-3 tiny"><div class="font-semibold">${escapeHtml(order.name || '')}</div><div class="text-gray-500">${escapeHtml(order.buyerEmail || '')}</div></td>
<td class="p-3 tiny"><div class="flex gap-3 items-center">${renderAdminCardPreview(meta, true)}<div><div class="font-semibold">${escapeHtml(meta.occasionLabel || '')}</div><div>${escapeHtml(meta.productLabel || '')} x ${escapeHtml(meta.qty || 1)}</div><div>${escapeHtml(meta.message || '')}</div></div></div></td>
<td class="p-3 font-bold">${formatINR(order.total)}</td>
<td class="p-3"><button onclick="openOrderModal('${order._id || order.orderId}')" class="px-3 py-1 bg-black text-white rounded tiny hover:text-yellow-500">Open</button></td>
</tr>
`;
}).join('') || `<tr><td colspan="5" class="p-4 text-gray-500">No custom card orders yet.</td></tr>`;
}
btnLogin.addEventListener('click', async ()=> {
const email = document.getElementById('admin-email').value.trim();
const password = document.getElementById('admin-password').value.trim();
if (!email || !password) return;
try {
btnLogin.disabled = true; loginMsg.textContent = 'Signing in...';
const res = await adminBackendFetch('/api/admin/login', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ email, password }) });
const d = await res.json();
if (!res.ok || !d.success) throw new Error(d.error || 'Login failed');
adminToken = d.token;
localStorage.setItem(ADMIN_TOKEN_KEY, adminToken);
adminSessionInvalidated = false;
adminPageInitializing = false;
adminInitialLoadDone = false;
loginMsg.textContent = '';
loginMsg.style.color = '';
setAuthUI();
await initData();
} catch (err) { loginMsg.textContent = err.message; loginMsg.style.color = 'red'; }
finally { btnLogin.disabled = false; }
});
btnLogout.addEventListener('click', logoutAdmin);
function logoutAdmin() {
localStorage.removeItem(ADMIN_TOKEN_KEY);
adminToken = null;
adminSessionInvalidated = false;
adminPageInitializing = false;
adminInitialLoadDone = false;
if (orderNotificationPoller) {
clearInterval(orderNotificationPoller);
orderNotificationPoller = null;
}
if (adminReconnectTimer) {
clearTimeout(adminReconnectTimer);
adminReconnectTimer = null;
}
setAuthUI();
}
async function initData() {
if (!adminToken) return;
if ('Notification' in window && Notification.permission === 'default') {
setTimeout(() => Notification.requestPermission().catch(() => {}), 1500);
}
setAdminLoading(true);
try {
adminCapabilities = await loadAdminCapabilities();
await Promise.allSettled(ADMIN_DEDICATED_PAGE ? [loadDashboard()] : [loadDashboard(), loadOrders()]);
adminInitialLoadDone = true;
setAdminLoading(false);
const secondaryLoads = ADMIN_DEDICATED_PAGE
? (ANALYTICS_PAGE ? [loadVisitorAnalytics()] : [])
: [loadUsers(), loadCoupons(), loadOffers(), loadBundleRules(), loadDealers(), loadVisitorAnalytics(), loadWhatsAppCampaigns(), loadEmailCampaigns()];
Promise.allSettled(secondaryLoads)
.then(() => { if (ANALYTICS_PAGE) finalizeAnalyticsPage(); else if (PRODUCT_CATALOGUE_PAGE) finalizeProductCataloguePage(); else ensureAdminTabs(); })
.catch(err => console.warn('Secondary admin data load failed:', err));
loadHardcodedProducts()
.then(() => loadAdminProducts())
.catch(err => console.warn('Catalogue background load failed:', err));
} catch (err) {
console.error('Admin initialization error:', err);
} finally {
setAdminLoading(false);
}
if (!orderNotificationPoller) {
orderNotificationPoller = setInterval(() => {
if (adminToken) loadOrders();
}, 30000);
}
}
async function initializeAdminPage() {
if (adminPageInitializing) return;
setAuthUI();
if (!adminToken) return;
adminPageInitializing = true;
setAdminLoading(true);
try {
const sessionValid = await validateAdminSession();
if (sessionValid === true) {
if (adminReconnectTimer) {
clearTimeout(adminReconnectTimer);
adminReconnectTimer = null;
}
await initData();
return;
}
if (sessionValid === null) {
if (adminStatus) adminStatus.textContent = 'Connecting to server...';
if (!adminReconnectTimer) {
adminReconnectTimer = setTimeout(() => {
adminReconnectTimer = null;
ensureAdvancedAnalytics();
ensureDealerSection();
initializeAdminPage();
}, 3000);
}
return;
}
setAdminLoading(false);
} finally {
adminPageInitializing = false;
}
}
ensureDealerSection();
initializeAdminPage();
function setAdminLoading(isLoading) {
const label = document.getElementById('admin-status');
if (label && adminToken) label.textContent = isLoading ? 'Loading dashboard...' : 'Authenticated';
}
async function loadDashboard() {
try {
ensureAdvancedAnalytics();
const errorNode = document.getElementById('analytics-error');
if (errorNode) { errorNode.textContent = ''; errorNode.classList.remove('show'); }
const qs = new URLSearchParams();
if (dateFilter.startDate) qs.append('startDate', dateFilter.startDate);
if (dateFilter.endDate) qs.append('endDate', dateFilter.endDate);
const { ok, body } = await adminFetch(`/api/admin/dashboard?${qs.toString()}`);
if (!ok) throw new Error(body.error || 'Unable to load analytics data.');
document.getElementById('kpi-sales').textContent = formatINR(body.monthlySales || 0);
document.getElementById('kpi-orders').textContent = body.monthlyOrders||0;
document.getElementById('kpi-aov').textContent = formatINR(body.avgOrderValue||0);
document.getElementById('kpi-pending').textContent = body.pendingCount||0;
document.getElementById('kpi-success').textContent = body.successCount||0;
renderSalesChart(body);
renderStatusChart(body.ordersByStatus || {});
renderAdvancedAnalytics(body);
const tbody = document.getElementById('top-products-tbody');
tbody.innerHTML = (body.topProducts || []).map(p => `
<tr class="hover:bg-gray-50 border-b border-gray-100">
<td class="p-3 font-semibold text-sm">${p._id}</td>
<td class="p-3 text-sm">${p.totalSold} Units</td>
<td class="p-3 font-bold text-yellow-600 text-sm">${formatINR(p.revenue)}</td>
</tr>
`).join('') || '<tr><td colspan="3" class="p-6 text-center text-gray-500">No completed product sales in this reporting period.</td></tr>';
} catch (err) {
console.error('Analytics load failed:', err);
const errorNode = document.getElementById('analytics-error');
if (errorNode) { errorNode.textContent = err.message || 'Analytics could not be loaded. Please retry.'; errorNode.classList.add('show'); }
}
}
function chartAvailable() {
const available = typeof window.Chart === 'function';
if (!available) {
const errorNode = document.getElementById('analytics-error');
if (errorNode) { errorNode.textContent = 'The chart library did not load. Check the network connection and refresh the admin page.'; errorNode.classList.add('show'); }
}
return available;
}
function renderSalesChart(body) {
const view = document.getElementById('chart-view')?.value || 'month';
const source = view === 'state' ? (body.salesByState || []) : (body.salesByMonth || []);
const labels = source.map(x => x.label);
const values = source.map(x => Number(x.total || 0));
const ctx = document.getElementById('salesChart');
if (!ctx || !chartAvailable()) return;
if (salesChart) salesChart.destroy();
salesChart = new Chart(ctx, {
type: 'bar',
data: {
labels,
datasets: [{ label: 'Revenue', data: values, backgroundColor: '#eab308' }]
},
options: {
responsive: true,
maintainAspectRatio: false,
plugins: { legend: { display: false } },
scales: { y: { beginAtZero: true } }
}
});
}
function renderStatusChart(statuses) {
const labels = Object.keys(statuses);
const values = Object.values(statuses);
const ctx = document.getElementById('statusChart');
if (!ctx || !chartAvailable()) return;
if (statusChart) statusChart.destroy();
statusChart = new Chart(ctx, {
type: 'doughnut',
data: {
labels,
datasets: [{ data: values, backgroundColor: ['#facc15', '#22c55e', '#3b82f6', '#f97316', '#ef4444', '#64748b'] }]
},
options: { responsive: true, maintainAspectRatio: false }
});
document.getElementById('status-legend').innerHTML = labels.map((label, i) =>
`<div class="flex justify-between border-b py-1"><span>${escapeHtml(label)}</span><strong>${values[i]}</strong></div>`
).join('');
}
function renderAdvancedAnalytics(body) {
document.getElementById('analytics-total-orders').textContent = Number(body.totalOrders || 0).toLocaleString('en-IN');
document.getElementById('analytics-repeat-customers').textContent = Number(body.repeatCustomers || 0).toLocaleString('en-IN');
document.getElementById('analytics-repeat-rate').textContent = `${Number(body.repeatCustomerRate || 0)}% of customers`;
document.getElementById('analytics-cancel-rate').textContent = `${Number(body.cancellationRate || 0)}%`;
const period = body.analyticsPeriod || {};
if (period.from && period.to) document.getElementById('analytics-period-label').textContent = `${new Date(period.from).toLocaleDateString('en-IN')} — ${new Date(period.to).toLocaleDateString('en-IN')}`;
if (!chartAvailable()) return;
const colors = ['#eab308','#166534','#2563eb','#ea580c','#9333ea','#0891b2','#dc2626','#64748b'];
const daily = body.ordersByDay || [];
const dailyCanvas = document.getElementById('dailyOrdersChart');
if (dailyOrdersChart) dailyOrdersChart.destroy();
dailyOrdersChart = new Chart(dailyCanvas, {type:'line',data:{labels:daily.map(item=>item.label),datasets:[{label:'Revenue',data:daily.map(item=>Number(item.revenue||0)),borderColor:'#ca8a04',backgroundColor:'rgba(234,179,8,.15)',fill:true,tension:.35,pointRadius:2,yAxisID:'revenue'},{label:'Orders',data:daily.map(item=>Number(item.orders||0)),borderColor:'#166534',backgroundColor:'#166534',tension:.35,pointRadius:2,yAxisID:'orders'}]},options:{responsive:true,maintainAspectRatio:false,interaction:{mode:'index',intersect:false},plugins:{legend:{position:'bottom',labels:{usePointStyle:true,boxWidth:7}},tooltip:{callbacks:{label:context=>context.dataset.label==='Revenue'?` Revenue: ${formatINR(context.raw)}`:` Orders: ${context.raw}`}}},scales:{revenue:{beginAtZero:true,position:'left',grid:{color:'rgba(148,163,184,.15)'},ticks:{callback:value=>'₹'+Number(value).toLocaleString('en-IN')}},orders:{beginAtZero:true,position:'right',grid:{display:false},ticks:{precision:0}}}}});
const top = (body.topProducts || []).slice(0,7).reverse();
const productCanvas = document.getElementById('productPerformanceChart');
if (productPerformanceChart) productPerformanceChart.destroy();
productPerformanceChart = new Chart(productCanvas,{type:'bar',data:{labels:top.map(item=>item._id),datasets:[{label:'Units sold',data:top.map(item=>Number(item.totalSold||0)),backgroundColor:top.map((_,index)=>index===top.length-1?'#eab308':'#172019'),borderRadius:4}]},options:{indexAxis:'y',responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:{callbacks:{afterLabel:context=>`Revenue: ${formatINR(top[context.dataIndex]?.revenue||0)}`}}},scales:{x:{beginAtZero:true,ticks:{precision:0},grid:{color:'rgba(148,163,184,.15)'}},y:{grid:{display:false}}}}});
const payments = body.paymentMethods || [];
const paymentCanvas = document.getElementById('paymentMixChart');
if (paymentMixChart) paymentMixChart.destroy();
paymentMixChart = new Chart(paymentCanvas,{type:'doughnut',data:{labels:payments.map(item=>item.label),datasets:[{data:payments.map(item=>Number(item.count||0)),backgroundColor:colors,borderColor:'#fff',borderWidth:3,hoverOffset:6}]},options:{responsive:true,maintainAspectRatio:false,cutout:'66%',plugins:{legend:{position:'bottom',labels:{usePointStyle:true,boxWidth:7,padding:12}}}}});
const bands = body.orderValueBands || [];
const valueCanvas = document.getElementById('orderValueChart');
if (orderValueChart) orderValueChart.destroy();
orderValueChart = new Chart(valueCanvas,{type:'bar',data:{labels:bands.map(item=>item.label),datasets:[{label:'Orders',data:bands.map(item=>Number(item.count||0)),backgroundColor:['#d6a900','#b68b00','#8a6800','#172019'],borderRadius:5}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{beginAtZero:true,ticks:{precision:0},grid:{color:'rgba(148,163,184,.15)'}},x:{grid:{display:false}}}}});
}
function ensureVisitorAnalyticsUI(){if(document.getElementById('visitor-analytics-section'))return;const heading=[...document.querySelectorAll('h2')].find(node=>node.textContent.includes('Business Overview'));heading?.insertAdjacentHTML('beforebegin',`<section id="visitor-analytics-section" class="mt-7"><div class="flex items-end justify-between gap-3 mb-3"><div><h2 class="text-xl font-bold text-gray-800">Website Visitors & Search Activity</h2><p class="text-xs text-gray-500 mt-1">Protected first-party visitor sessions, catalogue searches and live product activity.</p></div><button onclick="loadVisitorAnalytics()" class="px-3 py-2 border rounded tiny font-bold bg-white">Refresh</button></div><div class="grid grid-cols-1 md:grid-cols-3 gap-4"><div class="card p-4 border-l-4 border-yellow-500"><span class="tiny uppercase text-gray-500">Visitors today</span><b id="visitor-today" class="block text-2xl mt-1">0</b></div><div class="card p-4 border-l-4 border-blue-500"><span class="tiny uppercase text-gray-500">Unique visitors (30 days)</span><b id="visitor-month" class="block text-2xl mt-1">0</b></div><div class="card p-4 border-l-4 border-green-500"><span class="tiny uppercase text-gray-500">Real product viewers now</span><b id="visitor-live" class="block text-2xl mt-1">0</b></div></div><div class="grid grid-cols-1 xl:grid-cols-2 gap-4 mt-4"><div class="card p-5"><h3 class="font-bold mb-3">Recent visitor sessions</h3><div class="overflow-auto max-h-80"><table class="w-full text-left"><thead class="bg-gray-100 tiny uppercase"><tr><th class="p-2">Last seen</th><th class="p-2">IP / location</th><th class="p-2">Activity</th></tr></thead><tbody id="visitor-recent-rows"></tbody></table></div></div><div class="card p-5"><h3 class="font-bold mb-3">What customers searched</h3><div id="visitor-searches" class="space-y-2"></div><h3 class="font-bold mt-5 mb-3">Products being viewed now</h3><div id="visitor-products" class="space-y-2"></div></div></div></section>`);}
async function loadVisitorAnalytics(){ensureVisitorAnalyticsUI();try{const{ok,body}=await adminFetch('/api/admin/analytics/visitors?days=30');if(!ok)throw new Error(body.error||'Could not load visitor analytics');document.getElementById('visitor-today').textContent=body.summary?.todayVisitors||0;document.getElementById('visitor-month').textContent=body.summary?.visitors||0;document.getElementById('visitor-live').textContent=body.summary?.currentProductViewers||0;document.getElementById('visitor-recent-rows').innerHTML=(body.recentVisitors||[]).map(item=>{const ip=item.ipAddress||item.maskedIp||'Unavailable';const isLocal=ip==='::1'||ip==='127.0.0.1'||ip.startsWith('192.168.')||ip.startsWith('10.');const location=[item.city,item.region,item.postalCode,item.country].filter(Boolean).join(', ')||(isLocal?'Local / internal network':(item.ipAddress?'Approximate location unavailable':'Historical record — full IP/location was not stored'));return `<tr class="border-b"><td class="p-2 tiny whitespace-nowrap">${new Date(item.lastSeenAt).toLocaleString('en-IN')}</td><td class="p-2 tiny"><b class="break-all" title="${escapeHtml(ip)}">${escapeHtml(ip)}</b><div class="text-gray-500">${escapeHtml(location)}</div>${item.timezone?`<div class="text-gray-400">${escapeHtml(item.timezone)}</div>`:''}</td><td class="p-2 tiny"><b>${item.events||0} events</b><div class="text-gray-500">${item.searches||0} searches · ${escapeHtml(item.lastPath||'/')}</div></td></tr>`}).join('')||'<tr><td colspan="3" class="p-3 text-gray-500">No visitor data yet.</td></tr>';document.getElementById('visitor-searches').innerHTML=(body.topSearches||[]).slice(0,12).map((item,index)=>`<div class="flex items-center justify-between border rounded p-2"><span class="text-sm"><b class="text-yellow-700 mr-2">${index+1}</b>${escapeHtml(item._id)}</span><strong class="tiny">${item.count} searches</strong></div>`).join('')||'<p class="tiny text-gray-500">No catalogue searches recorded yet.</p>';document.getElementById('visitor-products').innerHTML=(body.activeProducts||[]).map(item=>`<div class="flex items-center justify-between border rounded p-2"><span class="text-sm">${escapeHtml(item.productName||item._id)}</span><strong class="tiny text-green-700">${item.realCount} live</strong></div>`).join('')||'<p class="tiny text-gray-500">No active product pages right now.</p>';}catch(err){const rows=document.getElementById('visitor-recent-rows');if(rows)rows.innerHTML=`<tr><td colspan="3" class="p-3 text-red-600">${escapeHtml(err.message)}</td></tr>`;}}
let whatsappCampaignState = null;
function ensureWhatsAppCampaignUI(){
if (ADMIN_DEDICATED_PAGE) return;
if(document.getElementById('whatsapp-campaign-section')){loadWhatsAppPopupSetting();return;}
const heading=[...document.querySelectorAll('h2')].find(node=>node.textContent.includes('Discount Coupons'));
heading?.insertAdjacentHTML('beforebegin',`<section id="whatsapp-campaign-section" class="mt-8"><div class="flex flex-col md:flex-row md:items-end justify-between gap-3 mb-3"><div><h2 class="text-xl font-bold text-gray-800"><i class="fab fa-whatsapp text-green-600 mr-2"></i>WhatsApp Offers</h2><p class="text-xs text-gray-500 mt-1">Queue an approved Meta template only for customers with active WhatsApp consent.</p></div><button type="button" onclick="loadWhatsAppCampaigns()" class="px-3 py-2 border rounded tiny font-bold bg-white">Refresh</button></div><div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4"><div class="card p-4 border-l-4 border-green-500"><span class="tiny uppercase text-gray-500">Opted-in customers</span><b id="wa-active-consents" class="block text-2xl mt-1">0</b></div><div class="card p-4 border-l-4 border-yellow-500"><span class="tiny uppercase text-gray-500">Pending jobs</span><b id="wa-pending-jobs" class="block text-2xl mt-1">0</b></div><div class="card p-4 border-l-4 border-blue-500"><span class="tiny uppercase text-gray-500">Sent jobs</span><b id="wa-sent-jobs" class="block text-2xl mt-1">0</b></div><div class="card p-4 border-l-4 border-gray-500"><span class="tiny uppercase text-gray-500">Runtime</span><b id="wa-runtime-mode" class="block text-sm mt-2">Loading...</b></div></div><div id="wa-runtime-note" class="hidden mb-4 rounded border p-3 text-sm"></div><div class="grid grid-cols-1 xl:grid-cols-3 gap-4"><div class="card p-5 xl:col-span-1"><h3 class="font-bold text-lg">Create offer campaign</h3><p class="tiny text-gray-500 mt-1 mb-4">Template: <code id="wa-template-name">ee_marketing_offer</code></p><label class="block tiny font-bold mb-1">INTERNAL CAMPAIGN NAME</label><input id="wa-campaign-name" maxlength="120" placeholder="September fragrance offer" class="w-full p-2 border rounded mb-3 outline-none focus:border-green-600"><label class="block tiny font-bold mb-1">OFFER MESSAGE</label><textarea id="wa-offer-text" maxlength="240" rows="3" placeholder="Get ₹150 off selected fragrances" class="w-full p-2 border rounded mb-3 outline-none focus:border-green-600" oninput="updateWhatsAppCampaignPreview()"></textarea><div class="grid grid-cols-2 gap-2"><div><label class="block tiny font-bold mb-1">COUPON CODE</label><input id="wa-coupon-code" maxlength="40" placeholder="SAVE150" class="w-full p-2 border rounded mb-3 uppercase" oninput="updateWhatsAppCampaignPreview()"></div><div><label class="block tiny font-bold mb-1">EXPIRY TEXT</label><input id="wa-expiry-text" maxlength="80" placeholder="30 September" class="w-full p-2 border rounded mb-3" oninput="updateWhatsAppCampaignPreview()"></div></div><label class="block tiny font-bold mb-1">WEBSITE LINK</label><input id="wa-destination-url" value="/collections" maxlength="1000" class="w-full p-2 border rounded mb-3" oninput="updateWhatsAppCampaignPreview()"><label class="block tiny font-bold mb-1">SEND NOW OR SCHEDULE</label><input id="wa-scheduled-at" type="datetime-local" class="w-full p-2 border rounded mb-3"><div class="rounded border border-green-200 bg-green-50 p-3 mb-3"><div class="tiny font-bold text-green-800 mb-1">MESSAGE PREVIEW</div><p id="wa-message-preview" class="text-sm whitespace-pre-line"></p></div><label class="flex items-start gap-2 tiny mb-3"><input id="wa-confirm-campaign" type="checkbox" class="mt-1 accent-green-600"><span>I confirm this offer uses the approved Meta template and should go only to opted-in customers.</span></label><button id="wa-queue-button" type="button" onclick="queueWhatsAppCampaign()" class="w-full bg-green-700 text-white px-4 py-3 rounded font-bold hover:bg-green-800">Queue WhatsApp Offer</button><p id="wa-campaign-msg" class="text-xs mt-2"></p></div><div class="card p-5 xl:col-span-2"><div class="flex items-center justify-between gap-3"><div><h3 class="font-bold text-lg">Campaign history</h3><p class="tiny text-gray-500">Meta delivery states update through the configured webhook.</p></div></div><div id="wa-campaign-list" class="space-y-3 mt-4"></div><h3 class="font-bold mt-6 mb-2">Recent active subscribers</h3><div id="wa-subscriber-list" class="grid grid-cols-1 md:grid-cols-2 gap-2"></div></div></div></section>`);
const popupNote=document.getElementById('wa-runtime-note');popupNote?.insertAdjacentHTML('afterend',`<div id="wa-popup-setting" class="rounded border border-gray-200 bg-white p-3 mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"><label class="flex items-start gap-2 text-sm"><input id="wa-popup-enabled" type="checkbox" class="mt-1 accent-green-600" onchange="updateWhatsAppPopupSetting(this.checked)"><span><b>Storefront WhatsApp signup popup</b><small class="block text-xs text-gray-500 mt-1">Keep this off while testing. Turn it on when you want visitors to see the number and ₹100 offer form.</small></span></label><span id="wa-popup-setting-msg" class="text-xs text-gray-500">Loading...</span></div>`);loadWhatsAppPopupSetting();updateWhatsAppCampaignPreview();
}
function updateWhatsAppCampaignPreview(){const offer=document.getElementById('wa-offer-text')?.value.trim()||'[offer details]';const code=document.getElementById('wa-coupon-code')?.value.trim().toUpperCase()||'[coupon]';const expiry=document.getElementById('wa-expiry-text')?.value.trim()||'[expiry]';const destination=document.getElementById('wa-destination-url')?.value.trim()||'/collections';const preview=document.getElementById('wa-message-preview');if(preview)preview.textContent=`Hi [Customer], ${offer}. Use code ${code} before ${expiry}. Shop now: ${destination}\n\nReply STOP to opt out.`;}
function whatsappJobTotal(campaigns,status){return(campaigns||[]).reduce((sum,item)=>sum+Number(item.jobs?.[status]||0),0);}
async function loadWhatsAppPopupSetting(){const checkbox=document.getElementById('wa-popup-enabled');const msg=document.getElementById('wa-popup-setting-msg');if(!checkbox||!msg)return;try{const{ok,body}=await adminFetch('/api/admin/whatsapp/popup-setting');if(!ok)throw new Error(body.error||'Could not load popup setting');adminCapabilities={...adminCapabilities,adminWhatsAppPopupSetting:true};checkbox.disabled=false;checkbox.checked=body.enabled===true;msg.textContent=checkbox.checked?'Currently ON':'Currently OFF';msg.className=`text-xs ${checkbox.checked?'text-green-700':'text-gray-500'}`;}catch(error){checkbox.disabled=true;msg.textContent=error.message;msg.className='text-xs text-red-600';}}
async function updateWhatsAppPopupSetting(enabled){const checkbox=document.getElementById('wa-popup-enabled');const msg=document.getElementById('wa-popup-setting-msg');if(!checkbox||!msg)return;checkbox.disabled=true;msg.textContent='Saving...';msg.className='text-xs text-gray-500';try{const{ok,body}=await adminFetch('/api/admin/whatsapp/popup-setting',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:Boolean(enabled)})});if(!ok)throw new Error(body.error||'Could not update popup setting');checkbox.checked=body.enabled===true;msg.textContent=body.enabled?'Currently ON':'Currently OFF';msg.className=`text-xs ${body.enabled?'text-green-700':'text-gray-500'}`;}catch(error){checkbox.checked=!enabled;msg.textContent=error.message;msg.className='text-xs text-red-600';}finally{checkbox.disabled=false;}}
async function loadWhatsAppCampaigns(){ensureWhatsAppCampaignUI();const list=document.getElementById('wa-campaign-list');if(!adminCapabilities?.adminWhatsAppCampaigns){if(list)list.innerHTML='<p class="text-amber-700 text-sm">Deploy the latest backend to enable WhatsApp campaigns.</p>';return;}try{const{ok,body}=await adminFetch('/api/admin/whatsapp/campaigns');if(!ok)throw new Error(body.error||'Could not load WhatsApp campaigns');whatsappCampaignState=body;const campaigns=body.campaigns||[];document.getElementById('wa-active-consents').textContent=Number(body.activeConsents||0).toLocaleString('en-IN');document.getElementById('wa-pending-jobs').textContent=whatsappJobTotal(campaigns,'pending').toLocaleString('en-IN');document.getElementById('wa-sent-jobs').textContent=whatsappJobTotal(campaigns,'sent').toLocaleString('en-IN');document.getElementById('wa-template-name').textContent=body.config?.templateName||'Not configured';document.getElementById('wa-runtime-mode').textContent=body.config?.dryRun?'DRY RUN':(body.config?.workerEnabled?'LIVE':'PAUSED');const note=document.getElementById('wa-runtime-note');const problems=[];if(!body.config?.enabled)problems.push('WHATSAPP_ENABLED is false.');if(body.config?.mode!=='cloud_api')problems.push('WHATSAPP_MODE must be cloud_api.');if(!body.config?.workerEnabled)problems.push('The worker is disabled, so queued jobs will remain pending.');if(body.config?.dryRun)problems.push('Dry-run is active: jobs will be evaluated but Meta will not send messages.');note.textContent=problems.join(' ');note.className=`mb-4 rounded border p-3 text-sm ${problems.length?'border-amber-300 bg-amber-50 text-amber-800':'border-green-300 bg-green-50 text-green-800'}`;list.innerHTML=campaigns.map(item=>{const jobs=item.jobs||{};const waiting=Number(jobs.pending||0)+Number(jobs.processing||0);const delivered=Number(jobs.delivery_delivered||0);const read=Number(jobs.delivery_read||0);return `<article class="border rounded-lg p-4"><div class="flex flex-col md:flex-row md:items-start justify-between gap-3"><div><div class="flex flex-wrap items-center gap-2"><b>${escapeHtml(item.name)}</b><code class="tiny bg-gray-100 px-2 py-1 rounded">${escapeHtml(item.couponCode)}</code><span class="tiny ${item.status==='cancelled'?'text-red-600':'text-green-700'}">${escapeHtml(item.status)}</span>${item.dryRunAtCreation?'<span class="tiny text-amber-700">created in dry-run</span>':''}</div><p class="text-sm mt-2">${escapeHtml(item.offerText)}</p><p class="tiny text-gray-500 mt-1">${new Date(item.scheduledAt).toLocaleString('en-IN')} · ${item.recipientCount} recipients · ${escapeHtml(item.templateName)}</p><p class="tiny mt-2">Pending ${waiting} · Sent ${Number(jobs.sent||0)} · Delivered ${delivered} · Read ${read} · Failed ${Number(jobs.failed||0)} · Dry-run ${Number(jobs.dry_run||0)} · Cancelled ${Number(jobs.cancelled||0)}</p></div>${item.status==='queued'&&waiting?`<button onclick="cancelWhatsAppCampaign('${item._id}')" class="px-3 py-2 border border-red-200 text-red-700 rounded tiny font-bold">Cancel pending</button>`:''}</div></article>`}).join('')||'<p class="text-sm text-gray-500">No WhatsApp offer campaigns have been created.</p>';document.getElementById('wa-subscriber-list').innerHTML=(body.recentConsents||[]).map(item=>`<div class="border rounded p-3"><b class="text-sm">${escapeHtml(item.normalizedPhone)}</b><div class="tiny text-gray-500">Opted in ${item.optInAt?new Date(item.optInAt).toLocaleString('en-IN'):'—'} · ${escapeHtml(item.optInSource||'website')}</div></div>`).join('')||'<p class="tiny text-gray-500">No active WhatsApp subscribers.</p>';const queue=document.getElementById('wa-queue-button');queue.disabled=!body.config?.enabled||body.config?.mode!=='cloud_api'||!body.activeConsents;queue.classList.toggle('opacity-50',queue.disabled);}catch(error){if(list)list.innerHTML=`<p class="text-red-600 text-sm">${escapeHtml(error.message)}</p>`;}}
async function queueWhatsAppCampaign(){const msg=document.getElementById('wa-campaign-msg');const payload={name:document.getElementById('wa-campaign-name').value.trim(),offerText:document.getElementById('wa-offer-text').value.trim(),couponCode:document.getElementById('wa-coupon-code').value.trim(),expiryText:document.getElementById('wa-expiry-text').value.trim(),destinationUrl:document.getElementById('wa-destination-url').value.trim(),scheduledAt:document.getElementById('wa-scheduled-at').value||null,confirm:document.getElementById('wa-confirm-campaign').checked};if(!payload.name||!payload.offerText||!payload.couponCode||!payload.expiryText){msg.textContent='Complete the campaign name, offer, coupon and expiry.';msg.className='text-xs mt-2 text-red-600';return;}if(!payload.confirm){msg.textContent='Confirm the consent/template checkbox before queueing.';msg.className='text-xs mt-2 text-red-600';return;}const recipients=Number(whatsappCampaignState?.activeConsents||0);if(!confirm(`Queue this approved-template offer for ${recipients} opted-in customer${recipients===1?'':'s'}?`))return;const button=document.getElementById('wa-queue-button');button.disabled=true;msg.textContent='Queueing campaign safely...';msg.className='text-xs mt-2 text-gray-600';try{const{ok,body}=await adminFetch('/api/admin/whatsapp/campaigns',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});if(!ok)throw new Error(body.error||'Could not queue campaign');msg.textContent=`${body.message} ${body.recipients} recipient${body.recipients===1?'':'s'}.`;msg.className='text-xs mt-2 text-green-700';document.getElementById('wa-confirm-campaign').checked=false;await loadWhatsAppCampaigns();}catch(error){msg.textContent=error.message;msg.className='text-xs mt-2 text-red-600';}finally{const config=whatsappCampaignState?.config||{};button.disabled=!config.enabled||config.mode!=='cloud_api'||!Number(whatsappCampaignState?.activeConsents||0);button.classList.toggle('opacity-50',button.disabled);}}
async function cancelWhatsAppCampaign(id){if(!confirm('Cancel every pending job in this campaign? Already-sent messages cannot be recalled.'))return;const{ok,body}=await adminFetch(`/api/admin/whatsapp/campaigns/${id}/cancel`,{method:'POST'});if(!ok)return alert(body.error||'Could not cancel campaign');await loadWhatsAppCampaigns();}
function ensurePromotionAdminUI() {
const couponButton = document.querySelector('button[onclick="createCoupon()"]');
if (couponButton && !document.getElementById('c-description')) {
couponButton.id = 'c-submit';
couponButton.insertAdjacentHTML('beforebegin', `
<textarea id="c-description" rows="2" placeholder="Short checkout description" class="w-full p-2 border rounded mb-3 outline-none focus:border-yellow-500"></textarea>
<label class="flex items-center gap-2 text-sm mb-2"><input id="c-gift-enabled" type="checkbox" onchange="toggleCouponGiftFields()" class="accent-yellow-500"> Add a free gift above a cart value</label>
<div id="c-gift-fields" class="hidden border rounded p-3 mb-3"><label class="block text-xs font-semibold mb-1">Minimum cart value for gift (₹)</label><input id="c-gift-min" type="number" min="0" placeholder="899" class="w-full p-2 border rounded mb-2"><label class="block text-xs font-semibold mb-1">Gift product (optional; blank = surprise gift)</label><select id="c-gift-product" class="w-full p-2 border rounded mb-2"><option value="">Surprise gift (no product shown)</option></select><label class="block text-xs font-semibold mb-1">Displayed gift worth (₹)</label><input id="c-gift-worth" type="number" min="0" placeholder="150" class="w-full p-2 border rounded"><p class="text-xs text-gray-500 mt-2">Checkout will show the gift and its stated value after the threshold is reached.</p></div>
<p class="text-xs text-gray-500 mb-1">Coupon dates use India Standard Time (IST).</p>
<div class="grid grid-cols-2 gap-2 mb-3"><input id="c-start" type="datetime-local" title="Start date (IST)" class="p-2 border rounded text-xs"><input id="c-end" type="datetime-local" title="End date (IST)" class="p-2 border rounded text-xs"></div>
<label class="flex items-center gap-2 text-sm mb-2"><input id="c-visible" type="checkbox" class="accent-yellow-500"> Show coupon in checkout suggestions</label>
<label class="flex items-center gap-2 text-sm mb-2"><input id="c-ribbon" type="checkbox" class="accent-yellow-500"> Show coupon on homepage ribbon</label>
<label class="flex items-center gap-2 text-sm mb-4"><input id="c-active" type="checkbox" class="accent-yellow-500" checked> Coupon is active</label>`);
couponButton.insertAdjacentHTML('afterend','<button id="c-cancel-edit" type="button" onclick="cancelCouponEdit()" class="hidden w-full mt-2 border px-4 py-2 rounded font-semibold">Cancel edit</button>');
}
if (!document.getElementById('offers-admin-section')) {
const couponHeading = [...document.querySelectorAll('h2')].find(node => node.textContent.includes('Discount Coupons'));
const couponGrid = couponHeading?.nextElementSibling;
couponGrid?.insertAdjacentHTML('afterend', `<section id="offers-admin-section"><h2 class="text-xl font-bold text-gray-800 mt-8">Offers & Promotions</h2><div class="grid grid-cols-1 lg:grid-cols-3 gap-6"><div class="card p-6"><h3 id="o-form-title" class="text-lg font-bold mb-4">Create Working Offer</h3><input id="o-name" placeholder="Offer name" class="w-full p-2 border rounded mb-3"><input id="o-code" placeholder="Offer code" class="w-full p-2 border rounded mb-3 uppercase"><textarea id="o-description" rows="2" placeholder="Customer-facing description" class="w-full p-2 border rounded mb-3"></textarea><select id="o-type" onchange="syncOfferForm()" class="w-full p-2 border rounded mb-3"><option value="buy_x_get_y">Buy X Get Y</option><option value="percentage">Percentage discount</option><option value="fixed">Fixed discount</option></select><div id="o-quantity-fields" class="grid grid-cols-2 gap-2 mb-3"><input id="o-required" type="number" min="1" placeholder="Buy quantity" class="p-2 border rounded"><input id="o-free" type="number" min="1" placeholder="Free quantity" class="p-2 border rounded"></div><div id="o-discount-fields" class="hidden mb-3"><input id="o-discount" type="number" min="0" placeholder="Discount value" class="w-full p-2 border rounded"></div><input id="o-min" type="number" min="0" placeholder="Minimum cart value" class="w-full p-2 border rounded mb-3"><input id="o-categories" placeholder="Categories (comma separated)" class="w-full p-2 border rounded mb-3"><input id="o-products" placeholder="Product IDs (optional, comma separated)" class="w-full p-2 border rounded mb-3"><input id="o-variants" placeholder="Variant keys e.g. 30ml, 30mlgift" class="w-full p-2 border rounded mb-3"><select id="o-eligibility" class="w-full p-2 border rounded mb-3"><option value="all">All customers</option><option value="first_order">First-order customers only</option></select><div class="grid grid-cols-2 gap-2 mb-3"><input id="o-start" type="datetime-local" class="p-2 border rounded text-xs"><input id="o-end" type="datetime-local" class="p-2 border rounded text-xs"></div><input id="o-priority" type="number" value="0" placeholder="Priority" class="w-full p-2 border rounded mb-3"><label class="flex items-center gap-2 text-sm mb-2"><input id="o-popup" type="checkbox" class="accent-yellow-500"> Show in offer popup</label><label class="flex items-center gap-2 text-sm mb-4"><input id="o-active" type="checkbox" class="accent-yellow-500" checked> Active and enforced at checkout</label><button id="o-submit" onclick="createOffer()" class="w-full bg-black text-white px-4 py-2 rounded font-semibold hover:text-yellow-500">Create Offer</button><button id="o-cancel-edit" onclick="cancelOfferEdit()" class="hidden w-full mt-2 border px-4 py-2 rounded font-semibold">Cancel edit</button><p id="o-msg" class="text-xs mt-2"></p></div><div class="card p-6 lg:col-span-2"><h3 class="text-lg font-bold mb-1">Current Offers</h3><p class="text-xs text-gray-500 mb-4">Active offers are calculated on the server; popup status only controls presentation.</p><div id="offers-list" class="space-y-3"></div></div></div></section>`);
syncOfferForm();
const popupOption=document.getElementById('o-popup');if(popupOption&&!document.getElementById('o-ribbon'))popupOption.parentElement.insertAdjacentHTML('afterend','<label class="flex items-center gap-2 text-sm mb-2"><input id="o-ribbon" type="checkbox" class="accent-yellow-500"> Show on homepage ribbon</label>');
}
ensureEmailCampaignUI();
}
function ensureEmailCampaignUI() {
if (ADMIN_DEDICATED_PAGE || document.getElementById('email-campaign-section')) return;
const anchor = document.getElementById('offers-admin-section') || document.getElementById('whatsapp-campaign-section');
if (!anchor) return;
anchor.insertAdjacentHTML('afterend', `<section id="email-campaign-section" class="mt-8"><div class="flex flex-col md:flex-row md:items-end justify-between gap-3 mb-3"><div><h2 class="text-xl font-bold text-gray-800"><i class="fas fa-envelope text-yellow-700 mr-2"></i>Email Offers & Promotions</h2><p class="text-xs text-gray-500 mt-1">Send a branded offer email to verified Eternal Essence account holders. Messages can be scheduled and include a campaign image.</p></div><button type="button" onclick="loadEmailCampaigns()" class="px-3 py-2 border rounded tiny font-bold bg-white">Refresh</button></div><div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4"><div class="card p-4 border-l-4 border-yellow-500"><span class="tiny uppercase text-gray-500">Verified recipients</span><b id="email-recipient-count" class="block text-2xl mt-1">0</b></div><div class="card p-4 border-l-4 border-blue-500"><span class="tiny uppercase text-gray-500">Queued</span><b id="email-queued-count" class="block text-2xl mt-1">0</b></div><div class="card p-4 border-l-4 border-green-500"><span class="tiny uppercase text-gray-500">Sent</span><b id="email-sent-count" class="block text-2xl mt-1">0</b></div><div class="card p-4 border-l-4 border-gray-500"><span class="tiny uppercase text-gray-500">Safety limit</span><b id="email-limit-count" class="block text-2xl mt-1">500</b></div></div><div id="email-runtime-note" class="hidden mb-4 rounded border p-3 text-sm"></div><div class="grid grid-cols-1 xl:grid-cols-3 gap-4"><div class="card p-5"><h3 class="font-bold text-lg">Create email campaign</h3><p class="tiny text-gray-500 mt-1 mb-4">Only verified account emails are eligible.</p><label class="block tiny font-bold mb-1">CAMPAIGN NAME</label><input id="email-campaign-name" maxlength="120" placeholder="September fragrance offer" class="w-full p-2 border rounded mb-3"><label class="block tiny font-bold mb-1">EMAIL SUBJECT</label><input id="email-subject" maxlength="180" placeholder="A little luxury, just for you" class="w-full p-2 border rounded mb-3"><label class="block tiny font-bold mb-1">PREHEADER (OPTIONAL)</label><input id="email-preheader" maxlength="220" placeholder="Your exclusive Eternal Essence offer" class="w-full p-2 border rounded mb-3"><label class="block tiny font-bold mb-1">OFFER MESSAGE</label><textarea id="email-offer-text" maxlength="1200" rows="3" placeholder="Enjoy 20% off your next fragrance order" class="w-full p-2 border rounded mb-3"></textarea><div class="grid grid-cols-2 gap-2"><div><label class="block tiny font-bold mb-1">COUPON CODE</label><input id="email-coupon-code" maxlength="40" placeholder="SAVE20" class="w-full p-2 border rounded mb-3 uppercase"></div><div><label class="block tiny font-bold mb-1">EXPIRY TEXT</label><input id="email-expiry-text" maxlength="100" placeholder="30 September" class="w-full p-2 border rounded mb-3"></div></div><label class="block tiny font-bold mb-1">WEBSITE LINK</label><input id="email-destination-url" value="/collections" maxlength="1000" class="w-full p-2 border rounded mb-3"><label class="block tiny font-bold mb-1">CAMPAIGN IMAGE (OPTIONAL)</label><input id="email-image-file" type="file" accept="image/png,image/jpeg,image/webp" class="w-full p-2 border rounded mb-2"><img id="email-image-preview" class="hidden max-h-36 w-full object-cover rounded border mb-3" alt="Offer preview"><label class="block tiny font-bold mb-1">SEND NOW OR SCHEDULE</label><input id="email-scheduled-at" type="datetime-local" class="w-full p-2 border rounded mb-3"><label class="flex items-start gap-2 tiny mb-3"><input id="email-confirm-campaign" type="checkbox" class="mt-1 accent-yellow-600"><span>I confirm this is a promotional email for verified account holders and the offer details are correct.</span></label><button id="email-queue-button" type="button" onclick="queueEmailCampaign()" class="w-full bg-black text-yellow-500 px-4 py-3 rounded font-bold hover:bg-yellow-500 hover:text-black">Queue Email Offer</button><p id="email-campaign-msg" class="text-xs mt-2"></p></div><div class="card p-5 xl:col-span-2"><div class="flex items-center justify-between gap-3"><div><h3 class="font-bold text-lg">Email campaign history</h3><p class="tiny text-gray-500">Delivery counts update after the backend email worker processes the campaign.</p></div></div><div id="email-campaign-list" class="space-y-3 mt-4"></div></div></div></section>`);
const recipientLabel = document.getElementById('email-recipient-count')?.previousElementSibling;
if (recipientLabel) recipientLabel.textContent = 'Verified customers';
const campaignCopy = document.querySelector('#email-campaign-section p.tiny.text-gray-500');
if (campaignCopy) campaignCopy.textContent = 'Only verified, non-admin Eternal Essence customer accounts are eligible.';
const file = document.getElementById('email-image-file');
file?.addEventListener('change', handleEmailCampaignImage);
}
let emailCampaignImageData = '';
function handleEmailCampaignImage(event) {
const file = event.target.files?.[0];
const preview = document.getElementById('email-image-preview');
if (!file) { emailCampaignImageData = ''; preview?.classList.add('hidden'); return; }
if (!/^image\/(?:png|jpeg|webp)$/i.test(file.type) || file.size > 750 * 1024) {
event.target.value = '';
emailCampaignImageData = '';
preview?.classList.add('hidden');
return alert('Please choose a PNG, JPG or WEBP image smaller than 750 KB.');
}
const reader = new FileReader();
reader.onload = () => { emailCampaignImageData = String(reader.result || ''); if (preview) { preview.src = emailCampaignImageData; preview.classList.remove('hidden'); } };
reader.readAsDataURL(file);
}
async function loadEmailCampaigns() {
ensurePromotionAdminUI();
const list = document.getElementById('email-campaign-list');
if (!list) return;
const queueButton=document.getElementById('email-queue-button');
queueButton.disabled=true;
emailCampaignState=null;
list.textContent='Checking email campaign service…';
for(const id of ['email-recipient-count','email-queued-count','email-sent-count'])document.getElementById(id).textContent='—';
try {
const { ok, status, body } = await adminFetch('/api/admin/email-campaigns');
if (!ok) {
  const reason=status===404?'Email campaign route is missing on the backend reached by this domain. Check Railway’s deployed commit and the Worker destination.':status===401?'Your admin login has expired. Sign in again.':status===403?'This account does not have permission to manage email campaigns.':body.error||'Email campaign service is temporarily unavailable.';
  throw new Error(reason);
}
if(!Array.isArray(body.campaigns)||!Number.isFinite(Number(body.verifiedRecipients)))throw new Error('The email endpoint returned an unexpected response. Check that this domain routes to the correct backend.');
adminCapabilities={...adminCapabilities,adminEmailCampaigns:true};
queueButton.disabled=false;
emailCampaignState = body;
const campaigns = body.campaigns || [];
document.getElementById('email-recipient-count').textContent = Number(body.verifiedRecipients || 0).toLocaleString('en-IN');
document.getElementById('email-limit-count').textContent = Number(body.maxRecipients || 500).toLocaleString('en-IN');
document.getElementById('email-queued-count').textContent = campaigns.filter(item => ['queued', 'sending'].includes(item.status)).length.toLocaleString('en-IN');
document.getElementById('email-sent-count').textContent = campaigns.reduce((sum, item) => sum + Number(item.sentCount || 0), 0).toLocaleString('en-IN');
const note = document.getElementById('email-runtime-note');
const tooMany = Number(body.verifiedRecipients || 0) > Number(body.maxRecipients || 500);
note.textContent = tooMany ? `There are ${body.verifiedRecipients} verified customers. Create a smaller audience or increase EMAIL_CAMPAIGN_MAX_RECIPIENTS before sending.` : 'Emails are sent only to verified, non-admin customer accounts and are processed by the backend worker.';
note.className = `mb-4 rounded border p-3 text-sm ${tooMany ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-green-300 bg-green-50 text-green-800'}`;
list.innerHTML = campaigns.map(item => `<article class="border rounded-lg p-4"><div class="flex flex-col md:flex-row md:items-start justify-between gap-3"><div><div class="flex flex-wrap items-center gap-2"><b>${escapeHtml(item.name)}</b><span class="tiny rounded px-2 py-1 bg-gray-100">${escapeHtml(item.status)}</span></div><p class="text-sm mt-2">${escapeHtml(item.subject)}</p><p class="tiny text-gray-500 mt-1">${item.scheduledAt ? new Date(item.scheduledAt).toLocaleString('en-IN') : '—'} · ${item.recipientCount || 0} recipients</p><p class="tiny mt-2">Sent ${item.sentCount || 0} · Failed ${item.failedCount || 0}</p>${item.lastError ? `<p class="tiny text-red-600 mt-1">${escapeHtml(item.lastError)}</p>` : ''}</div>${['queued','sending'].includes(item.status) ? `<button onclick="cancelEmailCampaign('${item._id}')" class="px-3 py-2 border border-red-200 text-red-700 rounded tiny font-bold">Cancel</button>` : ''}</div></article>`).join('') || '<p class="text-sm text-gray-500">No email campaigns have been created.</p>';
} catch (error) {
adminCapabilities={...adminCapabilities,adminEmailCampaigns:false};
document.getElementById('email-runtime-note')?.classList.add('hidden');
list.innerHTML='<p class="text-red-600 text-sm">'+escapeHtml(error.message)+'</p><p class="text-sm mt-2">No messages have been sent. Resolve the connection and use Refresh to retry.</p>';
}
}
async function queueEmailCampaign() {
const msg = document.getElementById('email-campaign-msg');
if (!emailCampaignState) { msg.textContent = 'Use Refresh to reconnect to the email service before queueing a campaign.'; msg.className = 'text-amber-700 text-xs mt-2'; return; }
const payload = { name: document.getElementById('email-campaign-name').value.trim(), subject: document.getElementById('email-subject').value.trim(), preheader: document.getElementById('email-preheader').value.trim(), offerText: document.getElementById('email-offer-text').value.trim(), couponCode: document.getElementById('email-coupon-code').value.trim(), expiryText: document.getElementById('email-expiry-text').value.trim(), destinationUrl: document.getElementById('email-destination-url').value.trim(), imageData: emailCampaignImageData, scheduledAt: document.getElementById('email-scheduled-at').value || null, confirm: document.getElementById('email-confirm-campaign').checked };
if (!payload.name || !payload.subject || !payload.offerText) { msg.textContent = 'Complete the campaign name, subject and offer message.'; msg.className = 'text-red-600 text-xs mt-2'; return; }
if (!payload.confirm) { msg.textContent = 'Confirm the verified-recipient checkbox before queueing.'; msg.className = 'text-red-600 text-xs mt-2'; return; }
const recipients = Number(emailCampaignState?.verifiedRecipients || 0);
if (!recipients) { msg.textContent = 'There are no verified email recipients yet.'; msg.className = 'text-red-600 text-xs mt-2'; return; }
if (!confirm(`Queue this email offer for ${recipients} verified customer${recipients === 1 ? '' : 's'}?`)) return;
const button = document.getElementById('email-queue-button'); button.disabled = true; msg.textContent = 'Queueing campaign...'; msg.className = 'text-gray-600 text-xs mt-2';
try { const { ok, body } = await adminFetch('/api/admin/email-campaigns', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }); if (!ok) throw new Error(body.error || 'Could not queue email campaign'); msg.textContent = `Campaign queued for ${body.recipientCount || recipients} recipients.`; msg.className = 'text-green-700 text-xs mt-2'; document.getElementById('email-confirm-campaign').checked = false; emailCampaignImageData = ''; const imageFile = document.getElementById('email-image-file'); if (imageFile) imageFile.value = ''; document.getElementById('email-image-preview')?.classList.add('hidden'); await loadEmailCampaigns(); } catch (error) { msg.textContent = error.message; msg.className = 'text-red-600 text-xs mt-2'; } finally { button.disabled = false; }
}
async function cancelEmailCampaign(id) { if (!confirm('Cancel this queued email campaign? Already-sent emails cannot be recalled.')) return; const { ok, body } = await adminFetch(`/api/admin/email-campaigns/${id}/cancel`, { method: 'POST' }); if (!ok) return alert(body.error || 'Could not cancel email campaign'); await loadEmailCampaigns(); }
async function loadCoupons() {
ensurePromotionAdminUI();
try {
const giftSelect=document.getElementById('c-gift-product');
if(giftSelect&&giftSelect.options.length===1){const{ok:productsOk,body:productsBody}=await adminFetch('/api/admin/products');if(productsOk)giftSelect.insertAdjacentHTML('beforeend',(productsBody.products||[]).map(product=>`<option value="${escapeHtml(product._id||product.id)}">${escapeHtml(product.name)}</option>`).join(''));}
const { ok, body } = await adminFetch('/api/admin/coupons');
if (ok) {
adminCapabilities={...adminCapabilities,adminCouponMutations:true};
adminCoupons = body.coupons || [];
document.getElementById('coupons-tbody').innerHTML = adminCoupons.map(c => `
<tr class="hover:bg-gray-50 border-b border-gray-100">
<td class="p-3"><div class="font-bold text-sm uppercase">${escapeHtml(c.code)}</div><div class="tiny text-gray-500">${escapeHtml(c.description || '')}${c.freeGiftEnabled?` · Add ₹${Number(c.freeGiftMinCartValue||0).toLocaleString('en-IN')} for free gift${Number(c.freeGiftWorth||0)>0?` worth ₹${Number(c.freeGiftWorth).toLocaleString('en-IN')}`:''}`:''}</div></td>
<td class="p-3 text-sm capitalize">${c.discountType}</td>
<td class="p-3 text-sm">${c.discountType === 'percentage' ? c.discountValue + '%' : formatINR(c.discountValue)}</td>
<td class="p-3 text-sm">${formatINR(c.minOrderValue)}</td>
<td class="p-3"><label class="flex items-center gap-1 tiny mb-2"><input type="checkbox" ${c.showInCheckoutSuggestions?'checked':''} ${adminCapabilities?.adminCouponMutations?'':'disabled'} onchange="toggleCouponSuggestion('${c._id}',this.checked,this)"> Suggested</label><label class="flex items-center gap-1 tiny mb-2"><input type="checkbox" ${c.showInRibbon?'checked':''} ${adminCapabilities?.adminCouponMutations?'':'disabled'} onchange="toggleCouponRibbon('${c._id}',this.checked,this)"> Homepage ribbon</label><label class="flex items-center gap-1 tiny mb-2"><input type="checkbox" ${c.isActive!==false?'checked':''} ${adminCapabilities?.adminCouponMutations?'':'disabled'} onchange="toggleCouponActive('${c._id}',this.checked,this)"> Active</label><div class="flex gap-2"><button onclick="editCoupon('${c._id}')" class="text-blue-600 hover:text-blue-800 text-xs font-bold uppercase"><i class="fas fa-pen"></i> Edit</button>${c.systemManaged?'<span class="tiny text-gray-400">System coupon</span>':`<button onclick="deleteCoupon('${c._id}')" ${adminCapabilities?.adminCouponMutations?'':'disabled title="Restart the current backend to manage coupons"'} class="text-red-500 hover:text-red-700 disabled:text-gray-300 text-xs font-bold uppercase"><i class="fas fa-trash"></i> Delete</button>`}</div></td>
</tr>
`).join('');
}
} catch (err) { console.error(err); }
}
async function createCoupon() {
const code = document.getElementById('c-code').value.trim();
const discountType = document.getElementById('c-type').value;
const discountValue = Number(document.getElementById('c-value').value);
const minOrderValue = Number(document.getElementById('c-min').value) || 0;
const description = document.getElementById('c-description')?.value.trim() || '';
const showInCheckoutSuggestions = !!document.getElementById('c-visible')?.checked;
const showInRibbon = !!document.getElementById('c-ribbon')?.checked;
const isActive = document.getElementById('c-active')?.checked !== false;
const startAt = document.getElementById('c-start')?.value || null;
const endAt = document.getElementById('c-end')?.value || null;
const freeGiftEnabled=!!document.getElementById('c-gift-enabled')?.checked;
const freeGiftMinCartValue=Number(document.getElementById('c-gift-min')?.value)||0;
const freeGiftProductId=document.getElementById('c-gift-product')?.value||'';
const freeGiftWorth=Number(document.getElementById('c-gift-worth')?.value)||0;
const msg = document.getElementById('c-msg');
if(!code || !discountValue) return msg.textContent = 'Fill required fields';
try {
const endpoint=editingCouponId?`/api/admin/coupons/${editingCouponId}`:'/api/admin/coupons';
const { ok, body } = await adminFetch(endpoint, { method: editingCouponId?'PUT':'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, discountType, discountValue, minOrderValue, description, showInCheckoutSuggestions, showInRibbon, isActive, startAt, endAt, freeGiftEnabled, freeGiftMinCartValue, freeGiftProductId, freeGiftWorth }) });
if(ok) { msg.textContent = editingCouponId?'Coupon updated!':'Coupon created!'; msg.className='text-green-600 text-xs mt-2'; cancelCouponEdit(); await loadCoupons(); }
else throw new Error(body.error || 'Failed to create coupon');
} catch (err) { msg.textContent = err.message||'Failed to save coupon'; msg.className='text-red-600 text-xs mt-2'; }
}
function localDateTime(value){if(!value)return'';const date=new Date(value);if(Number.isNaN(date.getTime()))return'';return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);}
function couponDateTime(value){if(!value)return'';const date=new Date(value);if(Number.isNaN(date.getTime()))return'';const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).reduce((out,part)=>(out[part.type]=part.value,out),{});return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;}
function toggleCouponGiftFields(){document.getElementById('c-gift-fields')?.classList.toggle('hidden',!document.getElementById('c-gift-enabled')?.checked);}
function editCoupon(id){const c=adminCoupons.find(item=>String(item._id)===String(id));if(!c)return;editingCouponId=id;document.getElementById('c-code').value=c.code||'';document.getElementById('c-code').disabled=true;document.getElementById('c-type').value=c.discountType||'percentage';document.getElementById('c-value').value=c.discountValue??'';document.getElementById('c-min').value=c.minOrderValue??0;document.getElementById('c-description').value=c.description||'';document.getElementById('c-start').value=couponDateTime(c.startAt);document.getElementById('c-end').value=couponDateTime(c.endAt);document.getElementById('c-visible').checked=!!c.showInCheckoutSuggestions;document.getElementById('c-ribbon').checked=!!c.showInRibbon;document.getElementById('c-active').checked=c.isActive!==false;document.getElementById('c-gift-enabled').checked=!!c.freeGiftEnabled;document.getElementById('c-gift-min').value=c.freeGiftMinCartValue??'';document.getElementById('c-gift-product').value=c.freeGiftProductId||'';document.getElementById('c-gift-worth').value=c.freeGiftWorth??'';toggleCouponGiftFields();document.getElementById('c-submit').textContent='Save Coupon Changes';document.getElementById('c-cancel-edit').classList.remove('hidden');document.getElementById('c-submit').scrollIntoView({behavior:'smooth',block:'center'});}
function cancelCouponEdit(){editingCouponId=null;['c-code','c-value','c-min','c-description','c-start','c-end'].forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});document.getElementById('c-code').disabled=false;document.getElementById('c-visible').checked=false;document.getElementById('c-ribbon').checked=false;document.getElementById('c-active').checked=true;document.getElementById('c-gift-enabled').checked=false;document.getElementById('c-gift-min').value='';document.getElementById('c-gift-product').value='';document.getElementById('c-gift-worth').value='';toggleCouponGiftFields();document.getElementById('c-submit').textContent='Create Coupon';document.getElementById('c-cancel-edit').classList.add('hidden');}
async function updateCouponSetting(id, patch, input) {
if(!adminCapabilities?.adminCouponMutations){if(input)input.checked=!input.checked;return alert(outdatedBackendMessage());}
const field=Object.keys(patch)[0],desired=patch[field],previous=adminCoupons.find(item=>String(item._id)===String(id))?.[field];
if(input)input.disabled=true;
try{
const{ok,body}=await adminFetch(`/api/admin/coupons/${id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(patch)});
if(!ok)throw new Error(body.error||'Could not update coupon');
const{ok:readOk,body:readBody}=await adminFetch('/api/admin/coupons');
const saved=(readBody.coupons||[]).find(item=>String(item._id)===String(id));
if(!readOk||!saved||saved[field]!==desired)throw new Error('The backend did not confirm this coupon setting. Refresh after the latest backend is deployed.');
await loadCoupons();
}catch(error){if(input)input.checked=!!previous;alert(error.message||'Could not update coupon');await loadCoupons();}
finally{if(input?.isConnected)input.disabled=false;}
}
function toggleCouponSuggestion(id, value, input) { return updateCouponSetting(id, { showInCheckoutSuggestions:value }, input); }
function toggleCouponRibbon(id, value, input) { return updateCouponSetting(id, { showInRibbon:value }, input); }
function toggleCouponActive(id, value, input) { return updateCouponSetting(id, { isActive:value }, input); }
async function deleteCoupon(id) {
if(!adminCapabilities?.adminCouponMutations) return alert(outdatedBackendMessage());
if(!confirm('Delete this coupon?')) return;
const{ok,body}=await adminFetch(`/api/admin/coupons/${id}`, { method: 'DELETE' });
if(!ok)return alert(body.error||'Could not delete coupon');
adminCoupons=adminCoupons.filter(item=>String(item._id)!==String(id));
await loadCoupons();
}
function syncOfferForm(){const type=document.getElementById('o-type')?.value;document.getElementById('o-quantity-fields')?.classList.toggle('hidden',type!=='buy_x_get_y');document.getElementById('o-discount-fields')?.classList.toggle('hidden',type==='buy_x_get_y');}
function offerFormPayload(){const list=id=>document.getElementById(id).value.split(',').map(value=>value.trim()).filter(Boolean);return{name:document.getElementById('o-name').value.trim(),code:document.getElementById('o-code').value.trim(),description:document.getElementById('o-description').value.trim(),offerType:document.getElementById('o-type').value,requiredQuantity:Number(document.getElementById('o-required').value)||0,freeQuantity:Number(document.getElementById('o-free').value)||0,discountValue:Number(document.getElementById('o-discount').value)||0,minCartValue:Number(document.getElementById('o-min').value)||0,categories:list('o-categories'),productIds:list('o-products'),variantKeys:list('o-variants'),customerEligibility:document.getElementById('o-eligibility').value,startAt:document.getElementById('o-start').value||null,endAt:document.getElementById('o-end').value||null,priority:Number(document.getElementById('o-priority').value)||0,showInPopup:document.getElementById('o-popup').checked,showInRibbon:document.getElementById('o-ribbon').checked,isActive:document.getElementById('o-active').checked};}
async function loadOffers(){ensurePromotionAdminUI();try{const{ok,body}=await adminFetch('/api/admin/offers');if(!ok)throw new Error(body.error||'Could not load offers');adminCapabilities={...adminCapabilities,adminOffers:true};const createButton=document.querySelector('#offers-admin-section button[onclick="createOffer()"]');if(createButton)createButton.disabled=false;adminOffers=body.offers||[];document.getElementById('offers-list').innerHTML=adminOffers.map(offer=>`<article class="border rounded-lg p-4 flex items-start justify-between gap-3"><div><div class="flex items-center gap-2"><b>${escapeHtml(offer.name)}</b><code class="tiny bg-gray-100 px-2 py-1 rounded">${escapeHtml(offer.code)}</code></div><p class="tiny text-gray-500 mt-1">${escapeHtml(offer.description||'')}</p><div class="tiny mt-2">${offer.offerType==='buy_x_get_y'?`Buy ${offer.requiredQuantity}, get ${offer.freeQuantity}`:offer.offerType==='percentage'?`${offer.discountValue}% off`:`${formatINR(offer.discountValue)} off`} · Minimum ${formatINR(offer.minCartValue||0)} · Priority ${offer.priority||0}</div><div class="tiny mt-1"><span class="${offer.isActive?'text-green-600':'text-gray-400'}">${offer.isActive?'Active':'Inactive'}</span>${offer.showInPopup?' · Popup visible':''}</div><label class="flex items-center gap-1 tiny mt-2"><input type="checkbox" ${offer.showInRibbon?'checked':''} onchange="toggleOfferRibbon('${offer._id}',this.checked,this)"> Homepage ribbon</label></div><div class="flex flex-wrap gap-2 justify-end"><button onclick="editOffer('${offer._id}')" class="px-2 py-1 border rounded tiny text-blue-700">Edit</button><button onclick="toggleOffer('${offer._id}')" class="px-2 py-1 border rounded tiny">${offer.isActive?'Disable':'Enable'}</button><button onclick="deleteOffer('${offer._id}')" class="px-2 py-1 border rounded tiny text-red-600">Delete</button></div></article>`).join('')||'<p class="text-sm text-gray-500">No offers configured.</p>';}catch(err){const list=document.getElementById('offers-list');if(list)list.innerHTML=`<p class="text-red-600 text-sm">${escapeHtml(err.message)}</p>`;}}
async function createOffer(){const msg=document.getElementById('o-msg');if(!adminCapabilities?.adminOffers){msg.textContent=outdatedBackendMessage();msg.className='text-amber-700 text-xs mt-2';return;}const payload=offerFormPayload();if(!payload.name||!payload.code)return msg.textContent='Name and code are required.';const endpoint=editingOfferId?`/api/admin/offers/${editingOfferId}`:'/api/admin/offers';const{ok,body}=await adminFetch(endpoint,{method:editingOfferId?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});msg.textContent=ok?(editingOfferId?'Offer updated.':'Offer created and ready for server validation.'):(body.error||'Could not save offer');msg.className=ok?'text-green-600 text-xs mt-2':'text-red-600 text-xs mt-2';if(ok){cancelOfferEdit();await loadOffers();}}
function editOffer(id){const offer=adminOffers.find(item=>String(item._id)===String(id));if(!offer)return;editingOfferId=id;const set=(key,value)=>{const el=document.getElementById(key);if(el)el.value=value??'';};set('o-name',offer.name);set('o-code',offer.code);set('o-description',offer.description);set('o-type',offer.offerType);set('o-required',offer.requiredQuantity);set('o-free',offer.freeQuantity);set('o-discount',offer.discountValue);set('o-min',offer.minCartValue);set('o-categories',(offer.categories||[]).join(', '));set('o-products',(offer.productIds||[]).join(', '));set('o-variants',(offer.variantKeys||[]).join(', '));set('o-eligibility',offer.customerEligibility||'all');set('o-start',localDateTime(offer.startAt));set('o-end',localDateTime(offer.endAt));set('o-priority',offer.priority||0);document.getElementById('o-popup').checked=!!offer.showInPopup;document.getElementById('o-ribbon').checked=!!offer.showInRibbon;document.getElementById('o-active').checked=offer.isActive!==false;document.getElementById('o-form-title').textContent=`Edit ${offer.name}`;document.getElementById('o-submit').textContent='Save Offer Changes';document.getElementById('o-cancel-edit').classList.remove('hidden');syncOfferForm();document.getElementById('o-form-title').scrollIntoView({behavior:'smooth',block:'start'});}
function cancelOfferEdit(){editingOfferId=null;['o-name','o-code','o-description','o-required','o-free','o-discount','o-min','o-categories','o-products','o-variants','o-start','o-end'].forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});document.getElementById('o-type').value='buy_x_get_y';document.getElementById('o-eligibility').value='all';document.getElementById('o-priority').value='0';document.getElementById('o-popup').checked=false;document.getElementById('o-ribbon').checked=false;document.getElementById('o-active').checked=true;document.getElementById('o-form-title').textContent='Create Working Offer';document.getElementById('o-submit').textContent='Create Offer';document.getElementById('o-cancel-edit').classList.add('hidden');syncOfferForm();}
async function toggleOffer(id){const offer=adminOffers.find(item=>item._id===id);if(!offer)return;const{_id,__v,createdAt,updatedAt,...payload}=offer;payload.isActive=!offer.isActive;const{ok,body}=await adminFetch(`/api/admin/offers/${id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});if(!ok)return alert(body.error||'Could not update offer');loadOffers();}
async function toggleOfferRibbon(id,value,input){const offer=adminOffers.find(item=>String(item._id)===String(id));if(!offer)return;const previous=!!offer.showInRibbon;if(input)input.disabled=true;try{const{_id,__v,createdAt,updatedAt,...payload}=offer;payload.showInRibbon=!!value;const{ok,body}=await adminFetch(`/api/admin/offers/${id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});if(!ok)throw new Error(body.error||'Could not update offer');const{ok:readOk,body:readBody}=await adminFetch('/api/admin/offers');const saved=(readBody.offers||[]).find(item=>String(item._id)===String(id));if(!readOk||!saved||saved.showInRibbon!==!!value)throw new Error('The backend did not confirm this offer setting. Refresh after the latest backend is deployed.');await loadOffers();}catch(error){if(input)input.checked=previous;alert(error.message||'Could not update offer');await loadOffers();}finally{if(input?.isConnected)input.disabled=false;}}
async function deleteOffer(id){if(!confirm('Delete this offer?'))return;const{ok,body}=await adminFetch(`/api/admin/offers/${id}`,{method:'DELETE'});if(!ok)return alert(body.error||'Could not delete offer');adminOffers=adminOffers.filter(item=>String(item._id)!==String(id));if(editingOfferId===id)cancelOfferEdit();await loadOffers();}
function allowedBundleQty(sizeMl) {
return Number(sizeMl) === 8 ? [4, 6] : [2, 4];
}
function syncBundleQtyOptions() {
const size = Number(document.getElementById('b-size').value);
const qtySelect = document.getElementById('b-qty');
const current = Number(qtySelect.value);
const allowed = allowedBundleQty(size);
qtySelect.innerHTML = allowed.map(q => `<option value="${q}">Set of ${q}</option>`).join('');
if (allowed.includes(current)) qtySelect.value = current;
}
function describeBundleOffer(rule) {
if (!rule || rule.discountType === 'none' || !Number(rule.discountValue)) return 'No price discount';
return rule.discountType === 'percentage'
? `${rule.discountValue}% off`
: `${formatINR(rule.discountValue)} off`;
}
async function loadBundleRules() {
try {
const { ok, body } = await adminFetch('/api/admin/bundle-rules');
if (!ok) throw new Error(body.error || 'Could not load set rules');
bundleRules = body.rules || [];
document.getElementById('bundle-rules-tbody').innerHTML = bundleRules.map(rule => `
<tr class="hover:bg-gray-50 border-b border-gray-100">
<td class="p-3">
<div class="font-semibold text-sm">${escapeHtml(rule.label || `${rule.setQty} x ${rule.sizeMl} ml`)}</div>
<div class="tiny text-gray-500">${rule.setQty} products of ${rule.sizeMl} ml</div>
</td>
<td class="p-3 text-sm">${describeBundleOffer(rule)}</td>
<td class="p-3 text-sm">
${rule.freeGiftEnabled ? `${escapeHtml(rule.freeGiftName || 'Free gift')} ${escapeHtml(rule.freeGiftSize || '')}` : 'None'}
${rule.minCartValue ? `<div class="tiny text-green-700">Cart above ${formatINR(rule.minCartValue)}</div>` : ''}
</td>
<td class="p-3 tiny">${rule.isActive ? 'Active' : 'Hidden'}</td>
<td class="p-3 space-x-2">
<button onclick="editBundleRule('${rule._id}')" class="px-2 py-1 border rounded tiny">Edit</button>
<button onclick="deleteBundleRule('${rule._id}')" class="px-2 py-1 border rounded tiny text-red-600">Delete</button>
</td>
</tr>
`).join('') || `<tr><td colspan="5" class="p-4 text-gray-500">No custom set rules yet.</td></tr>`;
} catch (err) {
document.getElementById('bundle-rules-tbody').innerHTML = `<tr><td colspan="5" class="p-4 text-red-600">${escapeHtml(err.message)}</td></tr>`;
}
}
function editBundleRule(id) {
const rule = bundleRules.find(r => String(r._id) === String(id));
if (!rule) return;
document.getElementById('b-size').value = rule.sizeMl;
syncBundleQtyOptions();
document.getElementById('b-qty').value = rule.setQty;
document.getElementById('b-label').value = rule.label || '';
document.getElementById('b-discount-type').value = rule.discountType || 'none';
document.getElementById('b-discount-value').value = rule.discountValue || '';
document.getElementById('b-gift-enabled').checked = !!rule.freeGiftEnabled;
document.getElementById('b-gift-name').value = rule.freeGiftName || '';
document.getElementById('b-gift-size').value = rule.freeGiftSize || '';
document.getElementById('b-gift-product-id').value = rule.freeGiftProductId || '';
document.getElementById('b-gift-type').value = rule.freeGiftType || '';
document.getElementById('b-gift-image').value = rule.freeGiftImage || '';
document.getElementById('b-min-cart-value').value = rule.minCartValue || '';
document.getElementById('b-active').checked = !!rule.isActive;
toggleGiftPickerPanel();
syncGiftSummary();
}
async function saveBundleRule() {
const msg = document.getElementById('b-msg');
const payload = {
sizeMl: Number(document.getElementById('b-size').value),
setQty: Number(document.getElementById('b-qty').value),
label: document.getElementById('b-label').value.trim(),
discountType: document.getElementById('b-discount-type').value,
discountValue: Number(document.getElementById('b-discount-value').value) || 0,
freeGiftEnabled: document.getElementById('b-gift-enabled').checked,
freeGiftName: document.getElementById('b-gift-name').value.trim(),
freeGiftSize: document.getElementById('b-gift-size').value.trim(),
freeGiftProductId: document.getElementById('b-gift-product-id').value.trim(),
freeGiftType: document.getElementById('b-gift-type').value.trim(),
freeGiftImage: document.getElementById('b-gift-image').value.trim(),
minCartValue: Number(document.getElementById('b-min-cart-value').value) || 0,
isActive: document.getElementById('b-active').checked
};
try {
msg.textContent = 'Saving set rule...';
msg.className = 'text-xs mt-2 text-gray-600';
const { ok, body } = await adminFetch('/api/admin/bundle-rules', {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify(payload)
});
if (!ok) throw new Error(body.error || 'Could not save set rule');
msg.textContent = 'Set rule saved.';
msg.className = 'text-xs mt-2 text-green-600';
await loadBundleRules();
} catch (err) {
msg.textContent = err.message;
msg.className = 'text-xs mt-2 text-red-600';
}
}
async function deleteBundleRule(id) {
if (!confirm('Delete this set rule?')) return;
await adminFetch(`/api/admin/bundle-rules/${id}`, { method: 'DELETE' });
loadBundleRules();
}
async function loadOrders() {
const qs = new URLSearchParams();
if (dateFilter.startDate) qs.append('startDate', dateFilter.startDate);
if (dateFilter.endDate) qs.append('endDate', dateFilter.endDate);
qs.append('limit', '200');
try {
const { ok, body } = await adminFetch(`/api/admin/orders?${qs.toString()}`);
if (!ok) throw new Error(body.error || 'Could not load orders');
orders = body.orders || [];
notifyNewOrders(orders);
applyOrderFilters();
renderCardOrdersTable();
} catch (err) {
ordersTbody.innerHTML = `<tr><td colspan="7" class="p-4 text-red-600">${escapeHtml(err.message)}</td></tr>`;
}
}
function ensureUserAdminUI() {
const table = usersTbody?.closest('table');
if (table && !table.querySelector('[data-user-actions-header]')) table.querySelector('thead tr')?.insertAdjacentHTML('beforeend','<th class="p-3" data-user-actions-header>Actions</th>');
if (document.getElementById('admin-user-modal')) return;
document.body.insertAdjacentHTML('beforeend', `<div id="admin-user-modal" class="fixed inset-0 bg-black/60 hidden z-[80] flex items-center justify-center p-4"><div class="bg-white rounded-xl shadow-2xl w-full max-w-xl p-6"><div class="flex items-start justify-between"><div><div class="text-xs uppercase tracking-[.2em] text-yellow-700 font-bold">Verified customer</div><h3 class="text-xl font-bold mt-1">Edit user</h3></div><button type="button" onclick="closeAdminUserEditor()" class="text-gray-500 hover:text-red-600"><i class="fas fa-times text-xl"></i></button></div><input id="admin-user-id" type="hidden"><div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-5"><label class="text-sm font-semibold">Name<input id="admin-user-name" class="w-full p-2 border rounded mt-1"></label><label class="text-sm font-semibold">Phone<input id="admin-user-phone" class="w-full p-2 border rounded mt-1"></label><label class="text-sm font-semibold md:col-span-2">Address<input id="admin-user-address-line" class="w-full p-2 border rounded mt-1"></label><label class="text-sm font-semibold">City<input id="admin-user-city" class="w-full p-2 border rounded mt-1"></label><label class="text-sm font-semibold">Pincode<input id="admin-user-pincode" class="w-full p-2 border rounded mt-1"></label><label class="text-sm font-semibold">State<input id="admin-user-state" class="w-full p-2 border rounded mt-1"></label></div><p id="admin-user-editor-msg" class="text-sm mt-3"></p><div class="flex justify-end gap-2 mt-5"><button type="button" onclick="closeAdminUserEditor()" class="px-4 py-2 border rounded">Cancel</button><button type="button" onclick="saveAdminUser()" id="admin-user-save" class="px-5 py-2 rounded bg-black text-white font-semibold">Save changes</button></div></div></div>`);
}
function openAdminUserEditor(id) {
const user = users.find(item => String(item._id) === String(id));
if (!user) return;
ensureUserAdminUI();
const address = user.address || {};
document.getElementById('admin-user-id').value = user._id;
document.getElementById('admin-user-name').value = user.name || '';
document.getElementById('admin-user-phone').value = user.phone || address.phone || '';
document.getElementById('admin-user-address-line').value = address.addressLine || '';
document.getElementById('admin-user-city').value = address.city || '';
document.getElementById('admin-user-pincode').value = address.pincode || '';
document.getElementById('admin-user-state').value = address.state || '';
document.getElementById('admin-user-editor-msg').textContent = '';
document.getElementById('admin-user-modal').classList.remove('hidden');
document.body.style.overflow = 'hidden';
}
function closeAdminUserEditor() { document.getElementById('admin-user-modal')?.classList.add('hidden'); document.body.style.overflow = ''; }
async function saveAdminUser() {
const id = document.getElementById('admin-user-id').value;
const msg = document.getElementById('admin-user-editor-msg');
const button = document.getElementById('admin-user-save');
const payload = { name: document.getElementById('admin-user-name').value.trim(), phone: document.getElementById('admin-user-phone').value.trim(), address: { name: document.getElementById('admin-user-name').value.trim(), phone: document.getElementById('admin-user-phone').value.trim(), addressLine: document.getElementById('admin-user-address-line').value.trim(), city: document.getElementById('admin-user-city').value.trim(), pincode: document.getElementById('admin-user-pincode').value.trim(), state: document.getElementById('admin-user-state').value.trim() } };
try { button.disabled = true; msg.textContent = 'Saving…'; const { ok, body } = await adminFetch(`/api/admin/users/${id}`, { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) }); if (!ok) throw new Error(body.error || 'Could not update user'); closeAdminUserEditor(); await loadUsers(); } catch (error) { msg.textContent = error.message; msg.className = 'text-sm mt-3 text-red-600'; } finally { button.disabled = false; }
}
async function deleteAdminUser(id) {
const user = users.find(item => String(item._id) === String(id));
if (!user || !confirm(`Delete the verified user ${user.email || user.name || ''}? This cannot be undone.`)) return;
const { ok, body } = await adminFetch(`/api/admin/users/${id}`, { method:'DELETE' });
if (!ok) return alert(body.error || 'Could not delete user');
await loadUsers();
}
async function loadUsers() {
if (!usersTbody) return;
ensureUserAdminUI();
const qs = new URLSearchParams();
const q = document.getElementById('user-search')?.value.trim();
if (q) qs.append('q', q);
qs.append('limit', '200');
try {
const { ok, body } = await adminFetch(`/api/admin/users?${qs.toString()}`);
if (!ok) throw new Error(body.error || 'Could not load users');
users = (body.users || []).filter(user => user.isVerified);
usersTbody.innerHTML = users.map(user => {
const address = user.address || {};
const addressText = [address.addressLine, address.city, address.pincode, address.state].filter(Boolean).join(', ');
return `
<tr class="hover:bg-gray-50 border-b border-gray-100">
<td class="p-3">
<div class="font-semibold text-sm">${escapeHtml(user.name || 'Customer')}</div>
<div class="tiny text-gray-500">${escapeHtml(user.email || '')}</div>
</td>
<td class="p-3 tiny">${escapeHtml(user.phone || address.phone || '')}</td>
<td class="p-3 tiny">${escapeHtml(addressText || 'No saved address')}</td>
<td class="p-3 tiny">${user.createdAt ? new Date(user.createdAt).toLocaleDateString('en-IN') : ''}</td>
<td class="p-3"><div class="flex flex-wrap gap-2"><button type="button" onclick="openAdminUserEditor('${user._id}')" class="px-2 py-1 border rounded tiny text-blue-700">Edit</button><button type="button" onclick="deleteAdminUser('${user._id}')" class="px-2 py-1 border border-red-200 rounded tiny text-red-700">Delete</button></div></td>
</tr>
`;
}).join('') || `<tr><td colspan="5" class="p-4 text-gray-500">No verified users found.</td></tr>`;
} catch (err) {
usersTbody.innerHTML = `<tr><td colspan="4" class="p-4 text-red-600">${escapeHtml(err.message)}</td></tr>`;
}
}
function applyOrderFilters() {
const q = (document.getElementById('q-search')?.value || '').trim().toLowerCase();
const status = document.getElementById('status-filter')?.value || '';
filtered = orders.filter(order => {
const normalizedStatus = adminNormalizedStatus(order.status);
const searchable = [
order.orderId, order._id, order.name, order.buyerEmail, order.phone,
order.paymentMethod, order.awb, order.deliveryPartner, order.shippingAddress,
...(order.items || []).map(item => `${item.name || ''} ${item.size || ''}`)
].filter(Boolean).join(' ').toLowerCase();
const matchesSearch = !q || searchable.includes(q);
const matchesStatus = !status ? true : status === 'PENDING_GROUP' ? ['PENDING_PAYMENT','Pending','PROCESSING'].includes(normalizedStatus) : normalizedStatus === status;
return matchesSearch && matchesStatus;
});
page = 1;
renderOrdersPage();
}
function resetOrderFilters() {
const search = document.getElementById('q-search');
const status = document.getElementById('status-filter');
if (search) search.value = '';
if (status) status.value = '';
applyOrderFilters();
}
function renderOrdersPage() {
rowsPerPage = Number(document.getElementById('rows-per-page')?.value || rowsPerPage);
const total = filtered.length;
const totalPages = Math.max(1, Math.ceil(total / rowsPerPage));
page = Math.min(Math.max(1, page), totalPages);
const start = (page - 1) * rowsPerPage;
const pageRows = filtered.slice(start, start + rowsPerPage);
ordersTbody.innerHTML = pageRows.map(order => {
const id = String(order._id || order.orderId);
return `
<tr tabindex="0" role="button" aria-label="Open order ${escapeHtml(order.orderId || order._id)}"
onclick="openOrderModal('${escapeHtml(id)}')"
onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openOrderModal('${escapeHtml(id)}')}"
class="cursor-pointer hover:bg-yellow-50 focus:bg-yellow-50 focus:outline-none border-b border-gray-100 transition">
<td class="p-3 font-semibold monospace tiny">${escapeHtml(order.orderId || order._id)}</td>
<td class="p-3 tiny">${new Date(order.createdAt || Date.now()).toLocaleString('en-IN')}</td>
<td class="p-3">
<div class="font-semibold text-sm">${escapeHtml(order.name || '')}</div>
<div class="tiny text-gray-500">${escapeHtml(order.buyerEmail || '')}</div>
</td>
<td class="p-3 font-bold">${formatINR(order.total)}</td>
<td class="p-3 tiny">${escapeHtml(order.paymentMethod || '')}</td>
<td class="p-3"><span class="px-2 py-1 rounded-full bg-gray-100 tiny font-semibold">${escapeHtml(adminStatusLabel(order.status))}</span></td>
<td class="p-3"><div class="flex items-center justify-end gap-2"><button type="button" onclick="event.stopPropagation();retryEeerpSync('${escapeHtml(id)}',this,false)" class="px-2 py-1 border border-blue-300 text-blue-700 rounded tiny font-bold hover:bg-blue-50" title="Push the latest order data to EEERP"><i class="fas fa-rotate mr-1"></i>Resync</button><i class="fas fa-chevron-right text-gray-400"></i></div></td>
</tr>`;
}).join('') || `<tr><td colspan="7" class="p-8 text-center text-gray-500"><i class="fas fa-search text-2xl mb-2 block text-gray-300"></i>No orders match the current search or filter.</td></tr>`;
document.getElementById('page-from').textContent = total ? start + 1 : 0;
document.getElementById('page-to').textContent = Math.min(start + rowsPerPage, total);
document.getElementById('page-total').textContent = total;
const prev = document.getElementById('prev-page');
const next = document.getElementById('next-page');
if (prev) prev.disabled = page <= 1;
if (next) next.disabled = page >= totalPages;
if (prev) prev.classList.toggle('opacity-40', prev.disabled);
if (next) next.classList.toggle('opacity-40', next.disabled);
}
function adminStatusLabel(status) {
return ({ PENDING_PAYMENT: 'Payment Pending', PAYMENT_FAILED: 'Payment Failed', ORDER_PLACED: 'Order Placed', PROCESSING: 'Processing', DISPATCHED: 'Dispatched', DELIVERED: 'Delivered', CANCELLED: 'Cancelled', REJECTED: 'Rejected', PAID: 'Order Placed', Processing: 'Processing', Shipped: 'Dispatched', Delivered: 'Delivered', Cancelled: 'Cancelled' })[status] || status || 'Payment Pending';
}
function adminNormalizedStatus(status) {
return ({ PAID: 'ORDER_PLACED', Processing: 'PROCESSING', Shipped: 'DISPATCHED', Delivered: 'DELIVERED', Cancelled: 'CANCELLED' })[status] || status;
}
function cleanAdminAddress(order) {
const lines = String(order.shippingAddress || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
if (lines[0] === String(order.name || '').trim()) lines.shift();
if (/^phone\s*:/i.test(lines[0] || '') || lines[0] === String(order.phone || '').trim()) lines.shift();
return lines.join('\n');
}
let orderPickerProducts = [];
function orderCatalogueVariants(product) {
const productId = String(product?._id || product?.id || product?.legacyId || '');
const productName = String(product?.name || '').trim().toLowerCase();
const rows = (inventoryRows || []).filter(row => String(row.productId || '') === productId || String(row.name || '').trim().toLowerCase() === productName);
if (rows.length) return rows.map(row => ({ sizeLabel: row.sizeLabel || 'Default', variantKey: row.variantKey || 'default', price: inventorySellingPrice(row), image: row.image || product.images?.[0] || product.image || '' }));
return (product.sizes?.length?product.sizes.map(size=>({...size,sizeLabel:size.value+' '+size.unit,variantKey:String(size.value)+String(size.unit).toLowerCase().replace(/\s+/g,'')})):adminInventoryVariants(product)).map(variant => ({ sizeLabel: variant.sizeLabel || 'Default', variantKey: variant.variantKey || 'default', price: Number(variant.websitePrice)>0?Number(variant.websitePrice):Math.round(Number(product.price || 0) * Number(variant.priceMultiplier || 1)), image: variant.image || product.images?.[0] || product.image || '' }));
}
function ensureOrderProductPickerUI() {
if (document.getElementById('order-product-picker-modal')) return;
document.body.insertAdjacentHTML('beforeend', `<div id="order-product-picker-modal" class="hidden fixed inset-0 z-[80] bg-black/60 p-3 sm:p-6 items-center justify-center"><div class="bg-white rounded-2xl shadow-2xl w-full max-w-5xl overflow-hidden"><div class="flex items-center justify-between gap-3 px-4 py-3 border-b"><div><h3 class="font-bold text-lg">Add product from catalogue</h3><p class="tiny text-gray-500">Choose an existing catalogue product and size.</p></div><button type="button" onclick="closeOrderProductPicker()" class="w-9 h-9 rounded-full border text-gray-600 hover:bg-gray-100" aria-label="Close product catalogue">&times;</button></div><div class="p-4 border-b"><input id="order-product-search" type="search" oninput="renderOrderProductPicker()" placeholder="Search products or categories" class="w-full p-3 border rounded-lg outline-none focus:border-yellow-500"></div><div id="order-product-picker-grid" class="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 overflow-y-auto" style="max-height:70vh"></div></div></div>`);
}
function renderOrderProductPicker() {
const grid = document.getElementById('order-product-picker-grid');
if (!grid) return;
const query = (document.getElementById('order-product-search')?.value || '').trim().toLowerCase();
const unique = new Map();
getGiftProducts().filter(product => product && product.isActive !== false).forEach(product => {
const key = `${String(product.category || product.type || 'Perfume').toLowerCase()}:${String(product.name || '').trim().toLowerCase()}`;
if (!unique.has(key)) unique.set(key, product);
});
orderPickerProducts = [...unique.values()].filter(product => !query || `${product.name || ''} ${product.category || product.type || ''} ${product.family || ''}`.toLowerCase().includes(query));
if (!orderPickerProducts.length) { grid.innerHTML = '<div class="col-span-full text-gray-500 p-4 text-center">No catalogue products found.</div>'; return; }
grid.innerHTML = orderPickerProducts.map((product, productIndex) => {
const variants = orderCatalogueVariants(product);
const image = productImage(product);
return `<article class="border rounded-xl p-3 bg-gray-50"><div class="flex gap-3 items-center"><img src="${escapeHtml(image)}" class="w-16 h-16 object-contain rounded-lg border bg-white" onerror="this.style.display='none'"><div class="min-w-0"><div class="tiny uppercase tracking-wide text-yellow-700">${escapeHtml(product.category || product.type || 'Perfume')}</div><h4 class="font-bold truncate">${escapeHtml(product.name || 'Product')}</h4><div class="tiny text-gray-500">Choose size</div></div></div><div class="flex flex-wrap gap-2 mt-3">${variants.map((variant, variantIndex) => `<button type="button" onclick="selectOrderCatalogueItem(${productIndex},${variantIndex})" class="px-2 py-1.5 border border-yellow-500 rounded-lg bg-white hover:bg-yellow-50 text-left"><span class="block text-xs font-semibold">${escapeHtml(variant.sizeLabel)}</span><span class="block tiny font-bold">${formatINR(variant.price)}</span></button>`).join('')}</div></article>`;
}).join('');
}
function openOrderProductPicker() { ensureOrderProductPickerUI(); renderOrderProductPicker(); const modal = document.getElementById('order-product-picker-modal'); if (modal) { modal.classList.remove('hidden'); modal.classList.add('flex'); document.getElementById('order-product-search')?.focus(); } }
function closeOrderProductPicker() { const modal = document.getElementById('order-product-picker-modal'); if (modal) { modal.classList.add('hidden'); modal.classList.remove('flex'); } }
function selectOrderCatalogueItem(productIndex, variantIndex) {
const product = orderPickerProducts[Number(productIndex)];
const variant = orderCatalogueVariants(product)[Number(variantIndex)];
if (!product || !variant) return;
const newItem = { productId: String(product._id || product.id || product.legacyId || ''), name: product.name, size: variant.sizeLabel, variantKey: variant.variantKey, category: product.category || product.type || 'Perfume', qty: 1, price: variant.price, image: variant.image || product.images?.[0] || product.image || '', itemType: 'product', __adminNew: true, __orderSourceIndex: null };
selectedOrder = { ...selectedOrder, items: [...(selectedOrder.items || [])] };
selectedOrder.items = [...(selectedOrder.items || []), newItem];
closeOrderProductPicker();
openOrderModal(selectedOrder._id || selectedOrder.orderId);
}
function removeOrderItem(index) {
if (!selectedOrder?.items?.length) return;
if (selectedOrder.items.length <= 1) return alert('An order must keep at least one item.');
selectedOrder = { ...selectedOrder, items: [...selectedOrder.items] };
selectedOrder.items.splice(Number(index), 1);
openOrderModal(selectedOrder._id || selectedOrder.orderId);
}
function openOrderModal(id) {
const draftMatches = selectedOrder && !orders.includes(selectedOrder) && (
String(selectedOrder._id) === String(id) || String(selectedOrder.orderId) === String(id)
);
if (!draftMatches) selectedOrder = orders.find(
o =>
String(o._id) === String(id) ||
String(o.orderId) === String(id)
);
if (!selectedOrder) return;
ensureOrderProductPickerUI();
selectedOrder.items = (selectedOrder.items || []).map((item, index) => {
if (item.__adminNew) return { ...item, __orderSourceIndex: null };
return { ...item, __orderSourceIndex: item.__orderSourceIndex === undefined ? index : item.__orderSourceIndex };
});
const orderId =
selectedOrder._id || selectedOrder.orderId;
const currentStatus =
adminNormalizedStatus(selectedOrder.status);
document.getElementById('modal-order-title').textContent =
`Order ${selectedOrder.orderId || selectedOrder._id}`;
document.getElementById('modal-order-sub').textContent =
`${selectedOrder.buyerEmail || ''} • ${
selectedOrder.phone || ''
}`;
const canEditItems = !['DISPATCHED','DELIVERED','CANCELLED','REJECTED'].includes(currentStatus);
const itemsHtml = (selectedOrder.items || [])
.map((item, index) => {
const sourceIndex = item.__adminNew ? '' : String(item.__orderSourceIndex ?? index);
if (!canEditItems) return `<div class="border rounded-lg p-3 bg-gray-50"><div class="font-semibold">${escapeHtml(item.name || 'Product')}</div><div class="text-gray-500 mt-1">${escapeHtml(item.size || '')}${item.qty ? ` × ${escapeHtml(item.qty)}` : ''}</div>${item.price !== undefined ? `<div class="font-bold mt-1">${formatINR(item.price)}</div>` : ''}</div>`;
return `<div class="border rounded-lg p-3 bg-gray-50 admin-order-item-edit" data-item-index="${index}" data-source-index="${sourceIndex}"><div class="flex items-start justify-between gap-2 mb-2"><div class="tiny font-semibold uppercase tracking-wide ${item.__adminNew ? 'text-green-700' : 'text-gray-500'}">${item.__adminNew ? 'New catalogue item' : 'Existing item · catalogue details locked'}${item.gift ? ' · Gift wrap' : ''}</div><button type="button" onclick="removeOrderItem(${index})" class="admin-order-item-remove px-2 py-1 border border-red-200 text-red-600 rounded hover:bg-red-50 tiny font-bold"><i class="fas fa-trash mr-1"></i>Remove</button></div><div class="grid grid-cols-1 sm:grid-cols-2 gap-2"><label class="tiny font-semibold">Product name<input data-item-field="name" readonly value="${escapeHtml(item.name || 'Product')}" class="w-full p-2 border rounded mt-1"></label><label class="tiny font-semibold">Size<input data-item-field="size" readonly value="${escapeHtml(item.size || '')}" class="w-full p-2 border rounded mt-1"></label><label class="tiny font-semibold">Quantity<input data-item-field="qty" type="number" min="1" max="999" value="${Number(item.qty || 1)}" class="w-full p-2 border rounded mt-1"></label><label class="tiny font-semibold">Unit price<input data-item-field="price" readonly value="${Number(item.price || 0)}" class="w-full p-2 border rounded mt-1"></label></div></div>`;
})
.join('');
const supportHtml = (selectedOrder.supportRequests || [])
.map(r => `
<div class="border rounded-lg p-3 mt-3 bg-gray-50">
<div class="flex justify-between gap-3">
<strong>Customer query</strong>
<span class="text-gray-400 tiny">
${
r.createdAt
? new Date(r.createdAt).toLocaleString('en-IN')
: ''
}
</span>
</div>
<div class="mt-2">
${escapeHtml(r.message || '')}
</div>
${
r.reply
? `
<div class="mt-3 rounded bg-green-50 p-3">
<strong>Your reply:</strong>
${escapeHtml(r.reply)}
</div>
`
: `
<div class="mt-3">
<label class="block font-semibold mb-1">
Quick reply suggestion
</label>
<select
onchange="applySupportReplyPreset(
'${r._id}',
this.value
)"
class="w-full rounded border p-2 bg-white"
>
<option value="">
Choose a suggested reply...
</option>
${getSupportReplyPresets(r.message)
.map(
p => `
<option value="${escapeHtml(p)}">
${escapeHtml(p)}
</option>
`
)
.join('')}
<option value="__custom__">
Other — write a custom reply
</option>
</select>
<textarea
id="support-reply-${r._id}"
rows="3"
class="mt-2 w-full rounded border p-2"
placeholder="Select a suggestion above or write a custom reply..."
></textarea>
<button
onclick="replyToSupport(
'${orderId}',
'${r._id}'
)"
class="mt-2 rounded bg-black px-3 py-2 text-white hover:text-yellow-500"
>
Send Reply
</button>
</div>
`
}
</div>
`)
.join('');
const statusOptions = [
{
value: 'ORDER_PLACED',
label: 'Order Placed'
},
{
value: 'PROCESSING',
label: 'Processing'
},
{
value: 'DISPATCHED',
label: 'Dispatched'
},
{
value: 'DELIVERED',
label: 'Delivered'
},
{
value: 'CANCELLED',
label: 'Cancelled'
},
{
value: 'REJECTED',
label: 'Rejected'
}
];
document.getElementById('modal-body').innerHTML = `
<!-- CUSTOMER DETAILS -->
<div class="space-y-4">
<div class="border rounded-xl p-4">
<h4 class="font-bold text-base mb-3">
Customer Details
</h4>
<div>
<strong>Name:</strong>
${escapeHtml(selectedOrder.name || '')}
</div>
<div class="mt-1">
<strong>Email:</strong>
${escapeHtml(selectedOrder.buyerEmail || '')}
</div>
<div class="mt-1">
<strong>Phone:</strong>
${escapeHtml(selectedOrder.phone || '')}
</div>
<div class="mt-1">
<strong>Address:</strong>
${escapeHtml(selectedOrder.shippingAddress || '')}
</div>
<div class="mt-3">
<strong>Payment:</strong>
${escapeHtml(selectedOrder.paymentMethod || '')}
</div>
<div class="font-bold text-lg mt-2">
Total: ${formatINR(selectedOrder.total)}
</div>
<div class="mt-3">
<span class="text-xs text-gray-500">
Current status
</span>
<div>
<span
class="inline-flex mt-1 px-3 py-1 rounded-full bg-gray-100 tiny font-semibold"
>
${escapeHtml(adminStatusLabel(currentStatus))}
</span>
</div>
</div>
<div class="mt-3 border-t pt-3">
<span class="text-xs text-gray-500">EEERP sales sync</span>
<div class="flex flex-wrap items-center gap-2 mt-1"><span class="inline-flex px-2 py-1 rounded tiny font-semibold ${selectedOrder.erpSyncState==='SYNCED'?'bg-green-100 text-green-700':selectedOrder.erpSyncState==='FAILED'?'bg-red-100 text-red-700':'bg-amber-100 text-amber-700'}">${escapeHtml(selectedOrder.erpSyncState||'PENDING')}</span><button type="button" onclick="retryEeerpSync('${orderId}',this,true)" class="px-2 py-1 border border-blue-300 text-blue-700 rounded tiny font-bold hover:bg-blue-50"><i class="fas fa-rotate mr-1"></i>${selectedOrder.erpSyncState==='SYNCED'?'Resync EEERP':'Retry EEERP sync'}</button></div>
${selectedOrder.erpSyncError?`<p class="tiny text-red-600 mt-1">${escapeHtml(selectedOrder.erpSyncError)}</p>`:''}
</div>
</div>
<!-- COURIER DETAILS -->
<div class="border rounded-xl p-4">
<div class="flex items-start justify-between gap-3 mb-3">
<div>
<h4 class="font-bold text-base">
Courier Details
</h4>
<p class="tiny text-gray-500 mt-1">
You can save or correct these details without
changing the order status.
</p>
</div>
<i class="fas fa-truck text-yellow-500 text-xl"></i>
</div>
<label class="block font-semibold mb-1">
Delivery Partner
</label>
<input
id="modal-delivery-partner"
type="text"
value="${escapeHtml(
selectedOrder.deliveryPartner || ''
)}"
placeholder="Example: Delhivery, Shiprocket, DTDC"
class="w-full p-2 border rounded outline-none focus:border-yellow-500"
>
<label class="block font-semibold mt-3 mb-1">
AWB / Tracking Number
</label>
<input
id="modal-awb"
type="text"
value="${escapeHtml(selectedOrder.awb || '')}"
placeholder="Enter AWB or tracking number"
class="w-full p-2 border rounded outline-none focus:border-yellow-500"
>
<div class="flex flex-wrap gap-2 mt-4">
<button
onclick="saveCourierDetails('${orderId}')"
id="save-courier-btn"
class="px-4 py-2 bg-black text-white rounded font-semibold hover:text-yellow-500 transition"
>
<i class="fas fa-save mr-1"></i>
Save Courier Details
</button>
${
selectedOrder.awb
? `
<button
onclick="copyOrderAwb()"
class="px-4 py-2 border rounded font-semibold hover:bg-gray-100"
>
<i class="fas fa-copy mr-1"></i>
Copy AWB
</button>
`
: ''
}
</div>
<p
id="courier-save-message"
class="tiny mt-2"
></p>
</div>
<!-- MANUAL STATUS CORRECTION -->
<div class="border rounded-xl p-4 border-orange-200 bg-orange-50">
<div class="flex items-start justify-between gap-3">
<div>
<h4 class="font-bold text-base">
Correct Order Status
</h4>
<p class="tiny text-gray-600 mt-1">
Use this only when you need to correct an
accidentally selected status or move an order
back to a previous stage.
</p>
</div>
<i class="fas fa-rotate-left text-orange-500 text-xl"></i>
</div>
<label class="block font-semibold mt-4 mb-1">
Select Status
</label>
<select
id="modal-manual-status"
class="w-full p-2 border rounded bg-white outline-none focus:border-orange-500"
>
${statusOptions
.map(
option => `
<option
value="${option.value}"
${
option.value === currentStatus
? 'selected'
: ''
}
>
${option.label}
</option>
`
)
.join('')}
</select>
<button
onclick="saveManualOrderStatus('${orderId}')"
id="save-manual-status-btn"
class="mt-3 px-4 py-2 bg-orange-600 text-white rounded font-semibold hover:bg-orange-700 transition"
>
<i class="fas fa-save mr-1"></i>
Save Corrected Status
</button>
<p
id="manual-status-message"
class="tiny mt-2"
></p>
</div>
</div>
<!-- ORDER DETAILS / ACTIONS -->
<div class="space-y-4">
<div class="border rounded-xl p-4">
<h4 class="font-bold text-base mb-3">
Ordered Items
</h4>
${canEditItems ? '<p class="tiny text-gray-500 mb-3">Catalogue name, size and price are locked. You can change quantity, remove a line, or add another product from the catalogue.</p>' : ''}
<div class="space-y-2">
${
itemsHtml ||
'<div class="text-gray-500">No items found.</div>'
}
</div>
${canEditItems ? `<div class="flex flex-wrap gap-2 mt-4"><button type="button" onclick="openOrderProductPicker()" class="px-4 py-2 border border-yellow-500 text-yellow-700 rounded font-semibold hover:bg-yellow-50"><i class="fas fa-plus mr-1"></i>Add product from catalogue</button><button type="button" onclick="saveOrderItems('${orderId}')" id="save-order-items-btn" class="px-4 py-2 bg-black text-white rounded font-semibold hover:text-yellow-500"><i class="fas fa-save mr-1"></i>Save item changes</button></div><p id="order-items-save-message" class="tiny mt-2"></p>` : '<p class="tiny text-gray-500 mt-3">Item editing is locked after dispatch.</p>'}
</div>
<!-- NORMAL WORKFLOW BUTTONS -->
<div class="border rounded-xl p-4">
<h4 class="font-bold text-base">
Order Actions
</h4>
<p class="tiny text-gray-500 mt-1 mb-3">
Use these buttons for the normal order workflow.
</p>
<div class="flex flex-wrap gap-2">
${
currentStatus === 'ORDER_PLACED'
? `
<button
onclick="acceptOrder('${orderId}')"
class="px-4 py-2 bg-green-600 text-white rounded font-semibold"
>
Accept Order
</button>
`
: ''
}
${
currentStatus === 'PROCESSING'
? `
<button
onclick="dispatchOrder('${orderId}')"
class="px-4 py-2 bg-blue-600 text-white rounded font-semibold"
>
Dispatch Order
</button>
`
: ''
}
${
currentStatus === 'DISPATCHED'
? `
<button
onclick="markDelivered('${orderId}')"
class="px-4 py-2 bg-green-700 text-white rounded font-semibold"
>
Mark Delivered
</button>
`
: ''
}
${
![
'CANCELLED',
'REJECTED',
'DELIVERED'
].includes(currentStatus)
? `
<button
onclick="rejectOrder('${orderId}')"
class="px-4 py-2 bg-red-600 text-white rounded font-semibold"
>
Reject Order
</button>
`
: ''
}
</div>
</div>
${
supportHtml
? `
<div class="border rounded-xl p-4">
<h4 class="font-bold text-base">
Customer Support Queries
</h4>
${supportHtml}
</div>
`
: ''
}
</div>
`;
document
.getElementById('order-modal')
.classList.remove('hidden');
document.body.style.overflow = 'hidden';
}
async function saveOrderItems(id) {
const message = document.getElementById('order-items-save-message');
const button = document.getElementById('save-order-items-btn');
const items = [...document.querySelectorAll('#modal-body .admin-order-item-edit')].map(row => {
const get = field => row.querySelector(`[data-item-field="${field}"]`)?.value || '';
const itemIndex = Number(row.dataset.itemIndex);
const current = selectedOrder?.items?.[itemIndex] || {};
const sourceIndex = row.dataset.sourceIndex || '';
const payload = { ...current, name: get('name').trim(), size: get('size').trim(), qty: Number(get('qty')) || 1 };
delete payload.__adminNew;
delete payload.__orderSourceIndex;
if (sourceIndex !== '') payload.sourceIndex = Number(sourceIndex);
return payload;
});
if (!items.length) return;
try {
button.disabled = true;
if (message) { message.textContent = 'Saving item changes…'; message.className = 'tiny mt-2 text-gray-600'; }
const { ok, body } = await adminFetch(`/api/admin/orders/${id}/items`, { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ items }) });
if (!ok) throw new Error(body.error || 'Could not update order items');
if (body.order) {
selectedOrder = body.order;
const index = orders.findIndex(order => String(order._id) === String(body.order._id) || String(order.orderId) === String(body.order.orderId));
if (index !== -1) orders[index] = body.order;
}
if (message) { message.textContent = 'Items updated using catalogue pricing. A confirmation email was queued for the customer.'; message.className = 'tiny mt-2 text-green-700 font-semibold'; }
await loadOrders();
await loadDashboard();
const fresh = orders.find(order => String(order._id) === String(id) || String(order.orderId) === String(id));
if (fresh) openOrderModal(fresh._id || fresh.orderId);
} catch (error) { if (message) { message.textContent = error.message; message.className = 'tiny mt-2 text-red-600'; } } finally { button.disabled = false; }
}
/* ================== SAVE COURIER DETAILS ================== */
async function saveCourierDetails(id) {
const deliveryPartner =
document
.getElementById('modal-delivery-partner')
?.value.trim() || '';
const awb =
document
.getElementById('modal-awb')
?.value.trim() || '';
const message =
document.getElementById('courier-save-message');
const button =
document.getElementById('save-courier-btn');
try {
if (message) {
message.textContent = 'Saving courier details...';
message.className = 'tiny mt-2 text-gray-600';
}
if (button) {
button.disabled = true;
button.innerHTML = `
<i class="fas fa-spinner fa-spin mr-1"></i>
Saving...
`;
}
const { ok, body } = await adminFetch(
`/api/admin/orders/${id}`,
{
method: 'PUT',
headers: {
'Content-Type': 'application/json'
},
body: JSON.stringify({
deliveryPartner,
awb
})
}
);
if (!ok) {
throw new Error(
body.error || 'Could not save courier details.'
);
}
if (message) {
message.textContent =
'Courier details saved successfully.';
message.className =
'tiny mt-2 text-green-600 font-semibold';
}
/*
Update currently selected order immediately
so the modal does not show stale information.
*/
if (body.order) {
selectedOrder = body.order;
const index = orders.findIndex(
order =>
String(order._id) === String(body.order._id) ||
String(order.orderId) ===
String(body.order.orderId)
);
if (index !== -1) {
orders[index] = body.order;
}
}
await loadOrders();
} catch (err) {
if (message) {
message.textContent =
err.message || 'Could not save courier details.';
message.className =
'tiny mt-2 text-red-600 font-semibold';
}
} finally {
if (button) {
button.disabled = false;
button.innerHTML = `
<i class="fas fa-save mr-1"></i>
Save Courier Details
`;
}
}
}
/* ================== MANUAL STATUS CORRECTION ================== */
async function saveManualOrderStatus(id) {
const status =
document.getElementById('modal-manual-status')?.value;
const message =
document.getElementById('manual-status-message');
const button =
document.getElementById('save-manual-status-btn');
if (!status) {
if (message) {
message.textContent = 'Please select a status.';
message.className = 'tiny mt-2 text-red-600';
}
return;
}
const currentStatus =
adminNormalizedStatus(selectedOrder?.status);
if (status === currentStatus) {
if (message) {
message.textContent =
'The order is already in this status.';
message.className =
'tiny mt-2 text-orange-700';
}
return;
}
const statusName = adminStatusLabel(status);
const confirmed = confirm(
`Change order status from "${adminStatusLabel(
currentStatus
)}" to "${statusName}"?\n\n` +
`This is an admin correction and can move the order ` +
`forward or backward in the workflow.`
);
if (!confirmed) return;
try {
if (message) {
message.textContent = 'Updating order status...';
message.className = 'tiny mt-2 text-gray-600';
}
if (button) {
button.disabled = true;
button.innerHTML = `
<i class="fas fa-spinner fa-spin mr-1"></i>
Updating...
`;
}
const payload = {
status,
adminOverride: true
};
/*
Preserve courier fields when changing status.
*/
const deliveryPartner =
document
.getElementById('modal-delivery-partner')
?.value.trim();
const awb =
document
.getElementById('modal-awb')
?.value.trim();
if (deliveryPartner !== undefined) {
payload.deliveryPartner = deliveryPartner;
}
if (awb !== undefined) {
payload.awb = awb;
}
/*
REJECTED status should still go through the
dedicated rejection modal because a reason is required.
*/
if (status === 'REJECTED') {
if (message) {
message.textContent =
'Use the Reject Order button to provide a rejection reason.';
message.className =
'tiny mt-2 text-red-600';
}
rejectOrder(id);
return;
}
const { ok, body } = await adminFetch(
`/api/admin/orders/${id}`,
{
method: 'PUT',
headers: {
'Content-Type': 'application/json'
},
body: JSON.stringify(payload)
}
);
if (!ok) {
throw new Error(
body.error || 'Could not update order status.'
);
}
if (message) {
message.textContent =
`Order status changed to ${statusName}.`;
message.className =
'tiny mt-2 text-green-600 font-semibold';
}
await loadOrders();
await loadDashboard();
/*
Reopen modal with fresh order data.
*/
const freshOrder = orders.find(
order =>
String(order._id) === String(id) ||
String(order.orderId) === String(id)
);
if (freshOrder) {
openOrderModal(
freshOrder._id || freshOrder.orderId
);
}
} catch (err) {
if (message) {
message.textContent =
err.message || 'Could not update order status.';
message.className =
'tiny mt-2 text-red-600 font-semibold';
}
} finally {
if (button) {
button.disabled = false;
button.innerHTML = `
<i class="fas fa-save mr-1"></i>
Save Corrected Status
`;
}
}
}
/* ================== COPY AWB ================== */
async function copyOrderAwb() {
const awb =
document
.getElementById('modal-awb')
?.value.trim();
if (!awb) {
alert('No AWB number is available to copy.');
return;
}
try {
await navigator.clipboard.writeText(awb);
} catch (err) {
console.error('Could not copy AWB:', err);
}
}
function closeOrderModal() { document.getElementById('order-modal').classList.add('hidden'); closeOrderProductPicker(); selectedOrder = null; }
async function acceptOrder(id) {
const { ok, body } = await adminFetch(`/api/admin/orders/${id}`, {
method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'PROCESSING' })
});
if (!ok) return alert(body.error || 'Could not accept order');
closeOrderModal();
await loadOrders();
await loadDashboard();
}
async function updateOrderProgress(id, status) {
const deliveryPartner = document.getElementById('modal-delivery-partner')?.value.trim() || '';
const awb = document.getElementById('modal-awb')?.value.trim() || '';
if (status === 'DISPATCHED' && (!deliveryPartner || !awb)) {
alert('Please enter delivery partner and AWB before dispatching.');
return;
}
const { ok, body } = await adminFetch(`/api/admin/orders/${id}`, {
method: 'PUT',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({ status, deliveryPartner, awb })
});
if (!ok) return alert(body.error || 'Could not update order');
closeOrderModal();
await loadOrders();
await loadDashboard();
}
function dispatchOrder(id) {
updateOrderProgress(id, 'DISPATCHED');
}
function markDelivered(id) {
updateOrderProgress(id, 'DELIVERED');
}
async function cancelAdminOrder(id) {
if (!confirm('Cancel this order?')) return;
const { ok, body } = await adminFetch(`/api/admin/orders/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'CANCELLED' }) });
if (!ok) return alert(body.error || 'Could not cancel order');
closeOrderModal(); await loadOrders(); await loadDashboard();
}
function rejectOrder(id) {
const order = orders.find(o => String(o._id) === String(id) || String(o.orderId) === String(id));
document.getElementById('reject-order-id').value = id;
document.getElementById('reject-order-reference').textContent = order ? `Order ${order.orderId || order._id} • ${order.name || order.buyerEmail || 'Customer'}` : `Order ${id}`;
document.getElementById('reject-reason-preset').value = '';
document.getElementById('reject-reason-text').value = '';
document.getElementById('reject-reason-count').textContent = '0/500';
document.getElementById('reject-order-msg').textContent = '';
document.getElementById('reject-order-modal').classList.remove('hidden');
document.body.style.overflow = 'hidden';
}
function closeRejectOrderModal() {
document.getElementById('reject-order-modal').classList.add('hidden');
document.body.style.overflow = '';
}
async function confirmRejectOrder() {
const id = document.getElementById('reject-order-id').value;
const rejectionReason = document.getElementById('reject-reason-text').value.trim();
const msg = document.getElementById('reject-order-msg');
const btn = document.getElementById('confirm-reject-order-btn');
if (!rejectionReason) {
msg.textContent = 'Please select or write a rejection reason.';
msg.className = 'tiny mt-2 text-red-600';
return;
}
try {
btn.disabled = true;
btn.textContent = 'Rejecting...';
const { ok, body } = await adminFetch(`/api/admin/orders/${id}`, {
method: 'PUT',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({ status: 'REJECTED', rejectionReason, adminOverride: true })
});
if (!ok) throw new Error(body.error || 'Could not reject order');
closeRejectOrderModal();
closeOrderModal();
await loadOrders();
await loadDashboard();
} catch (err) {
msg.textContent = err.message || 'Could not reject order';
msg.className = 'tiny mt-2 text-red-600';
} finally {
btn.disabled = false;
btn.textContent = 'Reject Order';
}
}
function getSupportReplyPresets(message = '') {
const q = String(message).toLowerCase();
const common = [
'Thank you for contacting Eternal Essence. We have received your query and are checking it now.',
'Thank you for the details. Our team is reviewing your request and will update you shortly.',
'We apologize for the inconvenience. We are checking this on priority and will assist you as soon as possible.'
];
if (/track|where|status|delivery|arrive|shipped|dispatch/.test(q)) return [
'Your order is being checked. We will share the latest delivery or tracking update with you shortly.',
'Your order has been dispatched. Please use the tracking details shared with your order to follow its journey.',
...common
];
if (/damage|broken|leak|wrong|incorrect/.test(q)) return [
'We are sorry about the issue with your order. Please share clear photos of the product and packaging so we can verify it and assist you.',
'Thank you for sharing the details. We are reviewing the damaged or incorrect item and will update you with the next resolution step shortly.',
...common
];
if (/refund|money|payment|paid|failed/.test(q)) return [
'We are checking the payment or refund status for your order and will update you shortly.',
'If an amount was debited for a failed payment, the reversal timeline depends on your bank or payment provider. We will also verify the transaction from our side.',
...common
];
if (/address|phone|contact|change/.test(q)) return [
'We have received your request to update the order details. If the order has not yet been dispatched, we will check whether the change can still be made.',
'Please share the complete corrected details. We will update them if the order has not entered the shipping process.',
...common
];
if (/cancel/.test(q)) return [
'We have received your cancellation request and are checking whether the order is still eligible for cancellation.',
'Your cancellation request is being reviewed. We will confirm the outcome shortly.',
...common
];
return common;
}
function applySupportReplyPreset(requestId, value) {
const input = document.getElementById(`support-reply-${requestId}`);
if (!input) return;
if (!value || value === '__custom__') {
if (value === '__custom__') input.focus();
return;
}
input.value = value;
}
async function replyToSupport(orderId, requestId) {
const input = document.getElementById(`support-reply-${requestId}`);
const reply = input?.value.trim();
if (!reply) return alert('Please write a reply first.');
const { ok, body } = await adminFetch(`/api/admin/orders/${orderId}/support/${requestId}/reply`, {
method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reply })
});
if (!ok) return alert(body.error || 'Could not save reply');
selectedOrder = body.order;
const index = orders.findIndex(order => String(order._id) === String(selectedOrder._id));
if (index >= 0) orders[index] = selectedOrder;
openOrderModal(selectedOrder._id);
}
async function retryEeerpSync(orderId,button=null,reopenModal=false){
const original=button?.innerHTML;
try{
if(button){button.disabled=true;button.innerHTML='<i class="fas fa-spinner fa-spin mr-1"></i>Syncing...';}
const{ok,body}=await adminFetch(`/api/admin/orders/${encodeURIComponent(orderId)}/eeerp-sync`,{method:'POST'});
if(!ok)throw new Error(body.error||'EEERP synchronization failed');
const index=orders.findIndex(order=>String(order._id)===String(body.order?._id));
if(index>=0)orders[index]=body.order;
applyOrderFilters();
renderCardOrdersTable();
if(reopenModal){selectedOrder=body.order;openOrderModal(body.order._id);}
else alert('The latest order data was synchronized with EEERP.');
}catch(error){alert(error.message||'EEERP synchronization failed');}
finally{if(button&&button.isConnected){button.disabled=false;button.innerHTML=original;}}
}
async function loadAdminProducts() {
try {
const { ok, body } = await adminFetch('/api/admin/products');
if (!ok) throw new Error(body.error || 'Could not load products');
adminProducts = body.products || [];
await syncAndLoadInventory();
renderInventoryProducts();
if (PRODUCT_CATALOGUE_PAGE) await loadCatalogVisibility();
} catch (err) {
document.getElementById('products-tbody').innerHTML = `<tr><td colspan="7" class="p-4 text-red-600">${escapeHtml(err.message)}</td></tr>`;
}
}
function ensureCatalogVisibilityUI(){
if(document.getElementById('catalog-visibility-section'))return;
const table=document.getElementById('products-tbody')?.closest('.overflow-auto');
if(!table)return;
table.insertAdjacentHTML('beforebegin','<section id="catalog-visibility-section" class="card p-5 mb-4"><div class="flex flex-col md:flex-row md:items-end justify-between gap-3"><div><h3 class="font-bold text-lg">Storefront Product Visibility</h3><p class="text-sm text-gray-600 mt-1">Hide a fragrance from the storefront without deleting it or changing existing orders. You can restore it here anytime.</p></div><input id="catalog-visibility-search" type="search" oninput="renderCatalogVisibility()" placeholder="Search perfumes and products" class="p-2 border rounded w-full md:max-w-sm"></div><div id="catalog-visibility-list" class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2 mt-4"></div><p id="catalog-visibility-message" class="text-sm mt-2" role="status"></p></section>');
}
function renderCatalogVisibility(){
ensureCatalogVisibilityUI();
const host=document.getElementById('catalog-visibility-list');if(!host)return;
const query=String(document.getElementById('catalog-visibility-search')?.value||'').trim().toLowerCase();
const products=adminCatalogVisibility.filter(item=>!query||`${item.name} ${item.category}`.toLowerCase().includes(query));
host.innerHTML=products.map(item=>`<label class="flex items-center gap-3 border rounded-lg p-3 bg-white"><input type="checkbox" ${item.isVisible?'checked':''} onchange="setCatalogProductVisibility('${escapeHtml(item.id)}',this.checked,this)"><span class="min-w-0"><b class="block text-sm">${escapeHtml(item.name)}</b><small class="text-gray-500">${escapeHtml(item.category)} · ${item.isVisible?'Shown on storefront':'Hidden from storefront'}</small></span></label>`).join('')||'<p class="text-sm text-gray-500 col-span-full">No matching products.</p>';
}
async function loadCatalogVisibility(){
if(!PRODUCT_CATALOGUE_PAGE)return;
ensureCatalogVisibilityUI();
try{const{ok,body}=await adminFetch('/api/admin/catalogue-visibility');if(!ok)throw new Error(body.error||'Could not load product visibility');adminCatalogVisibility=body.products||[];renderCatalogVisibility();}
catch(error){const host=document.getElementById('catalog-visibility-list');if(host)host.innerHTML=`<p class="text-sm text-red-600 col-span-full">${escapeHtml(error.message)}</p>`;}
}
async function setCatalogProductVisibility(id,isVisible,input){
const item=adminCatalogVisibility.find(product=>String(product.id)===String(id));if(!item)return;
const previous=item.isVisible,message=document.getElementById('catalog-visibility-message');
if(input)input.disabled=true;if(message){message.textContent='Saving product visibility…';message.className='text-sm mt-2 text-gray-500';}
try{
const{ok,body}=await adminFetch(`/api/admin/catalogue-visibility/${encodeURIComponent(id)}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({isVisible})});
if(!ok||body.isVisible!==isVisible)throw new Error(body.error||'The backend did not confirm the visibility change.');
if(message){message.textContent=`${item.name} is now ${isVisible?'shown on':'hidden from'} the storefront.`;message.className='text-sm mt-2 text-green-700';}
await loadAdminProducts();
}catch(error){item.isVisible=previous;if(input)input.checked=previous;if(message){message.textContent=error.message;message.className='text-sm mt-2 text-red-600';}}
finally{if(input?.isConnected)input.disabled=false;}
}
const ADMIN_FACTOR_SIZE_OPTIONS={Perfume:[['8ml','8 ml'],['20ml','20 ml'],['30mlgift','30 ml'],['50mlgift','50 ml'],['100mlgift','100 ml']],Attar:[['3ml','3 ml'],['6ml','6 ml'],['8ml','8 ml'],['12ml','12 ml']]};
function syncSharedFactorSizes(resetToDefault=false){const category=document.getElementById('inventory-factor-category');const size=document.getElementById('inventory-factor-size');if(!category||!size)return;const options=[...new Map([...(ADMIN_FACTOR_SIZE_OPTIONS[category.value]||[]),...inventoryRows.filter(row=>row.category===category.value&&row.variantKey!=='shared').map(row=>[row.variantKey,row.sizeLabel])]).entries()];const previous=size.value;size.innerHTML=options.map(([value,label])=>`<option value="${value}">${label}</option>`).join('');size.value=!resetToDefault&&options.some(([value])=>value===previous)?previous:options[0][0];}
function inventorySellingPrice(item) {
  return Number(item.websitePrice)>0 ? Number(item.websitePrice) : Math.round(Number(item.basePrice||0)*Number(item.priceMultiplier||1));
}
function inventoryMrp(item) {
  const price=inventorySellingPrice(item);
  return Math.max(price,Number(item.mrp)>0?Number(item.mrp):Math.ceil(price*1.35/100)*100-1);
}
function inventoryAvailable(item){return Math.max(0,Number(item.stock??12)-Number(item.reserved||0));}
function visibleInventoryRows() {
  const value=id=>document.getElementById(id)?.value||'';
  const query=value('inventory-search').trim().toLowerCase(),status=value('inventory-status-filter')||'all';
  const category=value('inventory-category-filter'),size=value('inventory-size-filter'),visibility=value('inventory-visibility-filter');
  const rows=inventoryRows.filter(item=>{
    const available=inventoryAvailable(item),threshold=Number(item.lowStockThreshold||4);
    return (!query||[item.name,item.sizeLabel,item.category].join(' ').toLowerCase().includes(query))
      &&(!category||item.category===category)&&(!size||item.variantKey===size)
      &&(!visibility||(visibility==='visible'?item.isStorefrontVisible!==false:item.isStorefrontVisible===false))
      &&(status==='all'||(status==='out'&&available===0)||(status==='critical'&&available>0&&available<=2)||(status==='low'&&available>0&&available<=threshold)||(status==='in'&&available>threshold));
  });
  const sort=value('inventory-sort');
  return rows.sort((a,b)=>(sort==='stock-asc'?inventoryAvailable(a)-inventoryAvailable(b):sort==='stock-desc'?inventoryAvailable(b)-inventoryAvailable(a):0)||String(a.name).localeCompare(String(b.name))||String(a.sizeLabel).localeCompare(String(b.sizeLabel),undefined,{numeric:true}));
}
function inventoryFiltersChanged(){selectedInventoryIds.clear();renderInventoryProducts();}
function selectedVisibleInventoryIds(){
  return visibleInventoryRows().filter(item=>selectedInventoryIds.has(String(item._id))).map(item=>String(item._id));
}
function ensureInventoryBulkControls() {
  const table=document.getElementById('products-tbody')?.closest('.overflow-auto');
  if(!table||document.getElementById('inventory-bulk-controls'))return;
  table.classList.add('inventory-table-scroll');table.querySelector('table').classList.add('inventory-workspace-table');
  const input=(id,label,placeholder='')=>'<label class="text-sm">'+label+'<input id="'+id+'" type="number" min="0.01" step="0.01" placeholder="'+placeholder+'" class="w-full p-2 border rounded bg-white"></label>';
  table.insertAdjacentHTML('beforebegin',
    '<div id="inventory-bulk-controls" class="mb-4 p-4 border rounded-lg bg-yellow-50">'+
    '<h3 class="font-bold mb-2">Prices, sizes & stock</h3><p class="text-sm text-gray-600 mb-3">Filter the catalogue, select the matching sizes and apply changes. Changing filters clears your selection. Direct prices affect selected sizes only.</p>'+
    '<div class="grid grid-cols-1 md:grid-cols-3 gap-2">'+
    '<input id="inventory-search" aria-label="Search catalogue" oninput="inventoryFiltersChanged()" placeholder="Search products" class="p-2 border rounded">'+
    '<select id="inventory-category-filter" aria-label="Category" onchange="inventoryFiltersChanged()" class="p-2 border rounded"></select>'+
    '<select id="inventory-size-filter" aria-label="Size" onchange="inventoryFiltersChanged()" class="p-2 border rounded"></select>'+
    '<select id="inventory-visibility-filter" aria-label="Product page visibility" onchange="inventoryFiltersChanged()" class="p-2 border rounded"><option value="">All visibility</option><option value="visible">Shown on product page</option><option value="hidden">Hidden from product page</option></select>'+
    '<select id="inventory-status-filter" aria-label="Stock status" onchange="inventoryFiltersChanged()" class="p-2 border rounded"><option value="all">All stock statuses</option><option value="out">Out of stock</option><option value="critical">Only 1–2 left</option><option value="low">Low stock</option><option value="in">In stock</option></select>'+
    '<select id="inventory-sort" aria-label="Sort variants" onchange="renderInventoryProducts()" class="p-2 border rounded"><option value="name">Product name</option><option value="stock-asc">Stock: low to high</option><option value="stock-desc">Stock: high to low</option></select></div>'+
    '<div class="flex flex-wrap gap-3 items-center my-3"><label><input id="inventory-select-all" type="checkbox" onchange="selectAllVisibleInventory(this.checked)"> Select filtered sizes</label><button type="button" onclick="clearInventorySelection()" class="border rounded p-2 bg-white">Clear</button><strong id="inventory-selection-count" aria-live="polite"></strong></div>'+
    '<div class="grid grid-cols-1 md:grid-cols-3 gap-2 items-end">'+input('inventory-bulk-website-price','Website price ₹','Leave blank to keep')+input('inventory-bulk-mrp','MRP ₹','Leave blank to keep')+
    '<button type="button" onclick="applyBulkInventoryPricing()" class="p-3 rounded bg-black text-yellow-400 font-bold">Apply price / MRP</button></div>'+
    '<div class="flex flex-wrap gap-2 mt-3"><button onclick="applyBulkInventoryVisibility(false)" class="p-2 rounded border bg-white">Hide selected sizes</button><button onclick="applyBulkInventoryVisibility(true)" class="p-2 rounded border bg-white">Show selected sizes</button><button onclick="resetInventoryPrices()" class="p-2 rounded border bg-white">Use factor-based prices</button></div>'+
    '<p class="text-sm text-gray-600 mt-2">Hidden 8 ml and 20 ml perfume sizes remain available in Custom Sets. They cannot be bought separately.</p>'+
    '<div class="flex flex-wrap gap-2 items-center mt-3"><label>Stock <input id="inventory-bulk-stock" type="number" min="0" step="1" placeholder="Quantity" class="w-28 border p-2 rounded"></label><button onclick="applyBulkInventoryStock()" class="p-2 border rounded bg-white">Apply stock</button></div>'+
    '<details class="mt-4"><summary class="cursor-pointer font-bold">Advanced: base prices & shared factors</summary><p class="text-sm my-2">Base prices affect every size of selected products. Factors affect every product in the selected category/size. Direct website-price overrides stay unchanged.</p>'+
    '<div class="grid grid-cols-1 md:grid-cols-3 gap-2 items-end">'+input('inventory-bulk-base-price','Product base price ₹')+'<button onclick="applyBulkInventoryBasePrice()" class="border p-2 rounded">Apply base price</button></div>'+
    '<div class="grid grid-cols-1 md:grid-cols-4 gap-2 mt-3"><select id="inventory-factor-category" onchange="syncSharedFactorSizes(true)" aria-label="Factor category" class="border p-2 rounded"><option>Perfume</option><option>Attar</option></select><select id="inventory-factor-size" aria-label="Factor size" class="border p-2 rounded"></select><input id="inventory-shared-factor" aria-label="Factor" type="number" min="0.000001" step="0.000001" placeholder="Factor" class="border p-2 rounded"><button onclick="applySharedInventoryFactor()" class="border p-2 rounded">Apply shared factor</button></div></details></div>'+
    '<details id="inventory-new-size-controls" class="mb-4 p-4 border rounded-lg bg-white"><summary class="font-bold cursor-pointer">Add a new product size</summary><div class="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3">'+
    '<label class="text-sm">Product<select id="inventory-new-size-product" class="w-full p-2 border rounded"></select></label><label class="text-sm">Size<input id="inventory-new-size-label" placeholder="e.g. 10 ml" class="w-full p-2 border rounded"></label>'+
    input('inventory-new-size-price','Website price ₹')+input('inventory-new-size-mrp','MRP ₹')+
    '<label class="text-sm">Initial stock<input id="inventory-new-size-stock" type="number" min="0" step="1" value="0" class="w-full p-2 border rounded"></label></div>'+
    '<div class="flex flex-wrap gap-3 items-center mt-3"><label><input id="inventory-new-size-visible" type="checkbox" checked> Show on product pages</label><button onclick="addInventorySize()" class="p-3 bg-black text-yellow-400 rounded font-bold">Add size</button></div><p id="inventory-new-size-message" class="text-sm mt-2" role="status"></p></details>');
  table.querySelector('thead tr').innerHTML='<th class="p-3">Select</th><th class="p-3">Product / size</th><th class="p-3">Website price & MRP</th><th class="p-3">Availability</th><th class="p-3">Save</th>';
  syncSharedFactorSizes();
}
function refreshInventoryOptions() {
  const options=(id,values,label)=>{
    const el=document.getElementById(id);if(!el)return;
    const previous=el.value;
    el.innerHTML='<option value="">'+label+'</option>'+values.map(([value,text])=>'<option value="'+escapeHtml(value)+'">'+escapeHtml(text)+'</option>').join('');
    if(values.some(([value])=>value===previous))el.value=previous;
  };
  options('inventory-category-filter',[...new Set(inventoryRows.map(i=>i.category))].filter(Boolean).sort().map(c=>[c,c]),'All categories');
  options('inventory-size-filter',[...new Map(inventoryRows.map(i=>[i.variantKey,i.sizeLabel])).entries()].sort((a,b)=>a[1].localeCompare(b[1],undefined,{numeric:true})),'All sizes');
  const products=[...new Map(inventoryRows.filter(i=>!i.sharedStock&&i.variantKey!=='shared').map(i=>[String(i.productId),i])).values()].sort((a,b)=>a.name.localeCompare(b.name));
  options('inventory-new-size-product',products.map(i=>[String(i.productId),i.name+' · '+i.category]),'Choose product');
}
function renderInventoryProducts() {
  ensureInventoryBulkControls();refreshInventoryOptions();
  const rows=visibleInventoryRows(),ids=selectedVisibleInventoryIds();
  document.getElementById('inventory-selection-count').textContent=ids.length+' selected / '+rows.length+' matching sizes';
  const all=document.getElementById('inventory-select-all');all.checked=!!rows.length&&ids.length===rows.length;all.indeterminate=ids.length>0&&ids.length<rows.length;
  document.getElementById('products-tbody').innerHTML=rows.map(item=>{
    const id=String(item._id),available=inventoryAvailable(item),price=inventorySellingPrice(item),mrp=inventoryMrp(item);
    return '<tr class="border-b '+(selectedInventoryIds.has(id)?'bg-yellow-50':'')+'"><td class="p-3"><input type="checkbox" aria-label="Select '+escapeHtml(item.name+' '+item.sizeLabel)+'" '+(selectedInventoryIds.has(id)?'checked':'')+' onchange="toggleInventorySelection(\''+id+'\',this.checked)"></td>'+
    '<td class="p-3"><b>'+escapeHtml(item.name)+'</b><div class="text-sm">'+escapeHtml(item.sizeLabel)+' · '+escapeHtml(item.category)+'</div><small class="text-gray-500">'+(Number(item.websitePrice)>0?'Direct price':'Factor-based price')+'</small></td>'+
    '<td class="p-3" style="min-width:170px"><label class="block text-sm">Website ₹<input id="website-price-'+id+'" type="number" min="0.01" step="0.01" value="'+price+'" class="w-full p-2 border rounded"></label><label class="block text-sm mt-2">MRP ₹<input id="mrp-'+id+'" type="number" min="0.01" step="0.01" value="'+mrp+'" class="w-full p-2 border rounded"></label></td>'+
    '<td class="p-3" style="min-width:180px"><label class="block text-sm">Stock<input id="stock-'+id+'" type="number" min="0" step="1" value="'+Number(item.stock??12)+'" class="w-24 ml-2 p-2 border rounded"></label><div class="text-sm my-2">'+available+' available · '+Number(item.reserved||0)+' reserved</div><label class="text-sm"><input id="visible-'+id+'" type="checkbox" '+(item.isStorefrontVisible!==false?'checked':'')+'> Show on product page</label></td>'+
    '<td class="p-3"><button onclick="saveInventoryStock(\''+id+'\')" class="p-3 bg-black text-yellow-400 rounded">Save size</button></td></tr>';
  }).join('')||'<tr><td colspan="5" class="p-4">No matching sizes.</td></tr>';
}
function toggleInventorySelection(id,checked){if(checked)selectedInventoryIds.add(String(id));else selectedInventoryIds.delete(String(id));renderInventoryProducts();}
function selectAllVisibleInventory(checked){visibleInventoryRows().forEach(item=>checked?selectedInventoryIds.add(String(item._id)):selectedInventoryIds.delete(String(item._id)));renderInventoryProducts();}
function clearInventorySelection(){selectedInventoryIds.clear();renderInventoryProducts();}
async function editSelectedInventory(changes,description) {
  const ids=selectedVisibleInventoryIds();
  if(!ids.length)return alert('Select at least one filtered size.');
  if(!confirm(description+' for '+ids.length+' selected size(s)?'))return;
  try {
    const {ok,body}=await adminFetch('/api/admin/inventory/bulk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids,...changes})});
    if(!ok)throw new Error(body.error||'Could not save changes');
    await syncAndLoadInventory();selectedInventoryIds.clear();renderInventoryProducts();
  } catch(error){alert(error.message);}
}
function applyBulkInventoryPricing(){
  const price=document.getElementById('inventory-bulk-website-price').value.trim(),mrp=document.getElementById('inventory-bulk-mrp').value.trim(),changes={};
  if(price)changes.websitePrice=Number(price);if(mrp)changes.mrp=Number(mrp);
  if(!Object.keys(changes).length)return alert('Enter a website price, MRP, or both.');
  if(Object.values(changes).some(value=>!Number.isFinite(value)||value<=0))return alert('Prices must be greater than zero.');
  return editSelectedInventory(changes,'Apply '+(price?'website price ₹'+price+' ':'')+(mrp?'MRP ₹'+mrp:''));
}
function applyBulkInventoryVisibility(visible){return editSelectedInventory({isStorefrontVisible:visible},visible?'Show on product pages':'Hide from product pages (keep Custom Set availability)');}
function resetInventoryPrices(){return editSelectedInventory({websitePrice:null},'Restore factor-based website prices; keep MRP unchanged');}
function applyBulkInventoryStock(){
  const value=document.getElementById('inventory-bulk-stock').value;
  if(value===''||!Number.isInteger(Number(value))||Number(value)<0)return alert('Enter a whole stock quantity of 0 or more.');
  return editSelectedInventory({stock:Number(value)},'Set stock to '+value);
}
function applyBulkInventoryBasePrice(){
  const value=Number(document.getElementById('inventory-bulk-base-price').value);
  if(!Number.isFinite(value)||value<=0)return alert('Enter a valid base price.');
  return editSelectedInventory({basePrice:value},'Set product-wide base price to ₹'+value+' (affects all sizes, except direct overrides)');
}
async function addInventorySize() {
  const value=id=>document.getElementById(id).value;
  const msg=document.getElementById('inventory-new-size-message');
  const payload={productId:value('inventory-new-size-product'),sizeLabel:value('inventory-new-size-label').trim(),websitePrice:Number(value('inventory-new-size-price')),mrp:Number(value('inventory-new-size-mrp')),stock:Number(value('inventory-new-size-stock')),isStorefrontVisible:document.getElementById('inventory-new-size-visible').checked};
  msg.textContent='Saving…';
  try {
    const {ok,body}=await adminFetch('/api/admin/inventory/size',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    if(!ok)throw new Error(body.error||'Could not add size');
    await syncAndLoadInventory();renderInventoryProducts();msg.textContent=payload.sizeLabel+' added. Initial stock: '+payload.stock+'.';
    document.getElementById('inventory-new-size-label').value='';
  }catch(error){msg.textContent=error.message;}
}
async function applySharedInventoryFactor(){
  const category=document.getElementById('inventory-factor-category').value,variantKey=document.getElementById('inventory-factor-size').value,priceMultiplier=Number(document.getElementById('inventory-shared-factor').value);
  if(!Number.isFinite(priceMultiplier)||priceMultiplier<=0)return alert('Enter a valid factor.');
  if(!confirm('Apply factor '+priceMultiplier+' to all '+category+' '+variantKey+' variants? Direct prices remain unchanged.'))return;
  try {
    const {ok,body}=await adminFetch('/api/admin/inventory/factor',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({category,variantKey,priceMultiplier})});
    if(!ok)throw new Error(body.error||'Could not update factor');
    await syncAndLoadInventory();renderInventoryProducts();
  }catch(error){alert(error.message);}
}
function productImage(product) {
const img = product.images?.[0] || product.image || '';
if (!img) return '';
if (img.startsWith('http')) return img;
if (img.startsWith('/')) return img;
if (img.startsWith('products/')) return `/${img}`;
if (product.source === 'hardcoded') return img;
return `${BACKEND_BASE_URL}/products/${img}`;
}
async function loadHardcodedProducts() {
try {
const { ok, body } = await adminFetch('/api/products');
if (!ok || !Array.isArray(body.products)) throw new Error(body.error || 'Catalogue API is unavailable.');
hardcodedProducts = body.products.map(p => ({
...p,
id: p._id || p.id || p.legacyId,
category: p.category || p.type || 'Perfume',
source: 'hardcoded'
}));
} catch (err) {
console.warn('Could not load hardcoded products for gift picker', err);
hardcodedProducts = [];
}
}
async function syncAndLoadInventory() {
  const sync=await adminFetch('/api/admin/inventory/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  if(!sync.ok)throw new Error(sync.body.error||'Could not initialize inventory');
  const {ok,body}=await adminFetch('/api/admin/inventory');
  if(!ok||!Array.isArray(body.inventory))throw new Error(body.error||'Invalid inventory response');
  const allRows=body.inventory;
  const giftRows=new Set(allRows.filter(row=>/perfume/i.test(row.category||'')&&/^(30|50|100)mlgift$/.test(row.variantKey)).map(row=>`${row.productId}:${row.variantKey.replace('gift','')}`));
  inventoryRows=allRows.filter(row=>!/perfume/i.test(row.category||'')||!giftRows.has(`${row.productId}:${row.variantKey}`))
    .map(row=>/perfume/i.test(row.category||'')&&/^(30|50|100)mlgift$/.test(row.variantKey)?{...row,sizeLabel:row.sizeLabel.replace(/\s*Gift$/i,'')}:row);
  inventoryByProductId=new Map(inventoryRows.map(item=>[item.productId+':'+item.variantKey,item]));
}
async function saveInventoryStock(id) {
  const stock=Number(document.getElementById('stock-'+id).value),websitePrice=Number(document.getElementById('website-price-'+id).value),mrp=Number(document.getElementById('mrp-'+id).value),isStorefrontVisible=document.getElementById('visible-'+id).checked;
  const original=inventoryRows.find(item=>String(item._id)===String(id));
  const payload={stock,isStorefrontVisible};
  // Saving stock or visibility alone must not turn automatic prices into overrides.
  if(websitePrice!==inventorySellingPrice(original))payload.websitePrice=websitePrice;
  if(mrp!==inventoryMrp(original))payload.mrp=mrp;
  if(!Number.isInteger(stock)||stock<0||!Number.isFinite(websitePrice)||websitePrice<=0||!Number.isFinite(mrp)||mrp<websitePrice)return alert('Check stock and prices. MRP must be at least the website price.');
  try {
    const {ok,body}=await adminFetch('/api/admin/inventory/'+encodeURIComponent(id),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    if(!ok)throw new Error(body.error||'Could not save size');
    await syncAndLoadInventory();renderInventoryProducts();
  }catch(error){alert(error.message);}
}
function adminInventoryVariants(product){const categoryName=String(product.category||product.type||'Perfume'),category=categoryName.toLowerCase(),images=product.images||[],supplied=new Map((product.sizes||[]).map(size=>[`${Number(size.value)}ml${/gift/i.test(size.unit||'')?'gift':''}`,Number(size.priceMultiplier)]));if(product.sharedStock)return[{sizeLabel:'Shared stock',variantKey:'shared',image:images[0]||product.image||'',priceMultiplier:1}];const labels=category.includes('attar')?['3 ml','6 ml','8 ml','12 ml']:category.includes('perfume')?['8 ml','20 ml','30 ml','50 ml','100 ml']:['Default'];const indexes=category.includes('attar')?[0,0,0,0]:[1,2,6,7,8];return labels.map((sizeLabel,index)=>{const variantKey=sizeLabel==='Default'?'default':`${sizeLabel.match(/[\d.]+/)?.[0]}ml${category.includes('perfume')&&index>=2?'gift':''}`;return{sizeLabel,variantKey,image:images[indexes[index]]||images[0]||product.image||'',priceMultiplier:supplied.get(variantKey)||ADMIN_PRICE_FACTORS[categoryName]?.[variantKey]||1};});}
function getGiftProducts() {
const dbProducts = (adminProducts || []).map(p => ({ ...p, source: 'backend' }));
const seen = new Set();
return [...hardcodedProducts, ...dbProducts].filter(product => {
const key = `${product.source}:${product._id || product.id || product.name}`;
if (seen.has(key)) return false;
seen.add(key);
return true;
});
}
function giftImageBySize(product, sizeLabel) {
const idxMap = { '8 ml': 1, '20 ml': 2, '30 ml': 6, '50 ml': 7, '100 ml': 8, '30 ml Gift': 6, '50 ml Gift': 7, '100 ml Gift': 8 };
const idx = product.category === 'Perfume' ? (idxMap[sizeLabel] || 0) : 0;
const img = product.images?.[idx] || product.images?.[0] || product.image || '';
if (!img) return '';
if (product.source === 'hardcoded') return img;
return img.startsWith('http') ? img : `${BACKEND_BASE_URL}/products/${img}`;
}
function syncGiftSummary() {
const name = document.getElementById('b-gift-name').value;
const size = document.getElementById('b-gift-size').value;
const type = document.getElementById('b-gift-type').value;
document.getElementById('b-gift-summary').textContent = name ? `${name} ${size ? `(${size})` : ''}${type ? ` - ${type}` : ''}` : 'No gift selected';
}
function toggleGiftPickerPanel() {
const enabled = document.getElementById('b-gift-enabled').checked;
const panel = document.getElementById('b-gift-picker-panel');
if (panel) panel.classList.toggle('hidden', !enabled);
if (!enabled) {
['b-gift-name','b-gift-size','b-gift-product-id','b-gift-type','b-gift-image','b-min-cart-value'].forEach(id => {
const el = document.getElementById(id);
if (el) el.value = '';
});
syncGiftSummary();
}
}
function openGiftPicker() {
renderGiftPicker();
document.getElementById('gift-picker-modal').classList.remove('hidden');
}
function closeGiftPicker() {
document.getElementById('gift-picker-modal').classList.add('hidden');
}
function renderGiftPicker() {
const grid = document.getElementById('gift-picker-grid');
if (!grid) return;
const q = (document.getElementById('gift-search')?.value || '').trim().toLowerCase();
const type = document.getElementById('gift-type-filter')?.value || '';
const size = document.getElementById('gift-size')?.value || '8 ml';
const list = getGiftProducts().filter(p =>
(!q || [p.name, p.family, p.inspiredBy].join(' ').toLowerCase().includes(q)) &&
(!type || p.category === type)
);
grid.innerHTML = list.map(p => {
const img = giftImageBySize(p, size) || productImage(p);
const key = `${p.source}:${p._id || p.id || p.name}`;
return `
<button type="button" onclick="selectGiftProductByKey('${escapeHtml(key)}')" class="text-left border rounded overflow-hidden hover:border-yellow-500 bg-white">
<div class="aspect-[4/5] bg-gray-100"><img src="${img}" class="w-full h-full object-cover" onerror="this.style.display='none'"></div>
<div class="p-2">
<div class="font-semibold text-sm truncate">${escapeHtml(p.name)}</div>
<div class="tiny text-gray-500">${escapeHtml(p.category || '')} ${p.source === 'hardcoded' ? '- index.html' : '- admin'}</div>
</div>
</button>`;
}).join('') || '<p class="col-span-full text-gray-500">No products found.</p>';
}
function selectGiftProductByKey(key) {
const product = getGiftProducts().find(p => `${p.source}:${p._id || p.id || p.name}` === key);
if (!product) return;
const size = document.getElementById('gift-size').value;
const image = giftImageBySize(product, size) || productImage(product);
document.getElementById('b-gift-product-id').value = product._id || product.id || product.name;
document.getElementById('b-gift-name').value = product.name || '';
document.getElementById('b-gift-size').value = size;
document.getElementById('b-gift-type').value = product.category || product.type || '';
document.getElementById('b-gift-image').value = image;
document.getElementById('b-gift-enabled').checked = true;
toggleGiftPickerPanel();
syncGiftSummary();
closeGiftPicker();
}
function collectProductForm() {
return {
name: document.getElementById('p-name').value.trim(),
description: document.getElementById('p-description').value.trim(),
category: document.getElementById('p-category').value,
price: Number(document.getElementById('p-price').value),
inspiredBy: document.getElementById('p-inspired').value.trim(),
gender: document.getElementById('p-gender').value,
family: document.getElementById('p-family').value.trim(),
season: document.getElementById('p-season').value.trim(),
time: document.getElementById('p-time').value,
notes: {
top: document.getElementById('p-top').value.trim(),
mid: document.getElementById('p-mid').value.trim(),
base: document.getElementById('p-base').value.trim()
},
accords: document.getElementById('p-accords').value.split(',').map(x => x.trim()).filter(Boolean),
images: document.getElementById('p-images').value.split(',').map(x => x.trim()).filter(Boolean),
isActive: true
};
}
function clearProductForm() {
['p-name','p-description','p-price','p-inspired','p-family','p-season','p-top','p-mid','p-base','p-accords','p-images'].forEach(id => {
document.getElementById(id).value = '';
});
}
async function saveProduct() {
const msg = document.getElementById('add-product-msg');
const payload = collectProductForm();
if (!payload.name || !payload.category || !payload.price) {
msg.textContent = 'Name, category and price are required.';
msg.className = 'text-sm mt-2 text-red-600';
return;
}
try {
msg.textContent = 'Saving product...';
msg.className = 'text-sm mt-2 text-gray-600';
const { ok, body } = await adminFetch('/api/admin/products', {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify(payload)
});
if (!ok) throw new Error(body.error || 'Product save failed');
msg.textContent = 'Product added.';
msg.className = 'text-sm mt-2 text-green-600';
clearProductForm();
await loadAdminProducts();
} catch (err) {
msg.textContent = err.message;
msg.className = 'text-sm mt-2 text-red-600';
}
}
async function toggleProductStatus(id, isActive) {
await adminFetch(`/api/admin/products/${id}`, {
method: 'PUT',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({ isActive })
});
loadAdminProducts();
}
async function deleteProduct(id) {
if (!confirm('Delete this product?')) return;
await adminFetch(`/api/admin/products/${id}`, { method: 'DELETE' });
loadAdminProducts();
}
function applyDateFilter() {
dateFilter.startDate = document.getElementById('from-date').value || null;
dateFilter.endDate = document.getElementById('to-date').value || null;
loadDashboard();
loadOrders();
}
function resetDateFilter() {
dateFilter = { startDate: null, endDate: null };
document.getElementById('from-date').value = '';
document.getElementById('to-date').value = '';
loadDashboard();
loadOrders();
}
document.getElementById('chart-view').addEventListener('change', loadDashboard);
loginCard?.addEventListener('keydown', event => {
if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); btnLogin?.click(); }
});
document.getElementById('user-search').addEventListener('input', loadUsers);
document.getElementById('btn-add-product').addEventListener('click', saveProduct);
document.getElementById('b-size').addEventListener('change', syncBundleQtyOptions);
document.getElementById('b-gift-enabled').addEventListener('change', toggleGiftPickerPanel);
syncBundleQtyOptions();
toggleGiftPickerPanel();
function setupProductCataloguePage(){
if(!document.getElementById('admin-products-link')){const link=document.createElement('a');link.id='admin-products-link';link.href=PRODUCT_CATALOGUE_PAGE?'/admin':'/admin/products';link.className='px-3 py-2 border border-yellow-500 rounded text-sm font-bold text-yellow-400 hover:bg-yellow-500 hover:text-black';link.textContent=PRODUCT_CATALOGUE_PAGE?'Back to Dashboard':'Product Catalogue';btnLogout?.parentElement?.insertBefore(link,btnLogout);}
const addCard=document.getElementById('btn-add-product')?.closest('.card'),stockCard=document.getElementById('products-tbody')?.closest('.card');
if(!PRODUCT_CATALOGUE_PAGE){addCard?.classList.add('hidden');stockCard?.classList.add('hidden');if(!document.getElementById('product-catalogue-shortcut')){const shortcut=document.createElement('a');shortcut.id='product-catalogue-shortcut';shortcut.href='/admin/products';shortcut.className='card p-5 border-l-4 border-yellow-500 flex items-center justify-between gap-4 hover:bg-yellow-50 transition';shortcut.innerHTML='<div><b class="text-lg">Product Catalogue, Stock & Pricing</b><p class="tiny text-gray-500 mt-1">Control product stock, base prices and shared size factors from one inventory workspace.</p></div><span class="px-4 py-2 bg-black text-yellow-400 rounded font-bold whitespace-nowrap">Open Catalogue →</span>';dashboardEl.insertBefore(shortcut,dashboardEl.children[1]||null);}return;}
document.title='Product Catalogue — Eternal Essence Admin';
if(!stockCard||document.getElementById('product-catalogue-page')){dashboardEl.classList.add('ee-route-ready');return;}
[...dashboardEl.children].forEach(child=>child.classList.add('hidden'));
const page=document.createElement('section');page.id='product-catalogue-page';page.className='space-y-6';page.innerHTML='<div class="card p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 border-l-4 border-yellow-500"><div><span class="tiny uppercase tracking-widest text-yellow-700 font-bold">Inventory workspace</span><h1 class="text-3xl font-bold mt-1">Product Catalogue, Stock & Pricing</h1><p class="text-sm text-gray-500 mt-2">Update stock, each product base price, and category-wide size factors from the same table.</p></div><a href="/admin" class="px-4 py-2 bg-black text-yellow-400 rounded font-bold text-center">Back to Dashboard</a></div>';
if(addCard){addCard.classList.remove('hidden','mt-8');page.appendChild(addCard);}
stockCard.classList.remove('hidden','mt-8');const title=stockCard.querySelector('h3');if(title)title.textContent='Variant Stock & Pricing Management';page.appendChild(stockCard);dashboardEl.appendChild(page);ensureInventoryBulkControls();
dashboardEl.classList.add('ee-route-ready');
}
function setupAnalyticsPage(){
if(!document.getElementById('admin-analytics-link')){const link=document.createElement('a');link.id='admin-analytics-link';link.href=ANALYTICS_PAGE?'/admin':'/admin/analytics';link.className='px-3 py-2 border border-yellow-500 rounded text-sm font-bold text-yellow-400 hover:bg-yellow-500 hover:text-black';link.textContent=ANALYTICS_PAGE?'Back to Dashboard':'Analytics';btnLogout?.parentElement?.insertBefore(link,btnLogout);}
if(!ANALYTICS_PAGE){if(!PRODUCT_CATALOGUE_PAGE&&!document.getElementById('analytics-shortcut')){const shortcut=document.createElement('a');shortcut.id='analytics-shortcut';shortcut.href='/admin/analytics';shortcut.className='card p-5 border-l-4 border-blue-500 flex items-center justify-between gap-4 hover:bg-blue-50 transition';shortcut.innerHTML='<div><b class="text-lg">Analytics & visitor intelligence</b><p class="tiny text-gray-500 mt-1">Explore revenue trends, customer behaviour, visitor IPs, locations and searches.</p></div><span class="px-4 py-2 bg-black text-yellow-400 rounded font-bold whitespace-nowrap">Open Analytics →</span>';dashboardEl.insertBefore(shortcut,dashboardEl.children[1]||null);}return;}
if(document.getElementById('analytics-page')){dashboardEl.classList.add('ee-route-ready');return;}
const page=document.createElement('section');page.id='analytics-page';page.className='space-y-6';page.innerHTML='<div class="card p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 border-l-4 border-blue-500"><div><span class="tiny uppercase tracking-widest text-blue-700 font-bold">Business intelligence</span><h1 class="text-3xl font-bold mt-1">Analytics & visitor intelligence</h1><p class="text-sm text-gray-500 mt-2">Revenue, orders, customer behaviour, searches, visitor IPs and approximate locations.</p></div><a href="/admin" class="px-4 py-2 bg-black text-yellow-400 rounded font-bold text-center">Back to Dashboard</a></div>';
[...dashboardEl.children].forEach(child=>child.classList.add('hidden'));
dashboardEl.appendChild(page);
dashboardEl.classList.add('ee-route-ready');
}
function finalizeAnalyticsPage(){
setupAnalyticsPage();
const page=document.getElementById('analytics-page');
if(!page)return;
['advanced-analytics','visitor-analytics-section'].forEach(id=>{const section=document.getElementById(id);if(section){section.classList.remove('hidden');page.appendChild(section);}});
dashboardEl.classList.add('ee-route-ready');
}
function finalizeProductCataloguePage(){
const page=document.getElementById('product-catalogue-page');
if(!page)return;
[...dashboardEl.children].forEach(child=>{if(child!==page&&!child.closest('#product-catalogue-page'))child.classList.add('hidden');});
page.classList.remove('hidden');
dashboardEl.classList.add('ee-route-ready');
}
setupProductCataloguePage();
setupAnalyticsPage();
(function init() {
function setupOrderManagementControls() {
const search = document.getElementById('q-search');
const status = document.getElementById('status-filter');
const rows = document.getElementById('rows-per-page');
const clear = document.getElementById('clear-order-search');
const reset = document.getElementById('reset-order-filters');
let searchTimer;
search?.addEventListener('input', () => {
clear?.classList.toggle('hidden', !search.value);
clearTimeout(searchTimer);
searchTimer = setTimeout(applyOrderFilters, 180);
});
status?.addEventListener('change', applyOrderFilters);
rows?.addEventListener('change', () => { page = 1; renderOrdersPage(); });
clear?.addEventListener('click', () => {
search.value = '';
clear.classList.add('hidden');
search.focus();
applyOrderFilters();
});
reset?.addEventListener('click', resetOrderFilters);
document.getElementById('prev-page')?.addEventListener('click', () => {
if (page > 1) { page--; renderOrdersPage(); }
});
document.getElementById('next-page')?.addEventListener('click', () => {
if (page * rowsPerPage < filtered.length) { page++; renderOrdersPage(); }
});
document.getElementById('reject-reason-preset')?.addEventListener('change', e => {
const textarea = document.getElementById('reject-reason-text');
if (e.target.value === '__custom__') {
textarea.value = '';
textarea.focus();
} else if (e.target.value) {
textarea.value = e.target.value;
}
document.getElementById('reject-reason-count').textContent = `${textarea.value.length}/500`;
});
document.getElementById('reject-reason-text')?.addEventListener('input', e => {
document.getElementById('reject-reason-count').textContent = `${e.target.value.length}/500`;
});
}
setupOrderManagementControls();
setAuthUI(); if (adminToken) initData(); })();

(function () {
  function renderWhatsAppSubscribers(consents) {
    const list = document.getElementById('wa-subscriber-list');
    if (!list) return;
    list.innerHTML = (consents || []).map(item => `<div class="border rounded p-3"><b class="text-sm">${escapeHtml(item.normalizedPhone || '')}</b><div class="tiny text-gray-500">Opted in ${item.optInAt ? new Date(item.optInAt).toLocaleString('en-IN') : '—'} · ${escapeHtml(item.optInSource || 'website')}</div></div>`).join('') || '<p class="tiny text-gray-500">No active WhatsApp subscribers.</p>';
  }

  async function toggleWhatsAppPhoneVisibility(reveal) {
    const message = document.getElementById('wa-phone-visibility-message');
    try {
      const response = await adminFetch(`/api/admin/whatsapp/campaigns?revealPhones=${reveal ? 'true' : 'false'}`);
      if (!response.ok) throw new Error(response.body?.error || 'Could not load subscriber numbers.');
      renderWhatsAppSubscribers(response.body.recentConsents || []);
      if (message) message.textContent = reveal ? 'Full numbers are visible to this admin session.' : 'Numbers are masked.';
    } catch (error) {
      if (message) message.textContent = error.message;
    }
  }

  function ensureWhatsAppPhoneVisibilityControl() {
    const list = document.getElementById('wa-subscriber-list');
    if (!list || document.getElementById('wa-show-phone')) return;
    const heading = list.previousElementSibling;
    if (!heading) return;
    const control = document.createElement('div');
    control.className = 'flex items-center gap-2 mb-2';
    control.innerHTML = '<label class="tiny flex items-center gap-2"><input id="wa-show-phone" type="checkbox" class="accent-green-600"> Show full mobile numbers</label><span id="wa-phone-visibility-message" class="tiny text-gray-500">Numbers are masked.</span>';
    heading.insertAdjacentElement('afterend', control);
    control.querySelector('#wa-show-phone').addEventListener('change', event => toggleWhatsAppPhoneVisibility(event.target.checked));
  }

  const observer = new MutationObserver(ensureWhatsAppPhoneVisibilityControl);
  observer.observe(document.body, { childList: true, subtree: true });
  ensureWhatsAppPhoneVisibilityControl();
})();

(function () {
  function renderWhatsAppFailureDetails() {
    const campaigns = typeof whatsappCampaignState === 'object' ? whatsappCampaignState?.campaigns || [] : [];
    const cards = [...document.querySelectorAll('#wa-campaign-list article')];
    campaigns.forEach((campaign, index) => {
      const errors = campaign.errors || [];
      const card = cards[index];
      if (!card || !errors.length || card.querySelector('.wa-failure-details')) return;
      const details = document.createElement('div');
      details.className = 'wa-failure-details mt-3 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800';
      details.innerHTML = `<b>Meta failure reason:</b> ${errors.map(error => escapeHtml(error.message || 'Unknown error')).join('<br>')}`;
      card.appendChild(details);
    });
  }

  const observer = new MutationObserver(renderWhatsAppFailureDetails);
  observer.observe(document.body, { childList: true, subtree: true });
  setTimeout(renderWhatsAppFailureDetails, 500);
})();
// Homepage seasonal and Oud edits. The picker uses live active products, so
// administrators cannot save a hidden or deleted product into a collection.
let homeCollectionProducts = [];
function mountHomeCollectionsAdmin() {
  const dashboard = document.getElementById('dashboard');
  if (!dashboard || dashboard.classList.contains('hidden') || document.getElementById('home-collections-admin')) return;
  const panel = document.createElement('section');
  panel.id = 'home-collections-admin';
  panel.className = 'card p-6 mt-8';
  panel.innerHTML = `<h2 class="text-xl font-bold">Homepage seasonal edits &amp; OUD Lovers</h2><p class="text-sm text-gray-500 mt-2">Summer appears March–October; winter appears November–February (India time). Select the products shown in the hero collection and OUD Lovers section.</p><div id="home-collections-fields" class="grid md:grid-cols-3 gap-4 mt-5"></div><button type="button" id="save-home-collections" class="mt-5 bg-black text-white px-5 py-2 rounded font-bold">Save homepage selections</button><p id="home-collections-status" class="text-sm mt-2"></p>`;
  dashboard.appendChild(panel);
  document.getElementById('save-home-collections').addEventListener('click', saveHomeCollectionsAdmin);
  loadHomeCollectionsAdmin();
}
async function loadHomeCollectionsAdmin() {
  const status = document.getElementById('home-collections-status');
  try {
    const { ok, body } = await adminFetch('/api/admin/home-collections');
    if (!ok) throw new Error(body.error || 'Could not load selections');
    homeCollectionProducts = body.products || [];
    const fields = document.getElementById('home-collections-fields');
    fields.innerHTML = ['summer','winter','oud'].map(key => `<div class="border rounded p-3"><h3 class="font-bold capitalize">${key === 'oud' ? 'OUD Lovers' : key}</h3><input class="w-full p-2 border rounded text-sm mt-2 mb-2" placeholder="Find a product" oninput="filterHomeCollectionProducts('${key}',this.value)"><div id="home-collection-${key}" class="h-56 overflow-auto border rounded p-2 text-sm space-y-1">${homeCollectionProducts.map(product => `<label class="home-product-option flex gap-2 items-start"><input type="checkbox" value="${escapeHtml(product.id)}" ${body.collections?.[key]?.includes(product.id) ? 'checked' : ''}><span>${escapeHtml(product.name)} <small class="text-gray-500">${escapeHtml(product.category)}</small></span></label>`).join('')}</div></div>`).join('');
    status.textContent = 'Selections loaded.';
  } catch (error) { status.textContent = error.message; status.className = 'text-sm mt-2 text-red-600'; }
}
function filterHomeCollectionProducts(key, query) {
  const needle = String(query || '').toLowerCase();
  document.querySelectorAll(`#home-collection-${key} .home-product-option`).forEach(row => { row.style.display = row.textContent.toLowerCase().includes(needle) ? '' : 'none'; });
}
async function saveHomeCollectionsAdmin() {
  const status = document.getElementById('home-collections-status');
  const collections = Object.fromEntries(['summer','winter','oud'].map(key => [key, [...document.querySelectorAll(`#home-collection-${key} input:checked`)].map(input => input.value)]));
  status.textContent = 'Saving...';
  try {
    const { ok, body } = await adminFetch('/api/admin/home-collections', { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(collections) });
    if (!ok) throw new Error(body.error || 'Could not save selections');
    status.textContent = 'Homepage selections saved.';
    status.className = 'text-sm mt-2 text-green-700';
  } catch (error) { status.textContent = error.message; status.className = 'text-sm mt-2 text-red-600'; }
}
setInterval(mountHomeCollectionsAdmin, 1000);
