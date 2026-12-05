Source: https://support.stripe.com/questions/manual-confirmation-for-off-session-payments-requiring-strong-customer-authentication-(sca)
Title: Manual confirmation for off-session payments requiring Strong Customer Authentication (SCA)  : Stripe: Help & Support
Fetched: 2026-12-04T19:13:02.171Z

Off-session PaymentIntents that fail confirmation due to Strong Customer Authentication (SCA) requirements have a status of `requires_payment_method`, and completing a manual confirmation flow requires a PaymentIntent status of `requires_action`.

## Option 1

1. [Create a new PaymentIntent](https://stripe.com/docs/payments/cards/saving-cards#create-payment-intent) using the same customer and payment method.

2. Attempt confirmation with `off_session` set to `false`.

   - Confirmation should fail with Payment Intent in `requires_action` status.
3. Use this new PaymentIntent to complete manual confirmation.


## Option 2

1. Use an [update PaymentIntent](https://stripe.com/docs/api/payment_intents/update) API call to set [payment\_method](https://stripe.com/docs/api/payment_intents/update#update_payment_intent-payment_method) to the same payment method ID that failed.
2. Attempt confirmation with `off_session` set to `false`.
   - Confirmation should fail with PaymentIntent in `requires_action` status.
3. Complete manual confirmation with the PaymentIntent.

## Additional Information

- `stripe.handleCardPayment` is a legacy Stripe.js method removed in the [2026-03-25.dahlia release and migration guide](https://docs.stripe.com/changelog/dahlia/2026-03-25/remove-legacy-stripejs-methods). For PaymentIntents in the `requires_action` state in a manual-confirmation flow, see the [Stripe.js manual-confirmation action-handling reference](https://docs.stripe.com/js/payment_intents/handle_card_action).

Did this answer your question?

Yes

No

## Related articles

[Why are some payments successful without authentication even when 3D Secure was requested?\\
\\
If a payment requires 3D Secure authentication but we're unable to initiate it, we make a final attempt to complete the payment without authentication…](https://support.stripe.com/questions/why-are-some-payments-successful-without-authentication-even-when-3d-secure-was-requested)

[3DS](https://support.stripe.com/topics/3ds)

[What is the difference between on session and off session and why is it important?\\
\\
"On session" is when the customer pays on your app/website, while "off session" is when the payment is initiated automatically or by the merchant…](https://support.stripe.com/questions/what-is-the-difference-between-on-session-and-off-session-and-why-is-it-important)

[Saving payment methods for subscriptions after Strong Customer Authentication (SCA) regulations take effect\\
\\
Saving Card Details First Without An initial Payment If you want to save a customer's card without charging them for their subscription right away…](https://support.stripe.com/questions/saving-payment-methods-for-subscriptions-after-strong-customer-authentication-%28sca%29-regulations-take-effect)

[Billing](https://support.stripe.com/topics/billing)

·

[Strong Customer Authentication](https://support.stripe.com/topics/strong-customer-authentication)

·

[Subscriptions](https://support.stripe.com/topics/subscriptions)

Popular topics

[Refunds](https://support.stripe.com/topics/refunds "Refunds")

[Treasury](https://support.stripe.com/topics/treasury "Treasury")

[Payments](https://support.stripe.com/topics/payments "Payments")

[Invoice](https://support.stripe.com/topics/invoice "Invoice")

[Disputes](https://support.stripe.com/topics/disputes "Disputes")

[Billing](https://support.stripe.com/topics/billing "Billing")

[Connect Tax Reporting](https://support.stripe.com/topics/connect-tax-reporting "Connect Tax Reporting")

[Privacy](https://support.stripe.com/topics/privacy "Privacy")

[Atlas](https://support.stripe.com/topics/atlas "Atlas")

[Payouts](https://support.stripe.com/topics/payouts "Payouts")

[Verification](https://support.stripe.com/topics/verification "Verification")

[Third-party integrations](https://support.stripe.com/topics/third-party-integrations "Third-party integrations")

[Connect](https://support.stripe.com/topics/connect "Connect")

[Account](https://support.stripe.com/topics/account "Account")

[Taxes](https://support.stripe.com/topics/taxes "Taxes")

[Getting started](https://support.stripe.com/topics/getting-started "Getting started")

Contact support

24×7 help from our support staff

Contact support

Live chat in English24/7 Support Available

Get email support in English 24/7

[Sign up to get support](https://dashboard.stripe.com/register?redirect=https%3A%2F%2Fsupport.stripe.com%2Fcontact)

[What is Stripe?](https://stripe.com/)

Learn more about Stripe and our products.

[Stripe docs](https://stripe.com/docs)

Get familiar with the Stripe products and their features.

[API reference](https://stripe.com/docs/api)

Explore complete reference documentation for the Stripe API.

[Developer chat on Discord](https://stripe.com/go/developer-chat)

Chat live with other developers on the official Stripe Discord.

English (United States)

Stripe will handle your data pursuant to our [privacy policy](https://stripe.com/privacy).© Stripe

Support Conversations Widget