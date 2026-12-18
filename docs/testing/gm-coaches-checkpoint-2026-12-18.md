# GM and coaches checkpoint — 18 Dec 2026

Harry tests this draft himself. The phone build he can open is the Expo preview channel, not a store build.

| Item | Expected result | Status |
| --- | --- | --- |
| 1. Today order | GM checklist first, then who is coming. No Needs attention. | Pass in the Chromium owner preview. Phone not verified until Harry opens the preview channel. |
| 2. GM checklist | Plain checkboxes, no Failed card label. A reminder such as “Call Jordan Ellis” shows when the agent saved it. | Pass. Unit test `readAgentChecklist` includes that call. The preview checklist shows “Call Jordan Ellis” checked, with no Failed card label. A live agent session was not run. |
| 3. Who’s coming | Name, calendar, Check in, No-show, Cancel. No coaches filter. | Pass in the Chromium preview. A live check-in write was not verified. |
| 4. Messages | One Recent chip, plus Unread, Starred, and Sort A–Z. Google reviews are on this screen. | Pass in code. The earlier screenshot had two Recent chips; Sort A–Z replaced the duplicate. A new screenshot is in the pair images. |
| 5. People | Members and leads, Add, and the three membership states. | Pass in the Chromium preview. |
| 6. Mobile sign-up | Same family, plan, agreement, and payment steps as the web kiosk. | Partial. The phone uses the same required first name, last name, email, and athlete rules as `portal/lib/enrollmentSteps.ts`, and the same four step names. The web kiosk’s Stripe Payment Element is not embedded in the phone. |
| 7. POS and card | The POS tab is the front-desk quick sale: products, current sale, existing family or walk-in, charge saved card or enter card. No location switcher and no location name. No today’s revenue on that view. | Pass for the layout in the owner preview. Take Payment’s back link says POS. Send card link and walk-in are on the quick sale. A Stripe test-mode PaymentIntent was not created. |
| 8. Billing | Web billing page: Net MTD, refunds, auto split, staff cancel/reactivate, one dynamic agreement plus cage rental and Burn Team Special. | Partial. The agreement filler is unit-tested. The billing page was not opened in a signed-in browser because `/owner/billing` redirects to login. |
| Drills | Assign drill and Review drills stay on Today and on the coach home. | Present. Not opened on a phone. |
| QR | Scan QR on Today, and the member kiosk scanner on Me. | Present. The camera was not used. |

## CI on a41a61eb

- `verify` was still running when this note was written. See the PR for the finished result.
- `regression-e2e` failed: BILL-12 and BILL-27/28 could not find a location select containing “Frisco Academy” on the live kiosk. The walk now selects Frisco only when the “Enroll Under” picker is on the page. A single-location login no longer stops the test before the rest of the kiosk.

## Manual test

Sign in as `qa.owner@infinitehitting.test` on the preview channel. The password is not written here.
