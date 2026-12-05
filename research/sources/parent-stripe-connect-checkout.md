Source: https://docs.stripe.com/connect/saas/tasks/accept-payment
Title: Enable merchants on your platform to accept payments directly | Stripe Documentation
Fetched: 2026-12-04T19:15:06.652Z

[Skip to content](https://docs.stripe.com/connect/saas/tasks/accept-payment#main-content)

Accept a payment

[Create account](https://dashboard.stripe.com/register/connect) or [Sign in](https://dashboard.stripe.com/login?redirect=https%3A%2F%2Fdocs.stripe.com%2Fconnect%2Fsaas%2Ftasks%2Faccept-payment)

[The Stripe Docs logo](https://docs.stripe.com/)

Search `/`Ask AI

[Create account](https://dashboard.stripe.com/register/connect) [Sign in](https://dashboard.stripe.com/login?redirect=https%3A%2F%2Fdocs.stripe.com%2Fconnect%2Fsaas%2Ftasks%2Faccept-payment)

APIs & SDKsHelp

[Overview](https://docs.stripe.com/connect)

Stripe Connect

[How Connect works](https://docs.stripe.com/connect/how-connect-works)

Get started with Connect

[Design your integration](https://docs.stripe.com/connect/interactive-platform-guide)

[SaaS platform](https://docs.stripe.com/connect/saas)

[Quickstart](https://docs.stripe.com/connect/saas/quickstart)

[Essential tasks](https://docs.stripe.com/connect/saas/essential-tasks)

[Create a connected account](https://docs.stripe.com/connect/saas/tasks/create)

[Set up Dashboard access](https://docs.stripe.com/connect/saas/tasks/dashboard)

[Onboard a connected account](https://docs.stripe.com/connect/saas/tasks/onboard)

Accept a payment

[Collect platform fees](https://docs.stripe.com/connect/saas/tasks/app-fees)

[Charge service fees](https://docs.stripe.com/connect/saas/tasks/service-fee)

[Pay out to connected accounts](https://docs.stripe.com/connect/saas/tasks/payout)

[Handle refunds and disputes](https://docs.stripe.com/connect/saas/tasks/refunds-disputes)

[Enable in-context shopping on AI agents](https://docs.stripe.com/connect/saas/tasks/enable-in-context-selling-on-ai-agents)

[Marketplace](https://docs.stripe.com/connect/marketplace)

Example integrations

Integration fundamentals

[Capabilities and information requirements](https://docs.stripe.com/connect/account-capabilities)

Configure account Dashboards

Onboard connected accounts

Manage your Connect platform

Payment processing

Accept payments

Pay out to accounts

Embedded financial products

[Treasury for platforms](https://docs.stripe.com/treasury/connect)

[Issuing](https://docs.stripe.com/issuing)

[Capital for platforms](https://docs.stripe.com/capital/how-capital-for-platforms-works)

[Managed Support](https://docs.stripe.com/managed-support)

United States

English (United States)

# Enable merchants on your platform to accept paymentsdirectly

## Facilitate direct payments to businesses on your SaaS platform from their own customers.

Ask about this page

Copy for LLM

View as Markdown

Set up agent

Allow your merchant-configured connected account to accept direct charge payments using a Stripe-hosted Checkout page that reflects their branding.

[**Create a Checkout Session Client-sideServer-side**](https://docs.stripe.com/connect/saas/tasks/accept-payment#create-checkout-session)

Add a checkout button to your website that calls a server-side endpoint to create a Checkout Session.

checkout.html

```
<html>
  <head>
    <title>Checkout</title>
  </head>
  <body>
    <form action="/create-checkout-session" method="POST">
      <button type="submit">Checkout</button>
    </form>
  </body>
</html>
```

On your server, [create a Checkout Session](https://docs.stripe.com/api/checkout/sessions/create) that renders the payment form to your customer, including purchase details such as line items, the order amount, and currency. Redirect your customer to the [URL](https://docs.stripe.com/api/checkout/sessions/object#checkout_session_object-url) returned in the response.

Command Line

Select a language

cURL

cURL

Stripe CLI

Ruby

Python

PHP

Java

Node.js

Go

.NET

```
curl https://api.stripe.com/v1/checkout/sessions \
  -u "sk_test_...:" \
  -H "Stripe-Account: {{CONNECTED_ACCOUNT_ID}}" \
  -d "line_items[0][price_data][currency]=usd" \
  -d "line_items[0][price_data][product_data][name]=T-shirt" \
  -d "line_items[0][price_data][unit_amount]=1000" \
  -d "line_items[0][quantity]=1" \
  -d "payment_intent_data[application_fee_amount]=123" \
  -d mode=payment \
  --data-urlencode "success_url=https://example.com/success?session_id={CHECKOUT_SESSION_ID}"
```

| Parameter | Description |
| --- | --- |
| `line_items` | Renders up to 100 purchase items in the Stripe-hosted checkout page. |
| `payment_intent_data[application_fee_amount]` | Specifies the amount your platform deducts from the transaction as an application fee. This amount transfers to your platform balance after the payment completes. See [collect fees](https://docs.stripe.com/connect/saas/tasks/app-fees) for more information. |
| `success_url` | Where Stripe redirects the customer following payment completion.Stripe updates the URL with the `{CHECKOUT_SESSION_ID}` generated from this request. You can [customize redirect behavior with a Stripe-hosted page](https://docs.stripe.com/payments/checkout/custom-success-page) to:<br>- Retrieve the Checkout Session and inspect its status to decide what to show your customer.<br>- Append your own query parameters, which persist through the redirect process. |
| `Stripe-Account` | A header that identifies your connected account as the transaction merchant of record. Checkout uses the connected account’s [branding](https://docs.stripe.com/connect/direct-charges?platform=web&ui=stripe-hosted#branding) instead of your platform’s. |

Charges that you create directly on the connected account are reported only on that account. These charges aren’t shown in your platform’s Dashboard or exports. Direct charges are included in reports and Stripe Sigma for connected accounts that your platform controls. You can always retrieve this information using the Stripe API.

[**Handle post-payment events Server-side**](https://docs.stripe.com/connect/saas/tasks/accept-payment#handle-post-payment-events)

Stripe sends a [checkout.session.completed](https://docs.stripe.com/api/events/types#event_types-checkout.session.completed) event when the payment completes. [Use a webhook to receive these events](https://docs.stripe.com/webhooks/quickstart) and run actions, like sending an order confirmation email to your customer, logging the sale in a database, or starting a shipping workflow.

Listen for these events rather than waiting on a callback from the client. On the client, the customer could close the browser window or quit the app before the callback executes. Some payment methods also take 2-14 days for payment confirmation. Setting up your integration to listen for asynchronous events enables you to accept multiple [payment methods](https://stripe.com/payments/payment-methods-guide) with a single integration.

Stripe recommends handling all of the following events when collecting payments with Checkout:

| Event | Description | Next steps |
| --- | --- | --- |
| [checkout.session.completed](https://docs.stripe.com/api/events/types#event_types-checkout.session.completed) | The customer has successfully authorized the payment by submitting the Checkout form. | Wait for the payment to succeed or fail. |
| [checkout.session.async\_payment\_succeeded](https://docs.stripe.com/api/events/types#event_types-checkout.session.async_payment_succeeded) | The customer’s payment succeeded. | Fulfill the purchased goods or services. |
| [checkout.session.async\_payment\_failed](https://docs.stripe.com/api/events/types#event_types-checkout.session.async_payment_failed) | The payment was declined, or failed for some other reason. | Contact the customer through email and request that they place a new order. |

These events all include the [Checkout Session](https://docs.stripe.com/api/checkout/sessions) object. After the payment succeeds, the underlying [PaymentIntent](https://docs.stripe.com/payments/payment-intents)[status](https://docs.stripe.com/payments/paymentintents/lifecycle) changes from `processing` to `succeeded` or a failure status.

[**Test the integration**](https://docs.stripe.com/connect/saas/tasks/accept-payment#test-the-integration)

Cards

Wallets

Bank redirects

Bank debits

Vouchers

| Card number | Scenario | How to test |
| --- | --- | --- |
| 4242424242424242 | The card payment succeeds and doesn’t require authentication. | Fill out the credit card form using the credit card number with any expiration, CVC, and postal code. |
| 4000002500003155 | The card payment requires [authentication](https://docs.stripe.com/strong-customer-authentication). | Fill out the credit card form using the credit card number with any expiration, CVC, and postal code. |
| 4000000000009995 | The card is declined with a decline code like `insufficient_funds`. | Fill out the credit card form using the credit card number with any expiration, CVC, and postal code. |
| 6205500000000000004 | The UnionPay card has a variable length of 13-19 digits. | Fill out the credit card form using the credit card number with any expiration, CVC, and postal code. |

See [Testing](https://docs.stripe.com/testing) for additional information to test your integration.

## Next steps

- If your monetization strategy includes charging a per-transaction fee, learn how to [collect application fees](https://docs.stripe.com/connect/saas/tasks/app-fees) from each payment.
- If you plan to charge a subscription fee for using your platform, learn how to use Billing to [charge a service fee](https://docs.stripe.com/connect/saas/tasks/service-fee).
- Learn how to [manage payment methods for your connected accounts](https://docs.stripe.com/connect/manage-payment-methods).

On this page

[Create a Checkout Session](https://docs.stripe.com/connect/saas/tasks/accept-payment#create-checkout-session "Create a Checkout Session")

[Handle post-payment events](https://docs.stripe.com/connect/saas/tasks/accept-payment#handle-post-payment-events "Handle post-payment events")

[Test the integration](https://docs.stripe.com/connect/saas/tasks/accept-payment#test-the-integration "Test the integration")

[Next steps](https://docs.stripe.com/connect/saas/tasks/accept-payment#next-steps "Next steps")

StripeM-Inner