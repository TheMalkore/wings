// Wings Orders front end. Plain JavaScript, no build step.
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
let MENU = { styles: [], sauces: [] };
let orderFilter = "open";
let moneyPeriod = "month";

// ---------- helpers ----------
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const money = n => (n < 0 ? "-$" : "$") + Math.abs(Number(n) || 0).toFixed(2);
function today(offset = 0) {
  const d = new Date(); d.setDate(d.getDate() + offset);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function niceDay(iso) {
  if (!iso) return "No date";
  if (iso === today()) return "Today";
  if (iso === today(1)) return "Tomorrow";
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}
// Days off: weekdays numbered 0 = Monday ... 6 = Sunday
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekdayOf = iso => (new Date(iso + "T12:00:00").getDay() + 6) % 7;
const isOpen = iso => (MENU.schedule?.open_days ?? [0, 1, 2, 3, 4, 5, 6]).includes(weekdayOf(iso));
function nextOpenDays(n) {
  const out = [];
  for (let i = 0; i < 60 && out.length < n; i++) if (isOpen(today(i))) out.push(i);
  return out;
}
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2200);
}
async function api(path, method = "GET", body) {
  const opts = { method, headers: { "X-Wings": "1" } };
  if (body !== undefined) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
  const r = await fetch("/api/" + path, opts);
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "login") { showLogin(); throw new Error("login needed"); }
  if (!r.ok) { toast(data.error || "Something went wrong"); throw new Error(data.error); }
  return data;
}
function setTitle(t, extra = "") { $("#title").textContent = t; $("#hdr-extra").innerHTML = extra; }

// ---------- login ----------
async function start() {
  const st = await fetch("/api/status").then(r => r.json());
  if (st.setup_needed) return showSetup();
  if (!st.logged_in) return showLogin();
  $("#tabs").hidden = false;
  MENU = await api("menu");
  route();
}
function showSetup() {
  $("#tabs").hidden = true; setTitle("Wings: first time setup");
  app.innerHTML = `<div class="login card"><p>Pick a password for the site. You'll type it once on each phone.</p>
    <label>New password (6+ characters)</label><input id="pw" type="password" autocomplete="new-password">
    <label>Type it again</label><input id="pw2" type="password" autocomplete="new-password">
    <button class="wide" id="go">Save password</button><div class="err" id="err"></div></div>`;
  $("#go").onclick = async () => {
    if ($("#pw").value !== $("#pw2").value) return ($("#err").textContent = "Passwords don't match.");
    const r = await fetch("/api/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: $("#pw").value }) });
    const d = await r.json();
    if (!r.ok) return ($("#err").textContent = d.error);
    start();
  };
}
function showLogin() {
  $("#tabs").hidden = true; setTitle("Wings");
  app.innerHTML = `<form class="login card" id="f"><label>Password</label>
    <input id="pw" type="password" autocomplete="current-password" autofocus>
    <button class="wide">Log in</button><div class="err" id="err"></div></form>`;
  $("#f").onsubmit = async e => {
    e.preventDefault();
    const r = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: $("#pw").value }) });
    const d = await r.json();
    if (!r.ok) return ($("#err").textContent = d.error);
    start();
  };
}

// ---------- routing ----------
function route() {
  const [tab, arg] = (location.hash.slice(1) || "orders").split("/");
  document.querySelectorAll("nav a").forEach(a => a.classList.toggle("on", a.dataset.tab === tab));
  window.scrollTo(0, 0);
  if (tab === "new") return orderForm(null);
  if (tab === "edit") return orderForm(Number(arg));
  if (tab === "menu") return menuPage();
  if (tab === "supplies") return suppliesPage();
  if (tab === "settings") return settingsPage();
  if (tab === "money") return moneyPage();
  return ordersPage();
}
window.addEventListener("hashchange", () => { if (!$("#tabs").hidden) route(); });

// ---------- page 1: orders ----------
let ORDERS = [];
async function ordersPage() {
  setTitle("Orders", `<a class="btn" style="background:#fff;color:var(--red);padding:8px 12px" href="#new">+ New</a>`);
  ORDERS = await api("orders?show=" + orderFilter);
  const todo = ORDERS.filter(o => !o.delivered && o.status === "confirmed");
  const pending = ORDERS.filter(o => o.status === "pending").length;
  const wingsDue = todo.reduce((n, o) => n + o.items.reduce((m, i) => m + i.quantity, 0), 0);
  app.innerHTML = `
    <div class="seg"><button data-f="open" class="${orderFilter === "open" ? "on" : ""}">To do</button>
      <button data-f="all" class="${orderFilter === "all" ? "on" : ""}">All orders</button></div>
    ${orderFilter === "open" && pending ? `<p class="small" style="margin:0 4px 6px"><b>${pending} new ${pending === 1 ? "request" : "requests"} from friends.</b> Confirm or decline below.</p>` : ""}
    ${orderFilter === "open" ? `<p class="muted small" style="margin:0 4px 10px">${todo.length} to deliver, ${wingsDue} wings. Orders stay here until delivered and paid.</p>` : ""}
    ${ORDERS.length ? ORDERS.map(orderCard).join("") : `<div class="card center muted">No orders yet. Tap <b>+ New</b> to add one.</div>`}
    <button class="wide" onclick="location.hash='#new'">+ New order</button>`;
  app.querySelectorAll(".seg button").forEach(b => (b.onclick = () => { orderFilter = b.dataset.f; ordersPage(); }));
}
function mailto(o, kind) {
  const lines = o.items.map(i => `${i.quantity} ${i.style}${i.sauce ? ", " + i.sauce : ""}`).join("\n");
  const subj = kind === "yes" ? "Your wing order is confirmed" : kind === "no" ? "About your wing order" : "Your wing order";
  const msg = kind === "yes" ? `Hi ${o.customer},\n\nYour order is confirmed for ${niceDay(o.deliver_by)}:\n${lines}\n\nThanks!`
    : kind === "no" ? `Hi ${o.customer},\n\nSorry, I can't do this order for ${niceDay(o.deliver_by)}:\n${lines}\n\n`
    : `Hi ${o.customer},\n\n`;
  return `mailto:${encodeURIComponent(o.email)}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(msg)}`;
}
function orderCard(o) {
  const late = !o.delivered && o.deliver_by && o.deliver_by < today();
  if (o.status === "pending") return `<div class="card order pending">
    <div class="order-top"><b>${esc(o.customer)}<span class="badge b-pending">New request</span></b>
      <span class="small muted">For ${niceDay(o.deliver_by)}</span></div>
    <ul>${o.items.map(i => `<li>${i.quantity} ${esc(i.style)}${i.sauce ? ", " + esc(i.sauce) : ""}</li>`).join("")}</ul>
    ${o.notes ? `<div class="small muted">${esc(o.notes)}</div>` : ""}
    <div class="small">${o.email ? `<a href="${esc(mailto(o))}">✉️ ${esc(o.email)}</a>` : ""}${o.phone ? ` <a href="tel:${esc(o.phone)}">📞 ${esc(o.phone)}</a>` : ""}</div>
    <div class="actions">
      <button onclick="setStatus(${o.id}, 'confirmed')">Confirm</button>
      <button class="danger" onclick="setStatus(${o.id}, 'declined')">Decline</button>
      <button class="plain" onclick="location.hash='#edit/${o.id}'">Edit</button>
    </div></div>`;
  const pay = o.paid ? `<span class="badge b-paid">Paid ${money(o.amount_paid)}</span>`
    : `<span class="badge b-unpaid">Not paid</span>`;
  return `<div class="card order">
    <div class="order-top"><b>${esc(o.customer)}</b>
      <span class="small ${late ? "neg" : "muted"}">${o.delivered ? "Delivered" : (late ? "Late: " : "By ") + niceDay(o.deliver_by)}</span></div>
    <ul>${o.items.map(i => `<li>${i.quantity} ${esc(i.style)}${i.sauce ? ", " + esc(i.sauce) : ""}</li>`).join("")}</ul>
    ${o.notes ? `<div class="small muted">${esc(o.notes)}</div>` : ""}
    ${o.est_cost ? `<div class="small muted">Supplies ≈ ${money(o.est_cost)}${o.est_missing.length ? " (no cost yet for " + o.est_missing.map(esc).join(", ") + ")" : ""}</div>` : ""}
    <div>${o.status === "declined" ? '<span class="badge b-declined">Declined</span>' : pay}${o.delivered ? '<span class="badge b-done">Delivered</span>' : ""}${o.phone ? ` <a class="small" href="tel:${esc(o.phone)}">📞 ${esc(o.phone)}</a>` : ""}${o.email ? ` <a class="small" href="${esc(mailto(o))}">✉️ Email</a>` : ""}</div>
    ${o.status === "declined" ? `<div class="actions"><button class="ghost" onclick="setStatus(${o.id}, 'pending')">Undo decline</button>
      <button class="plain" onclick="location.hash='#edit/${o.id}'">Edit</button></div>` : `<div class="actions">
      ${o.paid ? "" : `<button class="ghost" onclick="quickPaid(${o.id})">Got paid</button>`}
      ${o.delivered ? "" : `<button class="ghost" onclick="quickDelivered(${o.id})">Delivered</button>`}
      <button class="plain" onclick="location.hash='#edit/${o.id}'">Edit</button>
    </div>`}</div>`;
}
window.setStatus = async (id, status) => {
  const o = ORDERS.find(x => x.id === id);
  if (status === "declined" && !confirm(`Decline ${o.customer}'s request?`)) return;
  await api(`orders/${id}/status`, "POST", { status });
  await ordersPage();
  if (o.email && status !== "pending" && confirm(status === "confirmed" ? `Confirmed. Email ${o.customer} to let them know?` : `Declined. Email ${o.customer} to let them know?`))
    location.href = mailto(o, status === "confirmed" ? "yes" : "no");
  else toast(status === "confirmed" ? "Confirmed" : status === "declined" ? "Declined" : "Back to new requests");
};
async function saveOrder(o) {
  await api("orders/" + o.id, "PUT", o);
}
window.quickPaid = async id => {
  const o = ORDERS.find(x => x.id === id);
  const amt = prompt(`How much did ${o.customer} pay?`, "");
  if (amt === null || amt.trim() === "") return;
  await saveOrder({ ...o, paid: true, amount_paid: Number(amt) });
  toast("Marked paid"); ordersPage();
};
window.quickDelivered = async id => {
  const o = ORDERS.find(x => x.id === id);
  await saveOrder({ ...o, delivered: true });
  toast("Marked delivered"); ordersPage();
};

function styleByName(n) { return MENU.styles.find(s => s.name === n); }
function optionList(list, current) {
  let names = list.map(x => x.name);
  let html = list.map(x => `<option ${x.name === current ? "selected" : ""} value="${esc(x.name)}">${esc(x.name)}${x.testing ? " (testing)" : ""}</option>`).join("");
  if (current && !names.includes(current)) html += `<option selected value="${esc(current)}">${esc(current)} (removed)</option>`;
  return html;
}
function itemRow(it, idx) {
  const st = styleByName(it.style);
  const step = st ? st.group_size : 5;
  return `<div class="item" data-i="${idx}">
    ${idx > 0 ? `<button type="button" class="x" data-rm="${idx}" title="Remove">✕</button>` : ""}
    <label>Style</label><select class="i-style">${optionList(MENU.styles, it.style)}</select>
    <label>How many <span class="muted">(sets of ${step})</span></label>
    <div class="stepper"><button type="button" class="plain" data-d="-1">−</button>
      <input class="i-qty" type="number" inputmode="numeric" min="0" step="${step}" value="${it.quantity}">
      <button type="button" class="plain" data-d="1">+</button></div>
    <label>Sauce</label><select class="i-sauce"><option value="">No sauce / plain</option>${optionList(MENU.sauces, it.sauce)}</select>
  </div>`;
}
async function orderForm(id) {
  let o;
  if (id) {
    const all = await api("orders?show=all");
    o = all.find(x => x.id === id);
    if (!o) { toast("Order not found"); return (location.hash = "#orders"); }
  } else {
    const s = MENU.styles[0];
    o = { customer: "", phone: "", email: "", items: [{ style: s?.name || "", quantity: s?.group_size || 5, sauce: MENU.sauces[0]?.name || "" }],
      deliver_by: "", paid: false, amount_paid: 0, delivered: false, notes: "" };
  }
  setTitle(id ? "Edit order" : "New order", `<a style="color:#fff" href="#orders">Cancel</a>`);
  app.innerHTML = `<form id="of" class="card" autocomplete="off">
    <label>Who is it for?</label><input id="customer" value="${esc(o.customer)}" placeholder="Customer name" required>
    <label>Phone <span class="muted">(optional)</span></label><input id="phone" type="tel" value="${esc(o.phone)}">
    <label>Email <span class="muted">(optional)</span></label><input id="email" type="email" value="${esc(o.email)}">
    <div id="items">${o.items.map(itemRow).join("")}</div>
    <button type="button" class="ghost wide" id="add">+ Add another style or sauce</button>
    <label>Deliver by</label>
    <div class="seg" id="quickday">${nextOpenDays(3).map(i => `<button type="button" data-o="${i}">${niceDay(today(i))}</button>`).join("")}</div>
    <input id="deliver_by" type="date" value="${esc(o.deliver_by)}">
    <div class="small neg" id="dayoff" hidden>That's one of your days off.</div>
    <label class="check"><input id="paid" type="checkbox" ${o.paid ? "checked" : ""}>Payment received</label>
    <div id="amtwrap" ${o.paid ? "" : "hidden"}><label>Amount received</label><input id="amount_paid" type="number" inputmode="decimal" step="0.01" min="0" value="${o.paid ? o.amount_paid : ""}"></div>
    ${id ? `<label class="check"><input id="delivered" type="checkbox" ${o.delivered ? "checked" : ""}>Delivered</label>` : ""}
    <label>Notes <span class="muted">(optional)</span></label><textarea id="notes">${esc(o.notes)}</textarea>
    <button class="wide">${id ? "Save changes" : "Save order"}</button>
    ${id ? `<button type="button" class="danger wide" id="del">Delete order</button>` : ""}
  </form>`;

  const itemsEl = $("#items");
  const readItems = () => [...itemsEl.querySelectorAll(".item")].map(el => ({
    style: $(".i-style", el).value, quantity: Number($(".i-qty", el).value) || 0, sauce: $(".i-sauce", el).value }));
  const redraw = items => { itemsEl.innerHTML = items.map(itemRow).join(""); };
  itemsEl.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    const items = readItems();
    if (b.dataset.rm) { items.splice(Number(b.dataset.rm), 1); return redraw(items); }
    if (b.dataset.d) {
      const el = b.closest(".item"), inp = $(".i-qty", el), step = Number(inp.step) || 5;
      const v = Math.max(0, Math.round(((Number(inp.value) || 0) + step * Number(b.dataset.d)) / step) * step);
      inp.value = v;
    }
  });
  itemsEl.addEventListener("change", e => {
    if (e.target.classList.contains("i-style")) {
      const items = readItems(), i = Number(e.target.closest(".item").dataset.i), s = styleByName(items[i].style);
      if (s && items[i].quantity % s.group_size !== 0) items[i].quantity = Math.max(s.group_size, Math.round(items[i].quantity / s.group_size) * s.group_size);
      redraw(items);
    }
  });
  $("#add").onclick = () => {
    const items = readItems(), last = items[items.length - 1] || {};
    const s = styleByName(last.style) || MENU.styles[0];
    items.push({ style: s?.name || "", quantity: s?.group_size || 5, sauce: last.sauce || "" });
    redraw(items);
  };
  const checkDay = () => { const v = $("#deliver_by").value; $("#dayoff").hidden = !v || isOpen(v); };
  $("#quickday").onclick = e => { const b = e.target.closest("button"); if (b) { $("#deliver_by").value = today(Number(b.dataset.o)); checkDay(); } };
  $("#deliver_by").onchange = checkDay; checkDay();
  $("#paid").onchange = () => {
    $("#amtwrap").hidden = !$("#paid").checked;
    if ($("#paid").checked) $("#amount_paid").focus();
  };
  if (id) $("#del").onclick = async () => {
    if (!confirm("Delete this order for good?")) return;
    await api("orders/" + id, "DELETE"); toast("Order deleted"); location.hash = "#orders";
  };
  $("#of").onsubmit = async e => {
    e.preventDefault();
    const items = readItems().filter(i => i.quantity > 0);
    if (!items.length) return toast("Add at least one item with a quantity.");
    const bad = items.find(i => { const s = styleByName(i.style); return s && i.quantity % s.group_size !== 0; });
    if (bad && !confirm(`${bad.quantity} ${bad.style} isn't a full set of ${styleByName(bad.style).group_size}. Save anyway?`)) return;
    const body = { customer: $("#customer").value, phone: $("#phone").value, email: $("#email").value, items, deliver_by: $("#deliver_by").value,
      paid: $("#paid").checked, amount_paid: $("#paid").checked ? Number($("#amount_paid").value) || 0 : 0,
      delivered: id ? $("#delivered").checked : false, notes: $("#notes").value };
    if (id) await api("orders/" + id, "PUT", body); else await api("orders", "POST", body);
    toast(id ? "Saved" : "Order saved"); location.hash = "#orders";
  };
}

// ---------- page 2: menu (styles and sauces), supplies, settings ----------
const usesBox = s => `<label>Uses these supplies</label><div class="chips">${MENU.supplies.map(x =>
    `<label class="chip"><input type="checkbox" class="m-sup" value="${x.id}" ${s.supply_ids.includes(x.id) ? "checked" : ""}>${esc(x.name)}</label>`).join("")}</div>`;
const simpleRow = (kind, testLabel) => s => `<div class="card menu-row" data-id="${s.id}" data-kind="${kind}">
    <input class="m-name" value="${esc(s.name)}">
    <button class="m-save" style="padding:10px 12px">Save</button>
    <label class="check" style="margin:4px 0"><input class="m-test" type="checkbox" ${s.testing ? "checked" : ""}>${testLabel}</label>
    <button class="danger m-del" style="padding:8px 12px">Remove</button>
    ${s.supply_ids ? `<div style="grid-column:span 2">${usesBox(s)}</div>` : ""}</div>`;
// Save / Remove buttons on style, sauce and supply cards; reload redraws the page
function bindRows(reload) {
  app.querySelectorAll("[data-id]").forEach(card => {
    const kind = card.dataset.kind, id = card.dataset.id;
    $(".m-save", card).onclick = async () => {
      const body = { name: $(".m-name", card).value, testing: $(".m-test", card).checked };
      if (kind !== "supplies") body.supply_ids = [...card.querySelectorAll(".m-sup:checked")].map(x => Number(x.value));
      if (kind === "styles") { body.group_size = $(".m-group", card).value; }
      await api(`${kind}/${id}`, "PUT", body); toast("Saved"); reload();
    };
    $(".m-del", card).onclick = async () => {
      if (!confirm(`Remove "${$(".m-name", card).value}"?`)) return;
      await api(`${kind}/${id}`, "DELETE"); toast("Removed"); reload();
    };
  });
}

async function menuPage() {
  setTitle("Menu");
  MENU = await api("menu");
  const styleRow = s => `<div class="card" data-id="${s.id}" data-kind="styles">
      <label>Style name</label><input class="m-name" value="${esc(s.name)}">
      <label>Sold in sets of</label><input class="m-group" type="number" inputmode="numeric" min="1" value="${s.group_size}">
      <label class="check"><input class="m-test" type="checkbox" ${s.testing ? "checked" : ""}>Still testing</label>
      ${usesBox(s)}
      <div class="row" style="margin-top:10px"><button class="m-save">Save</button><button class="danger m-del">Remove</button></div></div>`;
  app.innerHTML = `
    <h2>Wing styles</h2>${MENU.styles.map(styleRow).join("")}
    <div class="card"><b>Add a style</b>
      <label>Name</label><input id="ns-name" placeholder="e.g. Boneless">
      <label>Sold in sets of</label><input id="ns-group" type="number" inputmode="numeric" value="10">
      <label class="check"><input id="ns-test" type="checkbox" checked>Still testing</label>
      <button class="wide" id="ns-add">Add style</button></div>
    <h2>Sauces</h2>${MENU.sauces.map(simpleRow("sauces", "Still testing")).join("")}
    <div class="card"><b>Add a sauce</b><label>Name</label><input id="nz-name" placeholder="e.g. Honey Hot">
      <label class="check"><input id="nz-test" type="checkbox">Still testing</label>
      <button class="wide" id="nz-add">Add sauce</button></div>
    <p class="small muted" style="margin:4px">Removing hides it from new orders. Past orders keep their names. Add supplies on the Supplies page.</p>`;
  bindRows(menuPage);
  $("#ns-add").onclick = async () => {
    await api("styles", "POST", { name: $("#ns-name").value, group_size: $("#ns-group").value, testing: $("#ns-test").checked });
    toast("Style added"); menuPage();
  };
  $("#nz-add").onclick = async () => {
    await api("sauces", "POST", { name: $("#nz-name").value, testing: $("#nz-test").checked });
    toast("Sauce added"); menuPage();
  };
}

async function suppliesPage() {
  setTitle("Supplies");
  MENU = await api("menu");
  app.innerHTML = `
    <p class="small muted" style="margin:4px 4px 10px">What you buy to make wings. Pick these when you add a cost on the Money page,
      and tick which ones each style and sauce uses on the Menu page.</p>
    ${MENU.supplies.map(simpleRow("supplies", "Only for testing styles")).join("")}
    <div class="card"><b>Add a supply</b><label>Name</label><input id="nu-name" placeholder="e.g. Oil, Containers, Hot honey">
      <label class="check"><input id="nu-test" type="checkbox">Only for testing styles</label>
      <button class="wide" id="nu-add">Add supply</button></div>
    <p class="small muted" style="margin:4px">Removing a supply hides it. Past costs keep their names.</p>`;
  bindRows(suppliesPage);
  $("#nu-add").onclick = async () => {
    await api("supplies", "POST", { name: $("#nu-name").value, testing: $("#nu-test").checked });
    toast("Supply added"); suppliesPage();
  };
}

async function settingsPage() {
  setTitle("Settings");
  const [menu, fr] = await Promise.all([api("menu"), api("friends")]);
  MENU = menu;
  app.innerHTML = `
    <h2>Days you're open</h2>
    <div class="card">
      <div class="chips" id="days">${DAY_NAMES.map((n, i) => `<label class="chip"><input type="checkbox" value="${i}" ${MENU.schedule.open_days.includes(i) ? "checked" : ""}>${n}</label>`).join("")}</div>
      <button class="wide" id="days-save">Save days</button>
      <p class="small muted">Friends can only pick these days. Your own order form warns you if you pick a day off.</p></div>
    <h2>Friends' order page</h2>
    <div class="card">
      <label class="check"><input id="fr-open" type="checkbox" ${fr.open ? "checked" : ""}>Taking orders from friends</label>
      <label class="check"><input id="fr-test" type="checkbox" ${fr.testing ? "checked" : ""}>Show styles and sauces still testing</label>
      <label>Code word <span class="muted">(optional; friends must type it to order)</span></label>
      <input id="fr-code" value="${esc(fr.code)}" placeholder="e.g. hotwings" autocomplete="off">
      <label>Note at the top of their page <span class="muted">(optional)</span></label>
      <textarea id="fr-note" placeholder="e.g. Orders by Thursday for Friday drop-off">${esc(fr.note)}</textarea>
      <button class="wide" id="fr-save">Save</button>
      <p class="small muted">Their requests show up on Orders as "New request" for you to confirm or decline. They never see your orders or money.</p></div>
    <h2>Account</h2>
    <div class="card"><b>Change password</b>
      <label>Current password</label><input id="pw-old" type="password" autocomplete="current-password">
      <label>New password</label><input id="pw-new" type="password" autocomplete="new-password">
      <button class="wide" id="pw-go">Change password</button>
      <button class="plain wide" id="logout">Log out of this phone</button></div>`;
  $("#days-save").onclick = async () => {
    const open_days = [...app.querySelectorAll("#days input:checked")].map(x => Number(x.value));
    if (!open_days.length && !confirm("No days checked means friends can't order at all. Save anyway?")) return;
    MENU.schedule = await api("schedule", "PUT", { open_days });
    toast("Days saved");
  };
  $("#fr-save").onclick = async () => {
    await api("friends", "PUT", { open: $("#fr-open").checked, testing: $("#fr-test").checked, code: $("#fr-code").value, note: $("#fr-note").value });
    toast("Saved");
  };
  $("#pw-go").onclick = async () => {
    await api("password", "POST", { old: $("#pw-old").value, new: $("#pw-new").value });
    toast("Password changed. Other phones are logged out."); $("#pw-old").value = $("#pw-new").value = "";
  };
  $("#logout").onclick = async () => { await api("logout", "POST"); showLogin(); };
}

// ---------- page 3: money (costs and profit) ----------
function periodRange(p) {
  const d = new Date();
  if (p === "week") { const s = new Date(d); s.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [s, null]; }
  if (p === "month") return [new Date(d.getFullYear(), d.getMonth(), 1), null];
  if (p === "year") return [new Date(d.getFullYear(), 0, 1), null];
  return [null, null];
}
const isoOf = d => d ? d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") : "";
async function moneyPage() {
  setTitle("Money");
  const [s] = periodRange(moneyPeriod);
  const q = s ? "?from=" + isoOf(s) : "";
  const [sum, costs, est, menu] = await Promise.all([api("summary" + q), api("costs"), api("estimate"), api("menu")]);
  MENU = menu;
  const estProfit = sum.est_profit_per_order;
  const shown = costs.filter(c => !s || c.day >= isoOf(s));
  const list = obj => Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="list-row"><span>${esc(k)}</span><b>${v}</b></div>`).join("") || `<div class="muted small">None yet</div>`;
  app.innerHTML = `
    <div class="seg">${[["week", "This week"], ["month", "This month"], ["year", "This year"], ["all", "All time"]].map(([k, t]) => `<button data-p="${k}" class="${moneyPeriod === k ? "on" : ""}">${t}</button>`).join("")}</div>
    <div class="tiles">
      <div class="tile big"><div class="muted small">${sum.profit >= 0 ? "Profit" : "Loss"}</div><div class="v ${sum.profit >= 0 ? "pos" : "neg"}" style="font-size:2rem">${money(sum.profit)}</div>
        <div class="small muted">Payments received minus costs</div></div>
      <div class="tile"><div class="muted small">Received</div><div class="v">${money(sum.received)}</div></div>
      <div class="tile"><div class="muted small">Costs</div><div class="v">${money(sum.costs)}</div></div>
      <div class="tile big"><div class="muted small">Avg paid per set</div><div class="v">${sum.avg_per_set != null ? money(sum.avg_per_set) : "–"}</div>
        <div class="small muted">Set = 5 bone in or 10 boneless</div></div>
      <div class="tile"><div class="muted small">Avg paid per wing</div><div class="v">${sum.avg_per_wing != null ? money(sum.avg_per_wing) : "–"}</div>
        <div class="small muted">Cost per wing ${sum.cost_per_wing != null ? money(sum.cost_per_wing) : "–"}</div></div>
      <div class="tile"><div class="muted small">Avg paid per order</div><div class="v">${sum.avg_per_order != null ? money(sum.avg_per_order) : "–"}</div></div>
      <div class="tile"><div class="muted small">Wings sold</div><div class="v">${sum.wings}</div><div class="small muted">${sum.orders} orders</div></div>
      <div class="tile"><div class="muted small">Not paid yet</div><div class="v">${sum.unpaid}</div><div class="small muted">orders</div></div>
    </div>
    <h2>Cost per order estimate</h2>
    <div class="card">
      <div class="tiles" style="margin-bottom:8px">
        <div class="tile"><div class="muted small">Supplies per paid order</div><div class="v">${sum.est_cost_per_order != null ? money(sum.est_cost_per_order) : "–"}</div>
          <div class="small muted">From each order's style and sauce</div></div>
        <div class="tile"><div class="muted small">Est. profit per order</div><div class="v ${estProfit == null ? "" : estProfit >= 0 ? "pos" : "neg"}">${estProfit != null ? money(estProfit) : "–"}</div>
          <div class="small muted">Paid minus supplies</div></div>
      </div>
      <b class="small">Cost by style and sauce</b>
      ${est.combos.map(c => `<details style="margin:6px 0"><summary><b>${esc(c.style)}</b>${c.testing ? '<span class="badge b-test">testing</span>' : ""}</summary>
        ${c.sauces.map(r => `<div class="list-row"><span>${esc(r.sauce)}${r.missing.length ? `<br><span class="small muted">no cost yet: ${r.missing.map(esc).join(", ")}</span>` : ""}</span><b>${money(r.cost)}</b></div>`).join("")}
      </details>`).join("")}
      <b class="small" style="display:block;margin-top:10px">Each supply, per order</b>
      ${est.supplies.map(x => `<div class="list-row"><span>${esc(x.name)}${x.testing ? '<span class="badge b-test">testing</span>' : ""}
          ${x.per_order != null ? `<br><span class="small muted">${money(x.amount)} covers ~${x.covers} orders</span>` : ""}</span>
        <b>${x.per_order != null ? money(x.per_order) : '<span class="small muted">no estimate yet</span>'}</b></div>`).join("")}
      <div class="small muted" style="margin-top:8px">Uses the newest purchase of each supply that has an "orders it covers" number. Pick which supplies each style and sauce uses on the Menu page.</div>
    </div>
    <h2>Add a cost</h2>
    <form class="card" id="cf">
      <div class="row"><div><label>Date</label><input id="c-day" type="date" value="${today()}"></div>
        <div><label>Amount ($)</label><input id="c-amt" type="number" inputmode="decimal" step="0.01" min="0" required></div></div>
      <label>What was it?</label>
      <select id="c-sel">${MENU.supplies.map(x => `<option value="${esc(x.name)}">${esc(x.name)}${x.testing ? " (testing)" : ""}</option>`).join("")}<option value="">Other…</option></select>
      <input id="c-item" placeholder="What was it?" hidden style="margin-top:8px">
      <label>About how many orders will this cover? <span class="muted">(optional)</span></label>
      <input id="c-cov" type="number" inputmode="decimal" min="0" step="any" placeholder="e.g. 6">
      <label>Notes <span class="muted">(optional)</span></label><input id="c-notes" placeholder="store, size…">
      <button class="wide">Add cost</button></form>
    <h2>Costs ${moneyPeriod === "all" ? "" : "in this period"}</h2>
    <div class="card">${shown.length ? shown.map(c => `<div class="list-row"><span>${esc(c.item)}<br><span class="small muted">${niceDay(c.day)}${c.notes ? " · " + esc(c.notes) : ""}</span>
      <br><a href="#" class="small" data-cov="${c.id}" data-cur="${c.covers ?? ""}">${c.covers ? `covers ~${c.covers} orders · ${money(c.amount / c.covers)} each` : "set orders it covers"}</a></span>
      <span style="text-align:right"><b>${money(c.amount)}</b><br><a href="#" class="small neg" data-del="${c.id}">delete</a></span></div>`).join("") : `<div class="muted small">No costs entered yet.</div>`}</div>
    <h2>Wings by style</h2><div class="card">${list(sum.by_style)}</div>
    <h2>Wings by sauce</h2><div class="card">${list(sum.by_sauce)}</div>
    <p class="small muted" style="margin:4px">Orders count in the period of their deliver-by day (or the day you took them if no day was set).</p>`;
  app.querySelectorAll(".seg button").forEach(b => (b.onclick = () => { moneyPeriod = b.dataset.p; moneyPage(); }));
  app.querySelectorAll("[data-del]").forEach(a => (a.onclick = async e => {
    e.preventDefault(); if (!confirm("Delete this cost?")) return;
    await api("costs/" + a.dataset.del, "DELETE"); moneyPage();
  }));
  app.querySelectorAll("[data-cov]").forEach(a => (a.onclick = async e => {
    e.preventDefault();
    const v = prompt("About how many orders will this purchase cover?", a.dataset.cur);
    if (v === null) return;
    await api("costs/" + a.dataset.cov, "PUT", { covers: v }); moneyPage();
  }));
  $("#c-sel").onchange = () => { $("#c-item").hidden = $("#c-sel").value !== ""; if (!$("#c-item").hidden && document.activeElement === $("#c-sel")) $("#c-item").focus(); };
  $("#c-sel").onchange();
  $("#cf").onsubmit = async e => {
    e.preventDefault();
    const item = $("#c-sel").value || $("#c-item").value;
    if (!item.trim()) return toast("What did you buy?");
    await api("costs", "POST", { day: $("#c-day").value, amount: $("#c-amt").value, item, covers: $("#c-cov").value, notes: $("#c-notes").value });
    toast("Cost added"); moneyPage();
  };
}

start().catch(() => {});
