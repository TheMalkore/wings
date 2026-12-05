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
  if (tab === "money") return moneyPage();
  return ordersPage();
}
window.addEventListener("hashchange", () => { if (!$("#tabs").hidden) route(); });

// ---------- page 1: orders ----------
let ORDERS = [];
async function ordersPage() {
  setTitle("Orders", `<a class="btn" style="background:#fff;color:var(--red);padding:8px 12px" href="#new">+ New</a>`);
  ORDERS = await api("orders?show=" + orderFilter);
  const todo = ORDERS.filter(o => !o.delivered);
  const wingsDue = todo.reduce((n, o) => n + o.items.reduce((m, i) => m + i.quantity, 0), 0);
  app.innerHTML = `
    <div class="seg"><button data-f="open" class="${orderFilter === "open" ? "on" : ""}">To do</button>
      <button data-f="all" class="${orderFilter === "all" ? "on" : ""}">All orders</button></div>
    ${orderFilter === "open" ? `<p class="muted small" style="margin:0 4px 10px">${todo.length} to deliver, ${wingsDue} wings. Orders stay here until delivered and paid.</p>` : ""}
    ${ORDERS.length ? ORDERS.map(orderCard).join("") : `<div class="card center muted">No orders yet. Tap <b>+ New</b> to add one.</div>`}
    <button class="wide" onclick="location.hash='#new'">+ New order</button>`;
  app.querySelectorAll(".seg button").forEach(b => (b.onclick = () => { orderFilter = b.dataset.f; ordersPage(); }));
}
function orderCard(o) {
  const late = !o.delivered && o.deliver_by && o.deliver_by < today();
  const pay = o.paid ? `<span class="badge b-paid">Paid ${money(o.amount_paid)}</span>`
    : `<span class="badge b-unpaid">Not paid${o.suggested_price != null ? " · " + money(o.suggested_price) : ""}</span>`;
  return `<div class="card order">
    <div class="order-top"><b>${esc(o.customer)}</b>
      <span class="small ${late ? "neg" : "muted"}">${o.delivered ? "Delivered" : (late ? "Late: " : "By ") + niceDay(o.deliver_by)}</span></div>
    <ul>${o.items.map(i => `<li>${i.quantity} ${esc(i.style)}${i.sauce ? ", " + esc(i.sauce) : ""}</li>`).join("")}</ul>
    ${o.notes ? `<div class="small muted">${esc(o.notes)}</div>` : ""}
    <div>${pay}${o.delivered ? '<span class="badge b-done">Delivered</span>' : ""}${o.phone ? ` <a class="small" href="tel:${esc(o.phone)}">📞 ${esc(o.phone)}</a>` : ""}</div>
    <div class="actions">
      ${o.paid ? "" : `<button class="ghost" onclick="quickPaid(${o.id})">Got paid</button>`}
      ${o.delivered ? "" : `<button class="ghost" onclick="quickDelivered(${o.id})">Delivered</button>`}
      <button class="plain" onclick="location.hash='#edit/${o.id}'">Edit</button>
    </div></div>`;
}
async function saveOrder(o) {
  await api("orders/" + o.id, "PUT", o);
}
window.quickPaid = async id => {
  const o = ORDERS.find(x => x.id === id);
  const guess = o.suggested_price != null ? o.suggested_price.toFixed(2) : "";
  const amt = prompt(`How much did ${o.customer} pay?`, guess);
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
    <label>How many <span class="muted">(groups of ${step})</span></label>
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
    o = { customer: "", phone: "", items: [{ style: s?.name || "", quantity: s?.group_size || 5, sauce: MENU.sauces[0]?.name || "" }],
      deliver_by: "", paid: false, amount_paid: 0, delivered: false, notes: "" };
  }
  setTitle(id ? "Edit order" : "New order", `<a style="color:#fff" href="#orders">Cancel</a>`);
  app.innerHTML = `<form id="of" class="card" autocomplete="off">
    <label>Who is it for?</label><input id="customer" value="${esc(o.customer)}" placeholder="Customer name" required>
    <label>Phone <span class="muted">(optional)</span></label><input id="phone" type="tel" value="${esc(o.phone)}">
    <div id="items">${o.items.map(itemRow).join("")}</div>
    <button type="button" class="ghost wide" id="add">+ Add another style or sauce</button>
    <label>Deliver by</label>
    <div class="seg" id="quickday"><button type="button" data-o="0">Today</button><button type="button" data-o="1">Tomorrow</button><button type="button" data-o="2">${niceDay(today(2))}</button></div>
    <input id="deliver_by" type="date" value="${esc(o.deliver_by)}">
    <div class="small muted" id="suggest"></div>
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
  const redraw = items => { itemsEl.innerHTML = items.map(itemRow).join(""); suggest(); };
  const suggest = () => {
    let total = 0, ok = true;
    for (const it of readItems()) {
      const s = styleByName(it.style);
      if (!s || s.price_per_group == null) { ok = false; break; }
      total += it.quantity / s.group_size * s.price_per_group;
    }
    $("#suggest").textContent = ok ? "Price from your menu: " + money(total) : "";
    suggest.total = ok ? total : null;
  };
  suggest();
  itemsEl.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    const items = readItems();
    if (b.dataset.rm) { items.splice(Number(b.dataset.rm), 1); return redraw(items); }
    if (b.dataset.d) {
      const el = b.closest(".item"), inp = $(".i-qty", el), step = Number(inp.step) || 5;
      const v = Math.max(0, Math.round(((Number(inp.value) || 0) + step * Number(b.dataset.d)) / step) * step);
      inp.value = v; suggest();
    }
  });
  itemsEl.addEventListener("change", e => {
    if (e.target.classList.contains("i-style")) {
      const items = readItems(), i = Number(e.target.closest(".item").dataset.i), s = styleByName(items[i].style);
      if (s && items[i].quantity % s.group_size !== 0) items[i].quantity = Math.max(s.group_size, Math.round(items[i].quantity / s.group_size) * s.group_size);
      redraw(items);
    } else suggest();
  });
  itemsEl.addEventListener("input", suggest);
  $("#add").onclick = () => {
    const items = readItems(), last = items[items.length - 1] || {};
    const s = styleByName(last.style) || MENU.styles[0];
    items.push({ style: s?.name || "", quantity: s?.group_size || 5, sauce: last.sauce || "" });
    redraw(items);
  };
  $("#quickday").onclick = e => { const b = e.target.closest("button"); if (b) $("#deliver_by").value = today(Number(b.dataset.o)); };
  $("#paid").onchange = () => {
    $("#amtwrap").hidden = !$("#paid").checked;
    if ($("#paid").checked && !$("#amount_paid").value && suggest.total != null) $("#amount_paid").value = suggest.total.toFixed(2);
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
    if (bad && !confirm(`${bad.quantity} ${bad.style} isn't a group of ${styleByName(bad.style).group_size}. Save anyway?`)) return;
    const body = { customer: $("#customer").value, phone: $("#phone").value, items, deliver_by: $("#deliver_by").value,
      paid: $("#paid").checked, amount_paid: $("#paid").checked ? Number($("#amount_paid").value) || 0 : 0,
      delivered: id ? $("#delivered").checked : false, notes: $("#notes").value };
    if (id) await api("orders/" + id, "PUT", body); else await api("orders", "POST", body);
    toast(id ? "Saved" : "Order saved"); location.hash = "#orders";
  };
}

// ---------- page 2: menu (styles and sauces) ----------
async function menuPage() {
  setTitle("Menu");
  MENU = await api("menu");
  const styleRow = s => `<div class="card" data-id="${s.id}" data-kind="styles">
      <label>Style name</label><input class="m-name" value="${esc(s.name)}">
      <div class="row"><div><label>Sold in groups of</label><input class="m-group" type="number" inputmode="numeric" min="1" value="${s.group_size}"></div>
        <div><label>Price per group ($)</label><input class="m-price" type="number" inputmode="decimal" step="0.01" min="0" placeholder="not set" value="${s.price_per_group ?? ""}"></div></div>
      <label class="check"><input class="m-test" type="checkbox" ${s.testing ? "checked" : ""}>Still testing</label>
      <div class="row"><button class="m-save">Save</button><button class="danger m-del">Remove</button></div></div>`;
  const sauceRow = s => `<div class="card menu-row" data-id="${s.id}" data-kind="sauces">
      <input class="m-name" value="${esc(s.name)}">
      <button class="m-save" style="padding:10px 12px">Save</button>
      <label class="check" style="margin:4px 0"><input class="m-test" type="checkbox" ${s.testing ? "checked" : ""}>Still testing</label>
      <button class="danger m-del" style="padding:8px 12px">Remove</button></div>`;
  app.innerHTML = `
    <h2>Wing styles</h2>${MENU.styles.map(styleRow).join("")}
    <div class="card"><b>Add a style</b>
      <label>Name</label><input id="ns-name" placeholder="e.g. Boneless">
      <div class="row"><div><label>Groups of</label><input id="ns-group" type="number" inputmode="numeric" value="10"></div>
      <div><label>Price per group ($)</label><input id="ns-price" type="number" inputmode="decimal" step="0.01" placeholder="not set"></div></div>
      <label class="check"><input id="ns-test" type="checkbox" checked>Still testing</label>
      <button class="wide" id="ns-add">Add style</button></div>
    <h2>Sauces</h2>${MENU.sauces.map(sauceRow).join("")}
    <div class="card"><b>Add a sauce</b><label>Name</label><input id="nz-name" placeholder="e.g. Honey Hot">
      <label class="check"><input id="nz-test" type="checkbox">Still testing</label>
      <button class="wide" id="nz-add">Add sauce</button></div>
    <p class="small muted" style="margin:4px">Removing hides it from new orders. Past orders keep their names.</p>
    <h2>Account</h2>
    <div class="card"><b>Change password</b>
      <label>Current password</label><input id="pw-old" type="password" autocomplete="current-password">
      <label>New password</label><input id="pw-new" type="password" autocomplete="new-password">
      <button class="wide" id="pw-go">Change password</button>
      <button class="plain wide" id="logout">Log out of this phone</button></div>`;

  app.querySelectorAll("[data-id]").forEach(card => {
    const kind = card.dataset.kind, id = card.dataset.id;
    $(".m-save", card).onclick = async () => {
      const body = { name: $(".m-name", card).value, testing: $(".m-test", card).checked };
      if (kind === "styles") { body.group_size = $(".m-group", card).value; body.price_per_group = $(".m-price", card).value; }
      await api(`${kind}/${id}`, "PUT", body); toast("Saved"); menuPage();
    };
    $(".m-del", card).onclick = async () => {
      if (!confirm(`Remove "${$(".m-name", card).value}" from the menu?`)) return;
      await api(`${kind}/${id}`, "DELETE"); toast("Removed"); menuPage();
    };
  });
  $("#ns-add").onclick = async () => {
    await api("styles", "POST", { name: $("#ns-name").value, group_size: $("#ns-group").value, price_per_group: $("#ns-price").value, testing: $("#ns-test").checked });
    toast("Style added"); menuPage();
  };
  $("#nz-add").onclick = async () => {
    await api("sauces", "POST", { name: $("#nz-name").value, testing: $("#nz-test").checked });
    toast("Sauce added"); menuPage();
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
  const [sum, costs] = await Promise.all([api("summary" + q), api("costs")]);
  const shown = costs.filter(c => !s || c.day >= isoOf(s));
  const list = obj => Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="list-row"><span>${esc(k)}</span><b>${v}</b></div>`).join("") || `<div class="muted small">None yet</div>`;
  app.innerHTML = `
    <div class="seg">${[["week", "This week"], ["month", "This month"], ["year", "This year"], ["all", "All time"]].map(([k, t]) => `<button data-p="${k}" class="${moneyPeriod === k ? "on" : ""}">${t}</button>`).join("")}</div>
    <div class="tiles">
      <div class="tile big"><div class="muted small">${sum.profit >= 0 ? "Profit" : "Loss"}</div><div class="v ${sum.profit >= 0 ? "pos" : "neg"}" style="font-size:2rem">${money(sum.profit)}</div>
        <div class="small muted">Payments received minus costs</div></div>
      <div class="tile"><div class="muted small">Received</div><div class="v">${money(sum.received)}</div></div>
      <div class="tile"><div class="muted small">Costs</div><div class="v">${money(sum.costs)}</div></div>
      <div class="tile"><div class="muted small">Wings sold</div><div class="v">${sum.wings}</div><div class="small muted">${sum.orders} orders</div></div>
      <div class="tile"><div class="muted small">Cost per wing</div><div class="v">${sum.cost_per_wing != null ? money(sum.cost_per_wing) : "–"}</div></div>
      <div class="tile big"><div class="muted small">Still owed (unpaid orders)</div><div class="v">${money(sum.owed)}</div>
        ${sum.owed_unpriced ? `<div class="small muted">Plus ${sum.owed_unpriced} unpaid order(s) with no menu price set yet</div>` : ""}</div>
    </div>
    <h2>Add a cost</h2>
    <form class="card" id="cf">
      <div class="row"><div><label>Date</label><input id="c-day" type="date" value="${today()}"></div>
        <div><label>Amount ($)</label><input id="c-amt" type="number" inputmode="decimal" step="0.01" min="0" required></div></div>
      <label>What was it?</label><input id="c-item" list="c-items" placeholder="e.g. Wings 10 lb, Frank's, oil, containers" required>
      <datalist id="c-items">${[...new Set(costs.map(c => c.item))].map(i => `<option value="${esc(i)}">`).join("")}</datalist>
      <label>Notes <span class="muted">(optional)</span></label><input id="c-notes" placeholder="store, size…">
      <button class="wide">Add cost</button></form>
    <h2>Costs ${moneyPeriod === "all" ? "" : "in this period"}</h2>
    <div class="card">${shown.length ? shown.map(c => `<div class="list-row"><span>${esc(c.item)}<br><span class="small muted">${niceDay(c.day)}${c.notes ? " · " + esc(c.notes) : ""}</span></span>
      <span style="text-align:right"><b>${money(c.amount)}</b><br><a href="#" class="small neg" data-del="${c.id}">delete</a></span></div>`).join("") : `<div class="muted small">No costs entered yet.</div>`}</div>
    <h2>Wings by style</h2><div class="card">${list(sum.by_style)}</div>
    <h2>Wings by sauce</h2><div class="card">${list(sum.by_sauce)}</div>
    <p class="small muted" style="margin:4px">Orders count in the period of their deliver-by day (or the day you took them if no day was set).</p>`;
  app.querySelectorAll(".seg button").forEach(b => (b.onclick = () => { moneyPeriod = b.dataset.p; moneyPage(); }));
  app.querySelectorAll("[data-del]").forEach(a => (a.onclick = async e => {
    e.preventDefault(); if (!confirm("Delete this cost?")) return;
    await api("costs/" + a.dataset.del, "DELETE"); moneyPage();
  }));
  $("#cf").onsubmit = async e => {
    e.preventDefault();
    await api("costs", "POST", { day: $("#c-day").value, amount: $("#c-amt").value, item: $("#c-item").value, notes: $("#c-notes").value });
    toast("Cost added"); moneyPage();
  };
}

start().catch(() => {});
