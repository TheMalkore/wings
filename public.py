"""Friends' wing order page: the only part of the site meant to be reachable from the internet.

It is a separate little web app on its own port (default 8081). It can show the menu and take an
order request, nothing else: no login, no orders list, no money, no customer list. Every request
lands in the main site's Orders list as "pending" until you confirm or decline it.

Run for testing:   python3 public.py          (port 8081)
Run for real:      gunicorn -w 1 -b 127.0.0.1:8081 public:public_app
Settings: PUBLIC_PORT, HOST, WINGS_DB (same file as the main site).
"""
import json
import os
import re
import time
from datetime import date, datetime, timedelta

from flask import Flask, jsonify, request, send_from_directory
from itsdangerous import BadSignature, SignatureExpired, TimestampSigner

# Shares the database and helpers with the main site (importing it does not start it)
from app import STATIC, app as admin_app, db, friend_settings, is_open_day, schedule

public_app = Flask(__name__, static_folder=None)
public_app.config["MAX_CONTENT_LENGTH"] = 16 * 1024  # requests are tiny; refuse anything big
signer = TimestampSigner(admin_app.secret_key, salt="friends-order-form")

# Spam limits
MIN_FILL_SECONDS = 4          # a person takes longer than this to fill the form
FORM_MAX_AGE = 6 * 3600       # a form left open longer than this must be reloaded
PER_IP_PER_HOUR = 3           # orders sent from one connection per hour
TRIES_PER_IP_PER_HOUR = 15    # tries (including mistakes, like a wrong code word) per hour
MAX_PENDING_PER_DAY = 25      # new requests per day from everyone together
MAX_LINES = 6
MAX_QTY_PER_LINE = 100
MAX_DAYS_AHEAD = 60
MIN_DAYS_AHEAD = 1            # no same-day orders: the earliest day friends can pick is tomorrow
EMAIL_RE = re.compile(r"^[^@\s<>]+@[^@\s<>]+\.[A-Za-z]{2,}$")

recent = {}  # ip -> [times an order was sent]
tries = {}   # ip -> [times the send button was pressed]


def hit(store, ip, now, limit):
    """Note one more event for ip; True if it is over the hourly limit."""
    times = [t for t in store.get(ip, []) if now - t < 3600]
    over = len(times) >= limit
    if not over:
        times.append(now)
    store[ip] = times
    if len(store) > 5000:  # keep memory small
        for k in [k for k, v in store.items() if not v or now - v[-1] > 3600]:
            store.pop(k, None)
    return over


def err(msg, status=400):
    return jsonify({"error": msg}), status


def client_ip():
    # Tailscale Funnel/Serve run on this PC and pass the visitor's address in X-Forwarded-For.
    # Only trust that header when the request really came from this PC.
    ip = request.remote_addr or ""
    if ip in ("127.0.0.1", "::1"):
        ip = request.headers.get("X-Forwarded-For", ip).split(",")[0].strip() or ip
    return ip


def public_menu():
    s = friend_settings()
    testing = s["friends_testing"] == "1"
    where = "active=1" + ("" if testing else " AND testing=0")
    c = db()
    styles = [{"name": r["name"], "group_size": r["group_size"]}
              for r in c.execute(f"SELECT name, group_size FROM styles WHERE {where} ORDER BY sort, id")]
    sauces = [r["name"] for r in c.execute(f"SELECT name FROM sauces WHERE {where} ORDER BY sort, id")]
    return s, styles, sauces


@public_app.after_request
def headers(resp):
    resp.headers["Cache-Control"] = "no-store"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Referrer-Policy"] = "no-referrer"
    resp.headers["Content-Security-Policy"] = ("default-src 'self'; script-src 'self'; style-src 'self';"
                                               " img-src 'self'; frame-ancestors 'none'; base-uri 'none'")
    return resp


@public_app.get("/")
def page():
    return send_from_directory(STATIC, "order.html")


@public_app.get("/<any('order.js','style.css','icon.svg'):name>")
def static_file(name):
    return send_from_directory(STATIC, name, max_age=0)


@public_app.get("/api/menu")
def menu():
    with admin_app.app_context():
        s, styles, sauces = public_menu()
        sched = schedule()
    return jsonify({"open": s["friends_open"] == "1" and bool(styles) and bool(sched["open_days"]),
                    "note": s["friends_note"], **sched,
                    "earliest": (date.today() + timedelta(days=MIN_DAYS_AHEAD)).isoformat(),
                    "needs_code": bool(s["friends_code"]), "styles": styles, "sauces": sauces,
                    "token": signer.sign(str(int(time.time()))).decode()})


@public_app.post("/api/request")
def make_request():
    b = request.get_json(silent=True) or {}
    ip = client_ip()
    now = time.time()

    # 1. Hidden "website" box: people never see it, robots fill it in. Pretend it worked.
    if str(b.get("website", "")).strip():
        return jsonify({"ok": True})

    # 2. The form must come from this page, and not be filled in faster than a person could
    try:
        signer.unsign(str(b.get("token", "")), max_age=FORM_MAX_AGE)
        started = int(str(b.get("token", "")).split(".")[0])
    except SignatureExpired:
        return err("This page was open a long time. Please reload it and try again.")
    except (BadSignature, ValueError):
        return err("Please reload the page and try again.")
    if now - started < MIN_FILL_SECONDS:
        return err("That was quick! Please check your order and send it again.")

    # 3. A few orders (and a handful of tries) per connection per hour
    if hit(tries, ip, now, TRIES_PER_IP_PER_HOUR):
        return err("Too many tries. Please wait a bit, or text me.", 429)
    if len([t for t in recent.get(ip, []) if now - t < 3600]) >= PER_IP_PER_HOUR:
        return err("You've sent a few orders already. Please wait a bit, or text me.", 429)

    with admin_app.app_context():
        s, styles, sauces = public_menu()
        if s["friends_open"] != "1" or not styles:
            return err("Sorry, orders are closed right now.")
        if s["friends_code"] and str(b.get("code", "")).strip().lower() != s["friends_code"].lower():
            return err("That code word isn't right. Ask me for it.")

        name = str(b.get("name", "")).strip()
        email = str(b.get("email", "")).strip()
        phone = str(b.get("phone", "")).strip()
        notes = str(b.get("notes", "")).strip()
        if not name or len(name) > 60:
            return err("Please add your name.")
        if len(email) > 120 or not EMAIL_RE.match(email):
            return err("Please add a real email so I can get back to you.")
        if len(phone) > 25 or len(notes) > 300:
            return err("Phone or note is too long.")

        sizes = {x["name"]: x["group_size"] for x in styles}
        lines = b.get("items") if isinstance(b.get("items"), list) else []
        if not lines or len(lines) > MAX_LINES:
            return err("Pick at least one style.")
        items = []
        for it in lines:
            if not isinstance(it, dict):
                return err("Something is off with your order. Please reload.")
            style, sauce = str(it.get("style", "")), str(it.get("sauce", ""))
            try:
                qty = int(it.get("quantity"))
            except (TypeError, ValueError):
                qty = 0
            if style not in sizes:
                return err("Please pick a style from the list.")
            if sauce and sauce not in sauces:
                return err("Please pick a sauce from the list.")
            if qty <= 0 or qty > MAX_QTY_PER_LINE or qty % sizes[style]:
                return err(f"{style} comes in sets of {sizes[style]} (up to {MAX_QTY_PER_LINE}).")
            items.append({"style": style, "quantity": qty, "sauce": sauce})

        day = str(b.get("deliver_by", ""))
        try:
            d = date.fromisoformat(day)
        except ValueError:
            return err("Please pick a day.")
        if d < date.today() + timedelta(days=MIN_DAYS_AHEAD):
            return err("Sorry, no same-day orders. Please pick tomorrow or later.")
        if d > date.today() + timedelta(days=MAX_DAYS_AHEAD):
            return err("Please pick a day up to two months out.")
        if not is_open_day(day):
            return err("Sorry, I'm off that day. Please pick another day.")

        c = db()
        # 4. A cap on new requests per day from everyone, in case a robot gets through anyway
        today_count = c.execute("SELECT COUNT(*) FROM orders WHERE status='pending' AND created_at >= ?",
                                (date.today().isoformat(),)).fetchone()[0]
        if today_count >= MAX_PENDING_PER_DAY:
            return err("Lots of requests today! Please text me instead.", 429)

        c.execute("INSERT INTO orders(customer, phone, email, items, deliver_by, paid, amount_paid, delivered,"
                  " notes, status, created_at) VALUES(?,?,?,?,?,0,0,0,?,'pending',?)",
                  (name, phone, email, json.dumps(items), day, notes,
                   datetime.now().isoformat(timespec="seconds")))
        c.commit()
    hit(recent, ip, now, PER_IP_PER_HOUR)
    return jsonify({"ok": True})


@public_app.errorhandler(404)
@public_app.errorhandler(405)
def not_here(_e):
    return err("Not found.", 404)


@public_app.errorhandler(413)
def too_big(_e):
    return err("Too big.", 413)


if __name__ == "__main__":
    port = int(os.environ.get("PUBLIC_PORT", "8081"))
    host = os.environ.get("HOST", "127.0.0.1")
    print(f"Friends' order page on http://{host}:{port}")
    public_app.run(host=host, port=port)
