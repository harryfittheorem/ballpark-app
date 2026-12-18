# GM and coaches checkpoint — 18 Dec 2026

Testing checklist from the Daily Checkpoint. Chromium preview checks ran through the owner QA app. A phone, the web billing page, and a real Stripe test PaymentIntent were not run.

| Item | Expected result | Status |
| --- | --- | --- |
| 1. Today order | GM checklist is the first block. Who’s coming is under it. Needs attention is gone. | Pass in the Chromium preview. Phone not verified. |
| 2. GM checklist | Items are a visible list. A failed-card item has a Failed card checkbox. The list is the agent’s reminders, not a copy of failed payments. | Pass for the preview list and the failed-card flag. A live agent-written list was not verified. |
| 3. Who’s coming | Each person shows the calendar they are on, with Check in, No-show, and Cancel. No coaches filter. | Pass in the Chromium preview for the list and the three actions’ buttons. A live check-in write was not verified. |
| 4. Messages | Search, Recent / Unread / Starred, A–Z, call, and Google reviews sit on Messages. Unreplied shows Priorities, Callbacks, and Unreplied with the full four preview threads. | Pass in the Chromium preview for search, the three sections, call intent, and reviews. Lead Connector screenshot was not attached, so the layout is not a pixel match. |
| 5. People | Members and leads, Add, and the three membership states (cancellation expiring pack, unlimited that does not renew, paused cancellation). | Pass in the Chromium preview and the unit test. |
| 6. Mobile sign-up | Family step uses the same required first name, last name, email, and athlete checks as the web kiosk. The phone still posts through the existing enroll payload. | Pass for the shared family rules. Full kiosk payment on a phone not verified. |
| 7. POS and card | POS is the Money tab label. A sale with no customer is refused. No saved card opens card entry. Split pay stays off until turned on. Stripe test cards 4242…, 4000…0002, 4000…9995, and a non-test number are classified and exercised in the preview. Walk-in is a button. Change opens a sheet with Close. | Pass in the Chromium preview and unit tests. No live Stripe key and no test-mode PaymentIntent were used. |
| 8. Billing | Payment safety adjustments title is gone. Net MTD filters transactions on the billing page. Auto-Pay Rate, the lower MRR summary, and Disputed MTD are not on the page. Auto split is a row on auto-collect. Staff cancel, reactivate, and refund stay on the billing page. Member search matches a last name and an email. | Partial. Search and page structure are in code and unit-tested. The billing page was not opened in a browser. |
| Driller sign-in | Assign drill and Review drills stay on the coach home and are linked from Today. HitTrax connect is on the member Me tab again. | Partial. Buttons are on Today. Opening a drill on a phone was not verified. |
| QR code scanning | Scan QR on Today opens the existing redemption scanner. The member kiosk scanner is registered again. | Partial. The route is present. A camera scan was not verified. |

## Not verified

- Expo Go on a phone
- Lead Connector screenshot match
- A Stripe test-mode PaymentIntent (card numbers were classified locally only)
- Web billing page in a browser
- Driller assignment and QR scan with the camera
