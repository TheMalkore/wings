// Friends' order page. Only talks to /api/menu and /api/request on the public app.
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
let M;

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function today(offset = 0) {
  const d = new Date(); d.setDate(d.getDate() + offset);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function niceDay(iso) {
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}
const isOpen = iso => M.open_days.includes((new Date(iso + "T12:00:00").getDay() + 6) % 7);
function openDays() {
  // No same-day orders: start from the server's "earliest" day (tomorrow), not today
  const out = [];
  for (let i = 0; i <= 61 && out.length < 20; i++) {
    const d = today(i);
    if (d >= (M.earliest || today(1)) && isOpen(d)) out.push(d);
  }
  return out;
}
const REHEAT = `<div class="card reheat"><h2>🔥 Reheating tips</h2>
  <p>We recommend not eating them after 3 days.</p>
  <ol>
    <li><b>Best: air fryer.</b> 360°F for 5 minutes, or until the inside hits 165°F. Go to 175°F for crispier wings.</li>
    <li><b>Second best: oven.</b> Preheat to 360°F and warm for 5 minutes.</li>
    <li><b>Third: microwave.</b> 3 minutes for okay wings.</li>
  </ol></div>`;
function dayLabel(iso) { return iso === today() ? "Today" : iso === today(1) ? "Tomorrow" : niceDay(iso); }
const size = n => (M.styles.find(s => s.name === n) || { group_size: 5 }).group_size;

function itemRow(it, i) {
  const step = size(it.style);
  return `<div class="item" data-i="${i}">
    ${i > 0 ? `<button type="button" class="x" data-rm="${i}" title="Remove">✕</button>` : ""}
    <label>Style</label><select class="i-style">${M.styles.map(s => `<option ${s.name === it.style ? "selected" : ""} value="${esc(s.name)}">${esc(s.name)}</option>`).join("")}</select>
    <label>How many <span class="muted">(sets of ${step})</span></label>
    <div class="stepper"><button type="button" class="plain" data-d="-1">−</button>
      <input class="i-qty" type="number" inputmode="numeric" min="${step}" step="${step}" value="${it.quantity}" readonly>
      <button type="button" class="plain" data-d="1">+</button></div>
    <label>Sauce</label><select class="i-sauce"><option value="">Plain / no sauce</option>${M.sauces.map(s => `<option ${s === it.sauce ? "selected" : ""} value="${esc(s)}">${esc(s)}</option>`).join("")}</select>
  </div>`;
}

async function start() {
  M = await fetch("/api/menu").then(r => r.json());
  if (!M.open) {
    app.innerHTML = `<div class="card center"><p><b>Orders are closed right now.</b></p><p class="muted">Check back soon!</p></div>`;
    return;
  }
  const first = { style: M.styles[0].name, quantity: M.styles[0].group_size, sauce: M.sauces[0] || "" };
  app.innerHTML = `
    ${M.note ? `<div class="card">${esc(M.note)}</div>` : ""}
    <form id="f" class="card" autocomplete="on">
      <label>Your name</label><input id="name" maxlength="60" autocomplete="name" required>
      <label>Email <span class="muted">(so I can confirm your order)</span></label>
      <input id="email" type="email" maxlength="120" autocomplete="email" required>
      <label>Phone <span class="muted">(optional)</span></label><input id="phone" type="tel" maxlength="25" autocomplete="tel">
      <div id="items">${itemRow(first, 0)}</div>
      <button type="button" class="ghost wide" id="add">+ Add another style or sauce</button>
      <label>When do you want them?</label>
      <div class="seg" id="quickday">${openDays().slice(0, 3).map(d => `<button type="button" data-d="${d}">${dayLabel(d)}</button>`).join("")}</div>
      <select id="day" required><option value="">Pick a day…</option>${openDays().map(d => `<option value="${d}">${dayLabel(d)}</option>`).join("")}</select>
      <p class="small muted">No same-day orders. Open ${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].filter((_, i) => M.open_days.includes(i)).join(", ")}.</p>
      <label>Anything else? <span class="muted">(optional)</span></label><textarea id="notes" maxlength="300"></textarea>
      ${M.needs_code ? `<label>Code word <span class="muted">(ask me for it)</span></label><input id="code" maxlength="40" autocomplete="off" required>` : ""}
      <div class="hp" aria-hidden="true"><label>Website</label><input id="website" tabindex="-1" autocomplete="off"></div>
      <button class="wide" id="send">Send my order</button>
      <div class="err" id="err"></div>
      <p class="small muted">This is a request. I'll email you to confirm. Pay what you think it's worth.</p>
    </form>
    ${REHEAT}`;

  const itemsEl = $("#items");
  const read = () => [...itemsEl.querySelectorAll(".item")].map(el => ({
    style: $(".i-style", el).value, quantity: Number($(".i-qty", el).value) || 0, sauce: $(".i-sauce", el).value }));
  const redraw = items => (itemsEl.innerHTML = items.map(itemRow).join(""));
  itemsEl.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    const items = read();
    if (b.dataset.rm) { items.splice(Number(b.dataset.rm), 1); return redraw(items); }
    if (b.dataset.d) {
      const inp = $(".i-qty", b.closest(".item")), step = Number(inp.step);
      inp.value = Math.min(100 - (100 % step), Math.max(step, (Number(inp.value) || 0) + step * Number(b.dataset.d)));
    }
  });
  itemsEl.addEventListener("change", e => {
    if (!e.target.classList.contains("i-style")) return;
    const items = read(), i = Number(e.target.closest(".item").dataset.i);
    items[i].quantity = size(items[i].style);
    redraw(items);
  });
  $("#add").onclick = () => {
    const items = read();
    if (items.length >= 6) return;
    const last = items[items.length - 1];
    items.push({ style: last.style, quantity: size(last.style), sauce: last.sauce });
    redraw(items);
  };
  $("#quickday").onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    $("#day").value = b.dataset.d;
    $("#day").onchange();
  };
  $("#day").onchange = () => $("#quickday").querySelectorAll("button").forEach(x => x.classList.toggle("on", x.dataset.d === $("#day").value));
  $("#f").onsubmit = async e => {
    e.preventDefault();
    $("#err").textContent = "";
    const items = read();
    const body = { name: $("#name").value, email: $("#email").value, phone: $("#phone").value, items,
      deliver_by: $("#day").value, notes: $("#notes").value, code: M.needs_code ? $("#code").value : "",
      website: $("#website").value, token: M.token };
    $("#send").disabled = true;
    try {
      const r = await fetch("/api/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { $("#err").textContent = d.error || "Something went wrong. Please try again."; return; }
      const total = items.map(i => `<li>${i.quantity} ${esc(i.style)}${i.sauce ? ", " + esc(i.sauce) : ""}</li>`).join("");
      app.innerHTML = `<div class="card"><h2>Got it, thanks ${esc(body.name)}! 🍗</h2>
        <ul>${total}</ul><p>For ${niceDay(body.deliver_by)}.</p>
        <p class="muted">I'll email <b>${esc(body.email)}</b> to confirm.</p>
        <button class="ghost wide" id="again">Order something else</button></div>${REHEAT}`;
      $("#again").onclick = () => start();
    } catch {
      $("#err").textContent = "Couldn't send. Check your connection and try again.";
    } finally {
      const s = $("#send"); if (s) s.disabled = false;
    }
  };
}
start().catch(() => (app.innerHTML = `<div class="card center muted">Couldn't load. Please refresh.</div>`));
