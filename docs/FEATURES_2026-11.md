# New features — November 2026 (batch 1)

## Loyalty points (migration 025)
- **Earn:** every receipt on a customer's invoice earns points. Default 1 point per OMR 1; a currency without a rate earns nothing.
- **Tiers** by points earned in the last 12 months: Silver (0) · Gold (300, +25 % points) · Platinum (1000, +50 %).
- **Spend:** Accounts → open an invoice → "Use points" (from 100 points; 100 points = OMR 1). Booked as Dr 5800 Loyalty discounts / Cr 1100.
- **Undo:** voiding a receipt takes its points back; voiding an invoice gives back points spent on it. Merged customers keep all points.
- **Where:** customer profile shows balance, worth, tier, progress and history; managers can adjust (with a reason).
  Head office: Customers → "Loyalty settings" (on/off, earn rate, point value, minimum, tiers).

## Pickup requests (migration 026)
- Menu → **Pickups**: record a request (customer, phone, address, day, time slot, pieces, notes).
- A manager assigns a driver (Staff & Users → tick "Driver"). The driver sees **My pickups** with Call, WhatsApp, Map, "Picked up", "Could not".
- **Make booking** opens the booking form with the sender filled in; saving links the booking to the pickup.
- Bell: the driver hears about a pickup given to them; managers about new requests.

## Daily manager summary (migration 027)
- Menu → **Daily summary** (managers and head office): bookings and kg, received (by method), invoiced, expenses,
  cash closed or not, deliveries, pickups, exceptions, unpaid invoices, and what is still waiting (cargo, cash, requests, materials).
- Head office sees the company total and every branch. Any past day can be opened.
- **Every evening at 8 pm Oman** (Vercel Cron → `/api/summary`) the day is saved and the bell tells each manager — and head office for the company.

# Batch 2

## Chat extras (migration 028)
- In a chat, the **+** button opens: **Photo / PDF** (photos are made smaller before sending; max 3 MB), **Share shipment**
  (a live card: status, destination, boxes — opens the shipment) and the emoji.
- Paste a picture straight into the message box. Files sit in the private "chat-files" storage, shown through 10-minute links;
  deleting your message removes the file.
- "**… is typing**" shows in the chat header while the other person types.

## Backups you keep (migration 029)
- Every night, with the 8 pm job, every business table is saved as one compressed file in private storage; the last 14 are kept.
- Super admin → Settings → **Backups**: download any copy, or **Back up now**.
- Left out: integration API keys and PIN codes. Sign-in passwords stay with Supabase.

## AI assistant (ready — needs a key)
- Menu → **AI Assistant**: ask in plain words ("which shipments are stuck in customs?").
- Switch it on: Integrations → add **Claude (Anthropic)** or **OpenAI-compatible**, paste the API key, save, active.
- Read-only. It can look at shipments, counts, one shipment's history, the daily summary (managers) and customers —
  only within what the user may see (their branch; head office everything). Questions are not copied into the Activity Log.

## AI assistant — jobs and reports (migration 030)
- **Reads everything the user may open**, through the same APIs as the pages: super admin / head office every branch,
  others their own branch. Accounts (money, profit for any period, packing-material stock, invoices…), customers,
  transfers, consolidations, attendance, deliveries, pickups, bookings, staff, daily summary.
  Not the Main Office and Warehouse-operator pages (they need their PIN) — the AI sends people there.
- **Does jobs, after a Confirm tap:** shipment status updates (one or many AWBs), new pickups, giving a pickup to a driver,
  "picked up", chat messages to a colleague, scheduled reports. The AI only *prepares* a card; nothing changes until the
  user taps **Confirm**, and then it goes through the normal API — same permissions and checks, in the Activity Log
  as that user (user agent "AI Assistant").
- **Scheduled reports** ("send me the daily summary every morning"): daily summary (managers), unpaid invoices (managers),
  shipments with problems (anyone). Morning ≈ 6 am Oman (yesterday's figures, rides on the carrier-sync job, now 02:00 UTC);
  evening ≈ 8 pm (today's, rides on the summary job). They arrive in **Messages → AI Assistant** with the chime and phone
  notification. Stop one by asking the assistant.
- Free Vercel plan: scheduled jobs start some time within their hour (6–7 am / 8–9 pm).

## Farah — the assistant becomes a chat colleague (migration 031)
- The AI assistant is now **Farah**, a chat in **Messages** (and the floating chat button), pinned at the top with her own
  avatar. She greets each person by first name when her chat is made, and greets again on their first message of the day.
- Talk to her like a colleague; she answers in the user's language, shows "Farah is typing…", and puts **Confirm / Cancel**
  cards right inside her message. The cards are kept on the server (chat_messages.ai_actions), so Confirm runs exactly what
  was shown; a card can be done only once, and permissions are checked again when it runs.
- Scheduled reports arrive in the same chat. Text only (no photos or shipment cards to Farah yet).
- The old AI Assistant page and menu item ("Farah · AI") open her chat.
- Consolidations can be opened by MAWB (`/api/consolidation?mawb=…`); typographic dashes (‑ –) count as "-".

## Farah as a personal assistant · To-do · live screens (migration 032)
- **Daily check-in:** on the first visit of the day (from 5 am Oman), if anything is waiting, Farah writes what it is —
  leave requests to decide, payment / cash / material requests and incoming cargo for your locations (the bell),
  shipments with problems, to-dos due — and asks what you would like ("Shall I approve Ali's leave, or look first?").
  Nothing waiting → no message. Sent once a day (the day is claimed first, so two tabs do not both send it).
- She asks short questions when something is unclear and offers the next step. Links she writes (/app/…) can be tapped.
- **Leave approvals** through Farah (managers; Confirm card; not your own leave). Payment requests, cash and warehouse
  requests stay behind the PIN — Farah gives the link instead.
- **To-do** (menu → To-do): your own list (nobody else sees it), overdue / today / coming up / any time / done.
  Farah can add ("remind me to…"), list and tick off to-dos; "Ask Farah" on a to-do opens her chat with it ready to send.
- **Shipment card anywhere:** any link to a shipment (chat cards, AWB numbers in messages, Accounts, Customers, Status
  Update…) opens the card over the page you are on, with "Open in Shipments" and "Update status". The Shipments page
  keeps its own buttons (edit, WhatsApp, sync, cancel, delete). Shared code: web/src/components/ShipmentDrawer.tsx.
- **Changes show at once:** after any save, reads started before it are not reused, cached lists are marked out of
  date, and the open page reloads (also after Farah's Confirm, a save in another ERP tab, and when you come back to the
  tab). Chat and "seen" saves are quiet. See web/src/lib/live.ts.

## Packing list · manifest export · safe numbers · lighter Farah (migration 033)
- **Packing list per box** (optional): shipment card → "Packing list" (any page). Box tabs; type "3 shirts" + Enter
  (also "shirts x3"), or tap a quick item (the branch's most used items first, then common personal effects) — the same
  item again adds to its quantity; − / + / delete; optional values for customs; "Next box". Every line saves at once.
  Print: a list per box with the shipper's declaration and signatures. Same branch rule as the shipment.
- **Manifest export** (Consolidation → Export; transfer manifests → Export): pick the columns and their order (drag or
  ↑ ↓; presets Standard / Delivery / Customs) — AWB, shipper / receiver names and phones, WhatsApp, address, city,
  state, PIN, country, pieces, weights, type, contents, packing list, value, branch, booked on, status — then
  "Download for Excel" (CSV, opens in Excel with Arabic / Malayalam names) or Print. The last choice is remembered.
- **Number boxes:** the mouse wheel never changes them (whole app). Prices in tables (Warehouse → Stock: price to
  branches, reorder level) are "safe edit": shown as text, tap ✎ to change, ✓ / Enter saves, ✕ / Esc cancels, a jump of
  more than 3× asks first.
- **Farah is lighter:** a plain question sends about a third of what it did (job tools only when you ask her to do
  something; shorter instructions, history and results; her reasoning text is not sent back) — about twice as many
  questions fit in the free plan's per-minute limit.

## Delivery agent · carriers · Farah reads lists (migration 034)
- New status **Assigned Delivery Agent** (Last mile, before Out for Delivery; customers see "With Delivery Partner"):
  delivery agent + docket / LR number, kept apart from the forwarding agent. With several shipments, tick
  "Different docket for each shipment" and enter each in the list (also for the forwarding agent).
- Carrier sync follows the delivery docket once it is set (e.g. Delhivery LR in India), otherwise the forwarding docket;
  a new carrier's events are not skipped because of the old carrier's last time. "Delhivery" is in the carrier list.
- SMSA: its reply came wrapped twice and was silently read as "no scans" — fixed; scan times use their own zone.
- Delhivery B2B LR tracking (no key): manifested, picked up, latest status.
- **Farah**: "assign Delhivery as delivery agent for 3131908, LR 322976564…" — one or many AWBs, each its own docket,
  one Confirm card. **Share a list** (📎 in her chat: CSV / text, or paste rows from Excel / WhatsApp): she finds the
  AWBs, checks them all in the ERP (found, your branch, already assigned), reads carrier + docket per row, asks when
  something is missing or unclear, and prepares one card. Photos are not read yet (needs a text-reader library).

## Payments after booking · shipper ID · combined columns · box numbers · load planner (migration 035)
- **Payment at booking:** Not paid yet (default) / Paid in full / Part paid (amount) / Credit account / Pay on delivery;
  paid by cash, card or bank transfer. **Record payment** later from the shipment card (any page) or the booking's done
  screen: amount (full or part), method, reference; the card shows Paid / Part paid · balance / Unpaid / No charge yet.
  Staff can record for their own branch. A shipment without an invoice (Al-Farha Online orders) asks for the charge first.
- **Al-Farha Online:** the shipper ID (`sender_id`) is fetched. Their API sends no payment today; the ERP reads it
  automatically once they add: `payment_status` (paid | partial | pending), `paid_amount`, `payment_mode` (cash | card |
  bank) and `amount` (the total charge). Fetched orders with a charge get an invoice (unpaid unless their API says paid).
- **Manifest export:** combined columns — ready-made "Shipper name & ID", "Receiver name & phone", "Receiver full address"
  (address, city, state, PIN), or **Combine fields** (your name, your fields in your order, comma / dash / slash / space /
  new line in the cell). Also a "Box numbers" column.
- **Box numbers:** a consolidation's boxes are numbered from a chosen start (401, D1, A-001…) in loading order, an AWB's
  boxes together. Numbers stay once given; removing a shipment leaves a gap; "Renumber" starts again.
- **Plan a load** (head office / super admin; Consolidation → MAWB / Bags, or ask Farah "plan 399 kg to India"):
  max kg, one destination, all or chosen branches; first come first go; an AWB's boxes never split; actual box weight;
  later lighter shipments fill the space. Untick, then "Create & load" (number, box start) — or Farah's Confirm card.

## Easier to use (part 1) · birthdays (no migration)
- **Menu by job, in plain words** (names only; the hint shows when you point at an item): Home · Messages · Farah · To-do · Daily summary;
  Shipments (Book a shipment, All shipments, Pickups, Update status, Loads, Deliveries); Customers; Money; Team;
  Settings (starts folded).
- **Quick jobs: the + button at the top right** (every page, also on phones) opens a popup, chosen by role: Book a
  shipment, Update status, Record payment and Find a shipment (type or scan the AWB), Pickups, Deliveries, How do I…?,
  Ask Farah; managers "Close today's cash"; head office "Plan a load" (opens the planner); super admin / cashier
  "Approvals". Home itself stays as it was.
- **Accounts in 5 groups** (+ Overview): Customer money (Invoices · Money received · Who owes us) · Our spending
  (Expenses · Purchases · Load costs) · Cash (Close today's cash · Cash & bank) · Prices & stock
  (Price lists · Packing materials · Stock) · Bookkeeping (head office: Journal · Chart of accounts). Old ?tab= links work.
- **Suppliers & agents** is its own menu item (Money → Suppliers & agents, /app/suppliers): same list, filters and
  forms as before; old Accounts links to it open the new page.
- **Every page says what it is for**: its name and one plain line under the greeting, and a **? Help** button.

## Step-by-step guides (part 2)
- **? Help** (any page) or **+ → How do I…?** opens the guides: this page's first, then all; search; language
  **English · മലയാളം · हिन्दी · العربية** (remembered on the device; Arabic right-to-left).
- **▶ Show me** plays a guide on the real screen: it opens the page (and tab), puts a ring around the thing to use and
  says what to do; Next / Back; some steps move on when you tap the highlighted thing. The page stays usable — you do
  the work. Carries on across pages and a reload; Esc or ✕ stops.
- 12 guides: book a shipment, update status, record a payment, find a shipment, add a pickup, send out and deliver,
  close today's cash (managers), add an expense (office), make a load, plan a load (head office), check in / out, ask
  for leave. Staff do not see manager / head-office ones.
- **Farah**: ask "how do I…?" — she answers in 1–3 steps and adds a **▶ Show me** button for the matching guide.
- **Birthdays** (from the date of birth in Staff & users): the person sees a birthday card the first time they open the
  ERP that day, and Farah wishes them. Every colleague gets a note from Farah the day before ("tomorrow is …'s
  birthday") and on the day (with a link to message them). Sent by the 6 am job. 29 Feb → 28 Feb in other years.

## Page polish (part 3)
- **Plain words on screen:** Sender / Receiver (not Shipper / Consignee), Note (not Remark), "How it came in" (not
  Intake), "Print proof of delivery", Deliveries. Printed documents, manifests and Excel columns keep the trade terms.
- **Empty lists explain themselves:** a picture, one sentence on why it is empty, what to do, and a button where there
  is a next step (Shipments → "Book a shipment"; Accounts tables; Deliveries; Customers; Loads). Shared component:
  web/src/components/Empty.tsx.
- **Book a shipment:** each numbered step has a one-line hint beside it; "Declared value — for customs, if asked";
  notes say "Only staff see this".

## Fonts
- English: Plus Jakarta Sans (as before). Malayalam: Noto Sans Malayalam · Hindi: Noto Sans Devanagari · Arabic: IBM Plex
  Sans Arabic — each loads only when its letters are on screen. AWB and other codes: JetBrains Mono (0 and O differ).

## Customer update emails (migration 036) · suppliers vs agents · Phosphor icons
- **Emails to the sender** at the updates ticked in Integrations → "Customer emails (Google Apps Script)" — default
  Booked, In customs, Out for delivery, Delivered; also available: Picked up, Left Oman, Held at customs, With delivery
  partner, Ready for collection. Each once per shipment, whatever screen changed the status (Update status, Deliveries,
  carrier sync, booking). Branded email: headline, journey tracker, details, "Track your shipment" button, branch phone.
  Booking form → Sender → **Email** (filled in for returning customers; saved on the customer). Setup: docs/email/SETUP.md.
- **Agents vs suppliers in forms:** load costs (Accounts, Loads) list agents only; purchases list suppliers only;
  Main Office payment lists them in two groups. "Both" appears in both.
- **Icons:** Phosphor (MIT), duotone in the menu, + popup, Accounts groups and empty lists.

## WhatsApp opens fast
- Computers: the first WhatsApp button asks once (remembered on that computer; profile → "WhatsApp opens in"):
  **WhatsApp app** (whatsapp:// link — the chat opens instantly in the installed app, message ready) or **WhatsApp Web**
  (the old docked window; reloads for every new chat). Phones open the WhatsApp app directly.
- Every WhatsApp button uses it: shipment card, booking done screen, invoices, deliveries (chat + review), pickups,
  WhatsApp page. Staff still tap Send — WhatsApp Web cannot be shown inside the ERP, and automatic sending without the
  official API risks the number being banned.

## Branch computers · Operations staff · warehouse inbound · AI connector (migration 037)
- **Branch computers:** office PCs have no GPS (they guess from the internet line — "857 km away"). Attendance → Branch
  computers → "Make this a branch computer" (managers; head office picks the branch). Check-in / out on that PC then needs
  no location, for staff of that branch only. Remove any time. Other PCs get a clear message (use the phone, or ask).
- **Operations staff:** Staff & users → tick "Operations". On Loads they unlock with their PIN (same personal PIN as
  warehouse / Main Office, 30 min) and then build, plan ("Plan a load") and export loads with shipments from all branches.
- **Wrong PIN no longer signs you out** (warehouse, Main Office, Operations).
- **Warehouse inbound:** Warehouse → Cargo → "Inbound — receive shipments": what is on the way to this warehouse, and a
  scan box to receive arriving shipments (same receiving as a branch).
- **WhatsApp welcome:** after adding a shipment (Al-Farha Online order or counter), "Send on WhatsApp?" with a creative
  welcome + booking-confirmed message (tracking link). Same message on the shipment card and the booking done screen.
- **AI connector (ChatGPT, Gemini, Claude):** address `/api/mcp`. Profile → "AI connector" shows how to add it in each app
  and the connected apps (disconnect any time). Adding it opens the ERP sign-in and an Allow page. Read-only, the user's
  own permissions; each question is in the Activity log. Sign-in: OAuth 2.1 + PKCE (api/_routes/oauth.js), keys stored
  as hashes, access 1 h, refresh 60 days.

## Warehouse menu · cargo manifest preset with real barcodes
- **Menu → Warehouse** is its own group: **Cargo** (shipments in the warehouse, Inbound receiving) and **Materials**
  (requests, stock & prices, purchases).
- **Manifest export → "Cargo manifest"** preset, like the sample sheet: Box. No. · Invoice (AWB) · BARCODE · No. of Pkgs ·
  Consignee Name & Address (name, address, city, PIN, state, phones in one cell) · Description of Goods (packing-list
  items, else contents, + box weights "(49+37.9=86.9)") · Kgs · Invoice value $ · Shipper · Date (15-Oct) · Dest Port
  (SEA / AIR from the booking, else the load type). Print: yellow header and **real Code 39 barcodes** (scannable —
  checked with the ERP's own scanner). Excel: the barcode cell holds *AWB* (shows as a barcode with a Code 39 font).

## Al-Farha Online: each box and its weight
- Their updated API sends `order_box` (box_num, o_box_weight, o_box_packed_items) with `total_box` / `total_weight`.
  Fetched orders now keep **each box with its own weight** (so box numbers, box status, loads and the manifest's
  "(49+37.9=86.9)" use the real weights), and each box's packed items become its **packing list** (only when the shipment
  has none yet — staff edits are never replaced). Single review and bulk import alike.
- The review form lists the boxes (number · kg · items); the shipment card shows "Boxes · Box 1 · 49 kg, Box 2 · 37.9 kg"
  (also for counter bookings). The Integrations "Test" message shows the box weights.

## Needs setting once
- **CRON_SECRET** in Vercel → Settings → Environment Variables (Production): any long random text. Vercel then signs its
  scheduled calls; without it the 8 pm summary save and the nightly backup do not run (the pages still work).

## Customer tracking site (track-alf) and two new carriers (Dec 2026)
- **Al-Jazeera Cargo** (forwarding agent, by invoice no. e.g. MBL-01357) and **Cargo Track** (delivery agent, by LR no. e.g. CT18479) sync automatically; no keys needed. Pick them as the carrier in Status update.
- Customers now track on **track-alf.vercel.app** (its own GitHub repo and Vercel project). WhatsApp messages, emails and review links all point there; old ERP tracking links forward there.
- Customers see five steps only: **Booked > Origin > In transit > Last mile > Delivered**, each once, with time and town. Internal steps (sorting, consolidation, agent hand-overs), branch codes, remarks, names and addresses are never sent to the site. Holds and failed deliveries show as one calm notice.
- The page is a shipment "ticket" with the route, a 5-step progress bar, a scannable barcode, the journey and the delivery review. Icons only, no emojis.
