# Customer update emails — setup (about 10 minutes, once)

The ERP emails the **sender** of a shipment at the updates you choose (default: Booked, In customs, Out for delivery,
Delivered). Emails go out from your Google account through a small Google Apps Script — free, no other service.
Limits: about 100 emails a day on a free Gmail account, 1,500 a day on Google Workspace.

## 1. Make the script
1. Sign in to the Google account the emails should come **from** (best: a company Workspace address such as
   updates@yourdomain). Open https://script.google.com → **New project**. Name it "Al-Farha ERP emails".
2. Delete what is in `Code.gs` and paste the whole of `docs/email/Code.gs` from the ERP. Save.
3. **Project Settings** (gear) → **Script properties** → **Add script property**:
   name `ERP_SECRET`, value: a long random text (e.g. 40 letters and numbers). Keep it for step 2.

## 2. Publish it
1. **Deploy → New deployment** → type **Web app**.
2. Execute as: **Me** · Who has access: **Anyone** → **Deploy**. Allow the permissions it asks for (send email as you).
3. Copy the **Web app URL** (ends in `/exec`).

## 3. Connect the ERP
Super admin → Settings → **Integrations** → **Add** → type **Customer emails (Google Apps Script)**:
- **Base URL**: the `/exec` URL · **secret**: the same `ERP_SECRET` text
- **send_on**: tick the updates to email · **reply_to**: where customer replies should go (optional)
- **track_url**: the customer tracking site used for the "Track your shipment" button (default https://track-alf.vercel.app)
Save, switch it **on**, then **Test** with your own email address — a sample "Out for delivery" email arrives.

## How it works
- At booking, type the sender's **email** (it is also saved on the customer, so it fills in next time).
- Each chosen update is emailed **once** per shipment — whichever screen changed the status (Update status,
  Deliveries, carrier tracking sync, new booking). Not every scan: only the updates ticked in Integrations.
- No email address → nothing is sent. A failed email never stops the status update.
- Each email sent is recorded (table `customer_emails`: shipment, update, address, sent or the error).
- Changing the script later: **Deploy → Manage deployments → Edit → New version** (the URL stays the same).
