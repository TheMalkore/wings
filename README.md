# Wings order site

A phone-friendly site for taking wing orders. One folder, Flask + one SQLite file (`wings.db`).
No separate database to set up.

## Pages
1. **Orders**: who it's for, style, quantity (steps of the style's group size), sauce, deliver-by day,
   payment received and amount, notes. Several style/sauce lines per order. "To do" shows orders
   not yet delivered or not yet paid. Quick buttons for "Got paid" and "Delivered".
2. **Menu**: add, rename, remove wing styles, sauces and supplies; mark them "still testing"; set
   how many wings are in a set; pick which supplies each style and sauce uses. Changes show up on the order form right away.
3. **Money**: enter costs (pick a supply, and roughly how many orders it will cover) and see received,
   costs, profit or loss, average paid per set / wing / order, and an estimated supply cost and
   profit per order (each order costed from only its own style's and sauce's supplies), by week / month / year / all time. Customers pay what they want, so there are
   no fixed prices.

The first visit asks you to create the password. Logins last 30 days per phone.

## Run it on Ubuntu
```bash
cd ~/wings-site
python3 -m venv .venv            # if missing: sudo apt install python3-venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python app.py          # http://127.0.0.1:8080
```
Settings (environment variables): `PORT` (8080), `HOST` (127.0.0.1), `WINGS_DB` (path to the data file),
`COOKIE_SECURE=1` when served over HTTPS (e.g. Tailscale Serve).

To keep it running after reboots, see `wings.service`.

## Backups
All data is in `wings.db`. Copy that file to back it up (or to move to another PC).
