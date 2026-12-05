# Wings order site

A phone-friendly site for taking wing orders. One folder, Flask + one SQLite file (`wings.db`).
No separate database to set up.

## Pages
1. **Orders**: who it's for, style, quantity (steps of the style's group size), sauce, deliver-by day,
   payment received and amount, notes. Several style/sauce lines per order. "To do" shows orders
   not yet delivered or not yet paid. Quick buttons for "Got paid" and "Delivered".
2. **Menu**: add, rename, remove wing styles and sauces; mark them "still testing"; set
   how many wings are in a set; pick which supplies each style and sauce uses. Changes show up on the order form right away.
3. **Money**: enter costs (pick a supply, and roughly how many orders it will cover) and see received,
   costs, profit or loss, average paid per set / wing / order, and an estimated supply cost and
   profit per order (each order costed from only its own style's and sauce's supplies), by week / month / year / all time. Customers pay what they want, so there are
   no fixed prices.
   **Supplies** (own tab): add, rename, remove what you buy to make wings.
   **Settings** (own tab): days you're open, friends' order page, change password, log out.
4. **Friends' order page** (separate, can be public): friends pick style, sauce, how many and a day,
   with their name and email. Each request shows on Orders as **New request**; tap Confirm or Decline,
   and the site offers to open an email to them. Turn it on/off, add a code word, show testing items,
   or set a note on the Settings page under "Friends' order page".
5. **Days you're open** (Settings page): tick the weekdays you deliver. Friends can only pick those
   days (next 20 open days); your own order form warns if you pick a day off.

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

## Friends' order page (public)
It is its own small app, `public.py`, on port 8081. It only has the order form: no login, no orders,
no money, no customer list, so it is safe to open to the internet while the main site stays private.
```bash
.venv/bin/python public.py       # http://127.0.0.1:8081
```
To keep it running, see `wings-public.service`.

To let friends reach it with Tailscale Funnel while the main site stays tailnet-only on Serve
(Funnel only allows ports 443, 8443 and 10000):
```bash
sudo tailscale funnel --bg --https=8443 http://127.0.0.1:8081
```
Friends then use `https://<your-pc>.<tailnet>.ts.net:8443/`. Undo with
`sudo tailscale funnel --https=8443 off`.

Spam protection: hidden robot trap field, a signed form token (must be on the page at least
4 seconds, reload after 6 hours), 3 orders and 15 tries per hour per visitor, 25 new requests a day
in total, menu-only choices, and an optional code word.

## Backups
All data is in `wings.db`. Copy that file to back it up (or to move to another PC).
