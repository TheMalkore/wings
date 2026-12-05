"""Wings order site (Flask + SQLite).

Everything lives in this one folder. Data is kept in wings.db next to this file.

Run for testing:   python3 app.py              (port 8080)
Run for real:      gunicorn -w 2 -b 127.0.0.1:8080 app:app   (or any WSGI server)

Settings (environment variables, all optional):
  WINGS_DB        path to the SQLite file (default: wings.db in this folder)
  PORT, HOST      for `python3 app.py` only (default 8080, 127.0.0.1)
  COOKIE_SECURE=1 when the site is served over HTTPS (Tailscale Serve does this)
"""
import json
import os
import secrets
import sqlite3
import time
from datetime import date, datetime, timedelta

from flask import Flask, g, jsonify, request, send_from_directory, session
from werkzeug.security import check_password_hash, generate_password_hash

HERE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("WINGS_DB", os.path.join(HERE, "wings.db"))
STATIC = os.path.join(HERE, "static")

app = Flask(__name__, static_folder=None)

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS styles (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, group_size INTEGER NOT NULL DEFAULT 5,
  price_per_group REAL, testing INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sauces (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, testing INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, customer TEXT NOT NULL, phone TEXT DEFAULT '',
  items TEXT NOT NULL,              -- JSON list of {style, quantity, sauce}
  deliver_by TEXT, paid INTEGER NOT NULL DEFAULT 0, amount_paid REAL NOT NULL DEFAULT 0,
  delivered INTEGER NOT NULL DEFAULT 0, notes TEXT DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS costs (
  id INTEGER PRIMARY KEY, day TEXT NOT NULL, item TEXT NOT NULL,
  amount REAL NOT NULL, notes TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS supplies (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, testing INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0);
"""

DEFAULT_STYLES = [("Bone in", 5, 0), ("Breaded", 10, 1), ("Unbreaded", 10, 1), ("50/50", 10, 1)]
DEFAULT_SAUCES = ["Buffalo Mild", "Buffalo Med", "Buffalo OUCH!", "BBQ", "Garlic Parm"]
# (name, only needed for testing styles)
DEFAULT_SUPPLIES = [("Wings", 0), ("Frank's Red Hot", 0), ("Mama's Ghost Pepper Sauce", 0),
                    ("BBQ sauce", 0), ("Butter (stick)", 0),
                    ("Garlic clove", 0), ("Parm", 0), ("Breading", 1), ("Eggs", 1), ("Chicken breast", 1)]
# Starting guesses for which supplies each style and sauce uses (editable on the Menu page)
DEFAULT_STYLE_LINKS = {"Bone in": ["Wings"], "Breaded": ["Chicken breast", "Breading", "Eggs"],
                       "Unbreaded": ["Chicken breast"], "50/50": ["Chicken breast", "Breading", "Eggs"]}
DEFAULT_SAUCE_LINKS = {"Buffalo Mild": ["Frank's Red Hot", "Butter (stick)"],
                       "Buffalo Med": ["Frank's Red Hot", "Butter (stick)"],
                       "Buffalo OUCH!": ["Frank's Red Hot", "Mama's Ghost Pepper Sauce", "Butter (stick)"],
                       "BBQ": ["BBQ sauce"], "Garlic Parm": ["Butter (stick)", "Garlic clove", "Parm"]}


# ---------- database ----------

def db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH, timeout=10)
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    conn = g.pop("db", None)
    if conn is not None:
        conn.close()


def get_setting(key):
    r = db().execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return r[0] if r else None


def init_db():
    conn = sqlite3.connect(DB_PATH)
    conn.executescript(SCHEMA)
    conn.execute("PRAGMA journal_mode=WAL")
    if conn.execute("SELECT COUNT(*) FROM styles").fetchone()[0] == 0:
        for i, (n, gs, t) in enumerate(DEFAULT_STYLES):
            conn.execute("INSERT INTO styles(name, group_size, testing, sort) VALUES(?,?,?,?)", (n, gs, t, i))
    if conn.execute("SELECT COUNT(*) FROM sauces").fetchone()[0] == 0:
        for i, n in enumerate(DEFAULT_SAUCES):
            conn.execute("INSERT INTO sauces(name, sort) VALUES(?,?)", (n, i))
    if conn.execute("SELECT COUNT(*) FROM supplies").fetchone()[0] == 0:
        for i, (n, t) in enumerate(DEFAULT_SUPPLIES):
            conn.execute("INSERT INTO supplies(name, testing, sort) VALUES(?,?,?)", (n, t, i))
    # Older databases: add "how many orders this purchase covers" to costs
    if "covers" not in [r[1] for r in conn.execute("PRAGMA table_info(costs)")]:
        conn.execute("ALTER TABLE costs ADD COLUMN covers REAL")
    # Link each style and sauce to the supplies it uses (a JSON list of supply ids)
    for table, links in (("styles", DEFAULT_STYLE_LINKS), ("sauces", DEFAULT_SAUCE_LINKS)):
        if "supply_ids" not in [r[1] for r in conn.execute(f"PRAGMA table_info({table})")]:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN supply_ids TEXT NOT NULL DEFAULT '[]'")
            ids = {r[1]: r[0] for r in conn.execute("SELECT id, name FROM supplies WHERE active=1")}
            for name, wanted in links.items():
                conn.execute(f"UPDATE {table} SET supply_ids=? WHERE name=?",
                             (json.dumps([ids[w] for w in wanted if w in ids]), name))
    # Friends' order requests: a status (pending / confirmed / declined) and an email to reply to
    cols = [r[1] for r in conn.execute("PRAGMA table_info(orders)")]
    if "status" not in cols:
        conn.execute("ALTER TABLE orders ADD COLUMN status TEXT NOT NULL DEFAULT 'confirmed'")
    if "email" not in cols:
        conn.execute("ALTER TABLE orders ADD COLUMN email TEXT DEFAULT ''")
    # The cookie signing key is made once and kept in the database, so logins survive restarts.
    if not conn.execute("SELECT 1 FROM settings WHERE key='secret_key'").fetchone():
        conn.execute("INSERT INTO settings VALUES('secret_key', ?)", (secrets.token_hex(32),))
    key = conn.execute("SELECT value FROM settings WHERE key='secret_key'").fetchone()[0]
    conn.commit()
    conn.close()
    return key


app.secret_key = init_db()
app.config.update(
    SESSION_COOKIE_NAME="wings_session",
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Strict",
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE", "0") == "1",
    PERMANENT_SESSION_LIFETIME=timedelta(days=30),
)


# ---------- helpers ----------

def num(v, default=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def body():
    return request.get_json(silent=True) or {}


def err(msg, status=400):
    return jsonify({"error": msg}), status


def order_out(r):
    d = dict(r)
    d["items"] = json.loads(d["items"] or "[]")
    d["paid"] = bool(d["paid"])
    d["delivered"] = bool(d["delivered"])
    return d


def clean_items(items):
    out = []
    for it in items or []:
        if not isinstance(it, dict):
            continue
        style = str(it.get("style", "")).strip()
        sauce = str(it.get("sauce", "")).strip()
        qty = int(num(it.get("quantity"), 0))
        if style and qty > 0:
            out.append({"style": style, "quantity": qty, "sauce": sauce})
    return out


def group_sizes():
    return {r["name"]: r["group_size"] for r in db().execute("SELECT name, group_size FROM styles")}


def login_session():
    session.clear()
    session.permanent = True
    session["ok"] = True
    session["pw_ver"] = get_setting("pw_ver") or "1"


# ---------- login guard ----------

OPEN_PATHS = {"/", "/app.js", "/style.css", "/manifest.json", "/icon.svg",
              "/api/status", "/api/setup", "/api/login", "/api/logout"}


@app.before_request
def guard():
    if request.path in OPEN_PATHS:
        return None
    if not session.get("ok") or session.get("pw_ver") != (get_setting("pw_ver") or "1"):
        return err("login needed", 401)
    # Extra same-site check on changes (on top of the SameSite cookie)
    if request.method != "GET" and request.headers.get("X-Wings") != "1":
        return err("bad request", 400)
    return None


@app.after_request
def no_cache(resp):
    if request.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-store"
    return resp


# ---------- pages ----------

@app.get("/")
def index():
    return send_from_directory(STATIC, "index.html")


@app.get("/<any('app.js','style.css','manifest.json','icon.svg'):name>")
def static_file(name):
    return send_from_directory(STATIC, name, max_age=0)


# ---------- auth ----------

failed = {}  # ip -> (count, first_fail_time)


@app.get("/api/status")
def status():
    return jsonify({"setup_needed": get_setting("password") is None,
                    "logged_in": bool(session.get("ok")) and session.get("pw_ver") == (get_setting("pw_ver") or "1")})


@app.post("/api/setup")
def first_setup():
    if get_setting("password") is not None:
        return err("Already set up.")
    pw = str(body().get("password", ""))
    if len(pw) < 6:
        return err("Password must be at least 6 characters.")
    db().execute("INSERT INTO settings VALUES('password', ?)", (generate_password_hash(pw),))
    db().commit()
    login_session()
    return jsonify({"ok": True})


@app.post("/api/login")
def login():
    ip = request.headers.get("X-Forwarded-For", request.remote_addr or "").split(",")[0].strip()
    count, first = failed.get(ip, (0, time.time()))
    if time.time() - first > 300:
        count, first = 0, time.time()
    if count >= 5:
        return err("Too many tries. Wait 5 minutes.", 429)
    stored = get_setting("password")
    if stored and check_password_hash(stored, str(body().get("password", ""))):
        failed.pop(ip, None)
        login_session()
        return jsonify({"ok": True})
    failed[ip] = (count + 1, first)
    return err("Wrong password.", 401)


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify({"ok": True})


@app.post("/api/password")
def change_password():
    b = body()
    if not check_password_hash(get_setting("password"), str(b.get("old", ""))):
        return err("Current password is wrong.")
    new = str(b.get("new", ""))
    if len(new) < 6:
        return err("Password must be at least 6 characters.")
    ver = str(int(get_setting("pw_ver") or "1") + 1)  # logs out every other phone
    c = db()
    c.execute("UPDATE settings SET value=? WHERE key='password'", (generate_password_hash(new),))
    c.execute("INSERT OR REPLACE INTO settings VALUES('pw_ver', ?)", (ver,))
    c.commit()
    session["pw_ver"] = ver
    return jsonify({"ok": True})


# ---------- page 2: menu ----------

def linked(r):
    d = dict(r)
    d["supply_ids"] = json.loads(d.get("supply_ids") or "[]")
    return d


def save_links(c, kind, item_id, b):
    if kind in ("styles", "sauces") and isinstance(b.get("supply_ids"), list):
        ids = [int(x) for x in b["supply_ids"] if str(x).isdigit()]
        c.execute(f"UPDATE {kind} SET supply_ids=? WHERE id=?", (json.dumps(ids), item_id))


@app.get("/api/menu")
def get_menu():
    c = db()
    return jsonify({
        "schedule": schedule(),
        "styles": [linked(r) for r in c.execute("SELECT * FROM styles WHERE active=1 ORDER BY sort, id")],
        "sauces": [linked(r) for r in c.execute("SELECT * FROM sauces WHERE active=1 ORDER BY sort, id")],
        "supplies": [dict(r) for r in c.execute("SELECT * FROM supplies WHERE active=1 ORDER BY sort, id")]})


def style_vals(b):
    price = b.get("price_per_group")
    return (max(1, int(num(b.get("group_size"), 5))), None if price in (None, "") else num(price))


@app.post("/api/<any('styles','sauces','supplies'):kind>")
def add_menu_item(kind):
    b = body()
    name = str(b.get("name", "")).strip()
    if not name:
        return err("Name is needed.")
    c = db()
    sort = c.execute(f"SELECT COALESCE(MAX(sort),0)+1 FROM {kind}").fetchone()[0]
    testing = 1 if b.get("testing") else 0
    if kind == "styles":
        c.execute("INSERT INTO styles(name, group_size, price_per_group, testing, sort) VALUES(?,?,?,?,?)",
                  (name, *style_vals(b), testing, sort))
    else:
        c.execute(f"INSERT INTO {kind}(name, testing, sort) VALUES(?,?,?)", (name, testing, sort))
    save_links(c, kind, c.execute("SELECT last_insert_rowid()").fetchone()[0], b)
    c.commit()
    return get_menu()


@app.put("/api/<any('styles','sauces','supplies'):kind>/<int:item_id>")
def edit_menu_item(kind, item_id):
    b = body()
    name = str(b.get("name", "")).strip()
    if not name:
        return err("Name is needed.")
    c = db()
    old = c.execute(f"SELECT name FROM {kind} WHERE id=?", (item_id,)).fetchone()
    if not old:
        return err("Not found.", 404)
    testing = 1 if b.get("testing") else 0
    if kind == "styles":
        c.execute("UPDATE styles SET name=?, group_size=?, price_per_group=?, testing=? WHERE id=?",
                  (name, *style_vals(b), testing, item_id))
    else:
        c.execute(f"UPDATE {kind} SET name=?, testing=? WHERE id=?", (name, testing, item_id))
    save_links(c, kind, item_id, b)
    if kind == "supplies" and old["name"] != name:
        # keep past purchases linked to the renamed supply
        c.execute("UPDATE costs SET item=? WHERE item=?", (name, old["name"]))
    # A rename also updates orders not yet delivered
    elif old["name"] != name:
        key = "style" if kind == "styles" else "sauce"
        for o in c.execute("SELECT id, items FROM orders WHERE delivered=0").fetchall():
            items = json.loads(o["items"])
            hit = False
            for it in items:
                if it.get(key) == old["name"]:
                    it[key], hit = name, True
            if hit:
                c.execute("UPDATE orders SET items=? WHERE id=?", (json.dumps(items), o["id"]))
    c.commit()
    return get_menu()


@app.delete("/api/<any('styles','sauces','supplies'):kind>/<int:item_id>")
def remove_menu_item(kind, item_id):
    # Hidden rather than deleted, so past orders keep their names
    db().execute(f"UPDATE {kind} SET active=0 WHERE id=?", (item_id,))
    db().commit()
    return get_menu()


# ---------- page 1: orders ----------

@app.get("/api/orders")
def list_orders():
    sql = "SELECT * FROM orders"
    if request.args.get("show", "open") == "open":
        sql += " WHERE status != 'declined' AND (delivered=0 OR paid=0)"
    sql += (" ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'declined' THEN 2 ELSE 1 END, delivered, CASE WHEN deliver_by IS NULL OR deliver_by='' THEN 1 ELSE 0 END,"
            " deliver_by, id DESC")
    coster = Coster()
    out = []
    for r in db().execute(sql):
        o = order_out(r)
        o["est_cost"], o["est_missing"] = coster.order(o["items"])
        out.append(o)
    return jsonify(out)


def order_vals():
    b = body()
    customer = str(b.get("customer", "")).strip()
    items = clean_items(b.get("items"))
    if not customer or not items:
        return None
    return (customer, str(b.get("phone", "")).strip(), json.dumps(items), str(b.get("deliver_by") or ""),
            1 if b.get("paid") else 0, num(b.get("amount_paid")), 1 if b.get("delivered") else 0,
            str(b.get("notes", "")).strip(), str(b.get("email", "")).strip())


@app.post("/api/orders")
def add_order():
    vals = order_vals()
    if not vals:
        return err("Add a customer name and at least one item.")
    db().execute("INSERT INTO orders(customer, phone, items, deliver_by, paid, amount_paid, delivered, notes,"
                 " email, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)", vals + (datetime.now().isoformat(timespec="seconds"),))
    db().commit()
    return jsonify({"ok": True})


@app.put("/api/orders/<int:oid>")
def edit_order(oid):
    vals = order_vals()
    if not vals:
        return err("Add a customer name and at least one item.")
    db().execute("UPDATE orders SET customer=?, phone=?, items=?, deliver_by=?, paid=?, amount_paid=?,"
                 " delivered=?, notes=?, email=? WHERE id=?", vals + (oid,))
    db().commit()
    return jsonify({"ok": True})


@app.post("/api/orders/<int:oid>/status")
def set_order_status(oid):
    """Confirm or decline a friend's request (or put it back to pending)."""
    st = str(body().get("status", ""))
    if st not in ("pending", "confirmed", "declined"):
        return err("Unknown status.")
    db().execute("UPDATE orders SET status=? WHERE id=?", (st, oid))
    db().commit()
    return jsonify({"ok": True})


# ---------- days off ----------
# Weekdays are numbered like Python: 0 = Monday ... 6 = Sunday.

def schedule():
    try:
        days = [int(d) for d in json.loads(get_setting("open_days") or "[0,1,2,3,4,5,6]") if 0 <= int(d) <= 6]
    except (ValueError, TypeError):
        days = list(range(7))
    return {"open_days": sorted(set(days))}


def is_open_day(iso):
    try:
        d = date.fromisoformat(iso)
    except ValueError:
        return False
    return d.weekday() in schedule()["open_days"]


@app.get("/api/schedule")
def get_schedule():
    return jsonify(schedule())


@app.put("/api/schedule")
def set_schedule():
    b = body()
    c = db()
    if isinstance(b.get("open_days"), list):
        days = sorted({int(d) for d in b["open_days"] if str(d).isdigit() and 0 <= int(d) <= 6})
        c.execute("INSERT OR REPLACE INTO settings VALUES('open_days', ?)", (json.dumps(days),))
    c.commit()
    return get_schedule()


# ---------- friends' order page settings ----------

FRIEND_DEFAULTS = {"friends_open": "1", "friends_code": "", "friends_note": "", "friends_testing": "0"}


def friend_settings():
    return {k: (get_setting(k) if get_setting(k) is not None else v) for k, v in FRIEND_DEFAULTS.items()}


@app.get("/api/friends")
def get_friends():
    s = friend_settings()
    pending = db().execute("SELECT COUNT(*) FROM orders WHERE status='pending'").fetchone()[0]
    return jsonify({"open": s["friends_open"] == "1", "code": s["friends_code"], "note": s["friends_note"],
                    "testing": s["friends_testing"] == "1", "pending": pending})


@app.put("/api/friends")
def set_friends():
    b = body()
    vals = {"friends_open": "1" if b.get("open") else "0", "friends_code": str(b.get("code", "")).strip()[:40],
            "friends_note": str(b.get("note", "")).strip()[:300], "friends_testing": "1" if b.get("testing") else "0"}
    for k, v in vals.items():
        db().execute("INSERT OR REPLACE INTO settings VALUES(?, ?)", (k, v))
    db().commit()
    return get_friends()


@app.delete("/api/orders/<int:oid>")
def delete_order(oid):
    db().execute("DELETE FROM orders WHERE id=?", (oid,))
    db().commit()
    return jsonify({"ok": True})


# ---------- page 3: costs and profit ----------

@app.get("/api/costs")
def list_costs():
    return jsonify([dict(r) for r in db().execute("SELECT * FROM costs ORDER BY day DESC, id DESC")])


@app.post("/api/costs")
def add_cost():
    b = body()
    item = str(b.get("item", "")).strip()
    if not item:
        return err("What did you buy?")
    covers = num(b.get("covers"), 0) or None
    db().execute("INSERT INTO costs(day, item, amount, notes, covers) VALUES(?,?,?,?,?)",
                 (str(b.get("day") or date.today().isoformat()), item, num(b.get("amount")),
                  str(b.get("notes", "")).strip(), covers))
    db().commit()
    return jsonify({"ok": True})


@app.put("/api/costs/<int:cid>")
def set_cost_covers(cid):
    covers = num(body().get("covers"), 0) or None
    db().execute("UPDATE costs SET covers=? WHERE id=?", (covers, cid))
    db().commit()
    return jsonify({"ok": True})


def supply_costs():
    """Per-order cost of each supply, from its newest purchase that has an 'orders it covers' number."""
    c = db()
    out = {}
    for sp in c.execute("SELECT * FROM supplies").fetchall():
        last = c.execute("SELECT day, amount, covers FROM costs WHERE item=? AND covers > 0"
                         " ORDER BY day DESC, id DESC LIMIT 1", (sp["name"],)).fetchone()
        out[sp["id"]] = {"id": sp["id"], "name": sp["name"], "testing": bool(sp["testing"]),
                         "active": bool(sp["active"]),
                         "per_order": round(last["amount"] / last["covers"], 2) if last else None,
                         "amount": last["amount"] if last else None,
                         "covers": last["covers"] if last else None}
    return out


class Coster:
    """Works out the estimated supply cost of an order line from its style's and sauce's supplies."""

    def __init__(self):
        c = db()
        self.costs = supply_costs()
        self.links = {}
        for table, key in (("styles", "style"), ("sauces", "sauce")):
            for r in c.execute(f"SELECT name, supply_ids FROM {table} ORDER BY active"):  # active wins on name clash
                self.links[(key, r["name"])] = json.loads(r["supply_ids"] or "[]")

    def part(self, key, name):
        total, missing = 0.0, []
        for sid in self.links.get((key, name), []):
            sp = self.costs.get(sid)
            if not sp or not sp["active"]:
                continue
            if sp["per_order"] is None:
                missing.append(sp["name"])
            else:
                total += sp["per_order"]
        return total, missing

    def line(self, style, sauce):
        a, m1 = self.part("style", style)
        b, m2 = self.part("sauce", sauce) if sauce else (0.0, [])
        return round(a + b, 2), m1 + m2

    def order(self, items):
        total, missing = 0.0, []
        for it in items:
            t, m = self.line(it["style"], it["sauce"])
            total += t
            missing += [x for x in m if x not in missing]
        return round(total, 2), missing


@app.get("/api/estimate")
def estimate():
    c = db()
    coster = Coster()
    styles = [dict(r) for r in c.execute("SELECT id, name, testing FROM styles WHERE active=1 ORDER BY sort, id")]
    sauces = [dict(r) for r in c.execute("SELECT id, name FROM sauces WHERE active=1 ORDER BY sort, id")]
    combos = []
    for st in styles:
        rows = []
        for sa in sauces:
            cost, missing = coster.line(st["name"], sa["name"])
            rows.append({"sauce": sa["name"], "cost": cost, "missing": missing})
        combos.append({"style": st["name"], "testing": bool(st["testing"]), "sauces": rows})
    supplies = [v for v in coster.costs.values() if v["active"]]
    return jsonify({"supplies": supplies, "combos": combos})


@app.delete("/api/costs/<int:cid>")
def delete_cost(cid):
    db().execute("DELETE FROM costs WHERE id=?", (cid,))
    db().commit()
    return jsonify({"ok": True})


@app.get("/api/summary")
def summary():
    start = request.args.get("from", "")
    end = request.args.get("to", "9999-12-31")
    groups = group_sizes()
    received = 0.0
    wings = n_orders = 0
    paid_orders = paid_wings = unpaid = 0
    paid_sets = 0.0
    by_style, by_sauce = {}, {}
    coster = Coster()
    est_paid_cost = 0.0
    # Only confirmed orders count (not friends' requests still pending, or declined ones)
    for r in db().execute("SELECT * FROM orders WHERE status='confirmed'"):
        o = order_out(r)
        # An order counts in the period of its deliver-by day, else the day it was taken
        day = o["deliver_by"] or o["created_at"][:10]
        if not (start <= day <= end):
            continue
        n_orders += 1
        qty = sum(it["quantity"] for it in o["items"])
        if o["paid"]:
            received += o["amount_paid"]
            paid_orders += 1
            paid_wings += qty
            # a "set" is one group of that style (5 bone in, 10 boneless)
            paid_sets += sum(it["quantity"] / (groups.get(it["style"]) or 5) for it in o["items"])
            est_paid_cost += coster.order(o["items"])[0]
        else:
            unpaid += 1
        for it in o["items"]:
            wings += it["quantity"]
            by_style[it["style"]] = by_style.get(it["style"], 0) + it["quantity"]
            if it["sauce"]:
                by_sauce[it["sauce"]] = by_sauce.get(it["sauce"], 0) + it["quantity"]
    spent = db().execute("SELECT COALESCE(SUM(amount),0) FROM costs WHERE day >= ? AND day <= ?",
                         (start, end)).fetchone()[0]

    def avg(total, n):
        return round(total / n, 2) if n else None

    return jsonify({
        "orders": n_orders, "wings": wings, "received": round(received, 2),
        "costs": round(spent, 2), "profit": round(received - spent, 2), "unpaid": unpaid,
        "cost_per_wing": avg(spent, wings),
        "avg_per_order": avg(received, paid_orders), "avg_per_wing": avg(received, paid_wings),
        "avg_per_set": avg(received, paid_sets),
        "est_cost_per_order": avg(est_paid_cost, paid_orders),
        "est_profit_per_order": avg(received - est_paid_cost, paid_orders),
        "by_style": by_style, "by_sauce": by_sauce})


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8080"))
    host = os.environ.get("HOST", "127.0.0.1")
    print(f"Wings site on http://{host}:{port}  (data: {DB_PATH})")
    app.run(host=host, port=port)
