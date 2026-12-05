Source: https://docs.stripe.com/checkout/fulfillment?ui=full-page
Title: Fulfill orders | Stripe Documentation
Fetched: 2026-12-04T19:15:09.267Z

[Skip to content](https://docs.stripe.com/checkout/fulfillment?ui=full-page#main-content)

Fulfill orders

[Create account](https://dashboard.stripe.com/register) or [Sign in](https://dashboard.stripe.com/login?redirect=https%3A%2F%2Fdocs.stripe.com%2Fcheckout%2Ffulfillment)

[The Stripe Docs logo](https://docs.stripe.com/)

Search `/`Ask AI

[Create account](https://dashboard.stripe.com/register) [Sign in](https://dashboard.stripe.com/login?redirect=https%3A%2F%2Fdocs.stripe.com%2Fcheckout%2Ffulfillment)

APIs & SDKsHelp

[Overview](https://docs.stripe.com/payments) [Accept a payment](https://docs.stripe.com/payments/accept-a-payment)

Online payments

[Overview](https://docs.stripe.com/payments/online-payments) [Find your use case](https://docs.stripe.com/payments/use-cases/get-started)

[Use Payment Links](https://docs.stripe.com/payment-links)

[Build a payments page](https://docs.stripe.com/payments/checkout)

Get started

[How Checkout works](https://docs.stripe.com/payments/checkout/how-checkout-works)

[Checkout studio](https://docs.stripe.com/payments/checkout-studio)

[Customize look and feel](https://docs.stripe.com/payments/checkout/customization)

[Collect additional information](https://docs.stripe.com/payments/checkout/collect-additional-info)

[Collect taxes](https://docs.stripe.com/payments/checkout/taxes)

[Collect surcharges](https://docs.stripe.com/payments/checkout/surcharge/automatic-surcharge)

[Let donors cover processing fees](https://docs.stripe.com/payments/checkout/fee-coverage)

[Dynamically update checkout](https://docs.stripe.com/payments/checkout/dynamic-updates)

[Extend checkout with custom components](https://docs.stripe.com/payments/checkout/custom-components)

[Sell prepaid usage credits with Metronome](https://docs.stripe.com/payments/checkout/metronome-credit-purchases)

[Manage your product catalog](https://docs.stripe.com/payments/checkout/product-catalog)

[Subscriptions](https://docs.stripe.com/payments/subscriptions)

[Manage payment methods](https://docs.stripe.com/payments/checkout/payment-methods)

[Let customers pay in their local currency](https://docs.stripe.com/payments/checkout/localize-prices)

[Add discounts, upsells, and optional items](https://docs.stripe.com/payments/checkout/promotions)

[Set up future payments](https://docs.stripe.com/payments/checkout/save-and-reuse)

[Save payment details during payment](https://docs.stripe.com/payments/checkout/save-during-payment)

[Manually approve payments on your server](https://docs.stripe.com/payments/custom/manual-approval)

[After the payment](https://docs.stripe.com/payments/checkout/after-the-payment)

Fulfill orders

[Customize redirect behavior](https://docs.stripe.com/payments/checkout/custom-success-page)

[Recover abandoned carts](https://docs.stripe.com/payments/checkout/abandoned-carts)

[Analyze conversion funnel](https://docs.stripe.com/payments/checkout/analyze-conversion-funnel)

[Track analytics events in Embedded Checkout](https://docs.stripe.com/payments/checkout/embedded-analytics)

[Migrate to the Payment Element with Checkout Sessions](https://docs.stripe.com/payments/payment-element/migration-ewcs)

[Migrate from legacy Checkout](https://docs.stripe.com/payments/checkout/migration)

[Migrate Checkout to use Prices](https://docs.stripe.com/payments/checkout/migrating-prices)

[Build an in-app integration](https://docs.stripe.com/payments/mobile)

[Use Managed Payments](https://docs.stripe.com/payments/managed-payments)

[Recurring payments](https://docs.stripe.com/recurring-payments)

[Process off-session payments](https://docs.stripe.com/payments/off-session-payments)

[Migrate legacy integrations](https://docs.stripe.com/payments/migrations)

In-person payments

[Overview](https://docs.stripe.com/terminal) [How Terminal works](https://docs.stripe.com/terminal/overview) [Availability](https://docs.stripe.com/terminal/payments/collect-card-payment/supported-card-brands)

[Readers](https://docs.stripe.com/terminal/payments/setup-reader)

[Encryption](https://docs.stripe.com/terminal/encryption)

[Ready-made apps](https://docs.stripe.com/terminal/payments/ready-made-apps)

[Custom integration](https://docs.stripe.com/terminal/designing-integration)

Payment methods

[Add payment methods](https://docs.stripe.com/payments/payment-methods/overview)

[Manage payment methods](https://docs.stripe.com/payments/payment-methods/payment-method-support)

[Faster checkout with Link](https://docs.stripe.com/payments/link)

Payment operations

[Analytics](https://docs.stripe.com/payments/analytics)

[Balances and settlement time](https://docs.stripe.com/payments/balances)

[Compliance and security](https://docs.stripe.com/payments/compliance-and-security)

[Currencies](https://docs.stripe.com/currencies)

[Declines](https://docs.stripe.com/declines)

[Disputes](https://docs.stripe.com/disputes)

[Settlement and Payouts](https://docs.stripe.com/payouts)

[Receipts](https://docs.stripe.com/receipts) [Refunds and cancellations](https://docs.stripe.com/refunds)

Advanced integrations

[Elements with Payment Intents](https://docs.stripe.com/payments/advanced)

[Custom payment flows](https://docs.stripe.com/payments/more-payment-scenarios)

[Flexible acquiring](https://docs.stripe.com/payments/flexible-payments)

[Multiprocessor orchestration](https://docs.stripe.com/payments/orchestration)

Beyond payments

[Incorporate your company](https://docs.stripe.com/atlas)

[Agentic commerce](https://docs.stripe.com/agentic-commerce)

[Financial Connections](https://docs.stripe.com/financial-connections)

[Climate](https://docs.stripe.com/climate)

United States

English (United States)

# Fulfillorders

## Learn how to fulfill payments received with the Checkout Sessions API.

Ask about this page

Copy for LLM

View as Markdown

Set up agent

Full page

Embedded form

Elements

When you receive a payment with the Checkout Sessions API (including Payment Links), you might need to take action to provide your customer with what they paid for. For example, you might need to grant them access to a service, or you might need to ship them physical goods. This process is known as fulfillment, and you have two ways to handle this process:

- **Manually**: You can manually fulfill orders using information that Stripe makes available to you. For example, you can monitor the [Dashboard](https://docs.stripe.com/dashboard/basics), check payment notification emails, or look at reports and then fulfill orders.
- **Automatically**: You can build an automated fulfillment system. Recommended

The first option works for low volume or experimental ventures, but for most situations we recommend automating fulfillment. The rest of this guide shows you how to build an automatic fulfillment system.

#### Webhooks are required for fulfillment

You can’t rely on triggering fulfillment only from your checkout landing page, because it’s not guaranteed customers visit that page. For example, a customer can pay successfully and then lose their internet connection before your landing page loads.

Automatic fulfillment with webhooks is required if you sell subscriptions or accept payment methods with [delayed success notification](https://docs.stripe.com/payments/payment-methods#payment-notification), because their subsequent state changes only after the Checkout Session completes.

## Automatic fulfillment

The automatic fulfillment system outlined below uses a combination of [webhooks](https://docs.stripe.com/webhooks) and a redirect to your website to trigger fulfillment. You must use webhooks to make sure fulfillment happens for every payment, and redirects let your customers access services or fulfillment details immediately after paying.

#### Note

Payment Links use Checkout, so all of the information below applies to both Payment Links and Checkout unless otherwise noted.

[**Create a fulfillment function Server-side**](https://docs.stripe.com/checkout/fulfillment?ui=full-page#create-fulfillment-function)

Create a function on your server to fulfill successful payments. Webhooks trigger this function, and it’s called when customers are sent to your website after completing checkout. This guide refers to this function as `fulfill_checkout`, but you can name the function whatever you wish.

Your `fulfill_checkout` function must:

1. Correctly handle being called multiple times with the same Checkout Session ID.
2. Accept a [Checkout Session](https://docs.stripe.com/api/checkout/sessions) ID as an argument.
3. Retrieve the Checkout Session from the API with the [line\_items](https://docs.stripe.com/api/checkout/sessions/object#checkout_session_object-line_items) property [expanded](https://docs.stripe.com/api/expanding_objects).
4. Check the [payment\_status](https://docs.stripe.com/api/checkout/sessions/object#checkout_session_object-payment_status) property to determine if it requires fulfillment.
5. Perform fulfillment of the line items.
6. Record fulfillment status for the provided Checkout Session.

Use the code below as a starting point for your `fulfill_checkout` function. The `TODO` comments indicate any functionality you must implement.

#### Note

The code snippets below might name the `fulfill_checkout` function `fulfillCheckout` or `FulfillCheckout` depending on the language selected, but they all represent the same function.

Select a language

Ruby

Ruby

Python

PHP

Java

Node.js

Go

.NET

```
def fulfill_checkout(session_id)
  # Don't put any keys in code. See https://docs.stripe.com/keys-best-practices.
  # Find your keys at https://dashboard.stripe.com/apikeys.
  client = Stripe::StripeClient.new('sk_test_...')

  puts "Fullfilling Checkout Session #{session_id}"

  # TODO: Make this function safe to run multiple times,
  # even concurrently, with the same session ID

  # TODO: Make sure fulfillment hasn't already been
  # performed for this Checkout Session

  # Retrieve the Checkout Session from the API with line_items expanded
  checkout_session = client.v1.checkout.sessions.retrieve

(
    session_id,
    {expand

: ['line_items']},
  )

  # Check the Checkout Session's payment_status property
  # to determine if fulfillment should be performed
  if checkout_session.payment_status != 'unpaid'
    # TODO: Perform fulfillment of the line items

    # TODO: Record/save fulfillment status for this
    # Checkout Session
  end
end
```

#### Note

If a Checkout Session has many line items, use [auto-pagination](https://docs.stripe.com/api/pagination/auto) with the [API for Checkout line items](https://docs.stripe.com/api/checkout/sessions/line_items) to retrieve all of them.

Depending on the payment methods you accept and your business needs, you might want to have your `fulfill_checkout` function do the following:

- Provision access to services.
- Trigger shipment of goods.
- Save a copy of the payment details and line items in your own database.
- Send the customer a custom receipt email if you don’t have [Stripe’s receipts](https://docs.stripe.com/receipts) enabled.
- Reconcile line items and quantities purchased if you allow customers to adjust quantities in Checkout.
- Update inventory or stock records.

[**Create a payment event handler Server-side**](https://docs.stripe.com/checkout/fulfillment?ui=full-page#create-payment-event-handler)

To trigger fulfillment, create a webhook event handler to listen for payment events and trigger your `fulfill_checkout` function.

When someone pays you, it creates a `checkout.session.completed` event. Set up an endpoint on your server to accept, process, and confirm receipt of these events.

### Immediate versus delayed payment methods

Some payment methods aren’t [instant](https://docs.stripe.com/payments/payment-methods#payment-notification), such as [ACH direct debit](https://docs.stripe.com/payments/ach-direct-debit) and other bank transfers. This means, funds won’t be immediately available when Checkout completes. Delayed payment methods generate a [checkout.session.async\_payment\_succeeded](https://docs.stripe.com/api/events/types#event_types-checkout.session.async_payment_succeeded) event when payment succeeds later. The status of the object is in processing until the payment status either succeeds or fails.

#### Note

The webhook secret (`whsec_...`) shown in the code below comes from either the Stripe CLI or your webhook endpoint. You can use the Stripe CLI for local testing, and Stripe uses a webhook endpoint to send events to your handler when it’s running on a server. See the next section for more details.

Select a language

Ruby

Ruby

Python

PHP

Java

Node.js

Go

.NET

```
require 'sinatra'

# Use the secret provided by Stripe CLI for local testing
# or your webhook endpoint's secret.
endpoint_secret = 'whsec_...'

post '/webhook' do
  event = nil

  # Verify webhook signature and extract the event
  # See https://stripe.com/docs/webhooks#verify-events for more information.
  begin
    sig_header = request.env['HTTP_STRIPE_SIGNATURE']
    payload = request.body.read
    event = Stripe::Webhook.construct_event(payload, sig_header, endpoint_secret)
  rescue JSON::ParserError => e
    # Invalid payload
    return status 400
  rescue Stripe::SignatureVerificationError => e
    # Invalid signature
    return status 400
  end

  if event['type'] == 'checkout.session.completed' ||
  event['type'] == 'checkout.session.async_payment_succeeded'
    fulfill_checkout(event['data']['object']['id'])
  end

  status 200
end
```

You might also want to listen for and handle `checkout.session.async_payment_failed` events. For example, you can send an email to your customer when a delayed payment fails.

### Use Workflows to notify your team about payment failures

To notify your team about failed delayed payments without writing code, use [Workflows](https://docs.stripe.com/workflows) with the [Notify your team when a delayed Checkout payment fails](https://dashboard.stripe.com/workflows/create?workflow=eyJkZWVwX2xpbmtfdmVyc2lvbiI6MSwibmFtZSI6Ik5vdGlmeSB5b3VyIHRlYW0gd2hlbiBhIGRlbGF5ZWQgQ2hlY2tvdXQgcGF5bWVudCBmYWlscyIsImRlZmluaXRpb24iOiJDdDRDRXFzQ0NoRmxiV0ZwYkY5MFpXRnRYMjFsYldKbGNoQUJHcE1DQ2lwemRISnBjR1V1YzJWdVpGOXRaWEpqYUdGdWRGOXViM1JwWm1sallYUnBiMjVmWlcxaGFXeGZkaklTNUFFSzRRRUtCRzFsYlc4UzJBRWExUUZCSUdSbGJHRjVaV1FnUTJobFkydHZkWFFnY0dGNWJXVnVkQ0JtWVdsc1pXUXVJRkpsZG1sbGR5QjBhR1Z6WlNCa1pYUmhhV3h6SUdKbFptOXlaU0JtZFd4bWFXeHNhVzVuSUhSb1pTQnZjbVJsY2k0S1EyaGxZMnR2ZFhRZ1UyVnpjMmx2YmlCSlJEb2dKSHQ3SUhSeWFXZG5aWEl1YVdRZ2ZYMEtRM1Z6ZEc5dFpYSWdaVzFoYVd3NklDUjdleUIwY21sbloyVnlMbU4xYzNSdmJXVnlYMlJsZEdGcGJITXVaVzFoYVd3Z2ZYMEtRVzF2ZFc1ME9pQWtlM3NnZEhKcFoyZGxjaTVoYlc5MWJuUmZkRzkwWVd3Z2ZYMGFMZ2dDRWlvS0pXTm9aV05yYjNWMExuTmxjM05wYjI0dVlYTjVibU5mY0dGNWJXVnVkRjltWVdsc1pXUWFBUUVTRVRJd01qWXRNRGt0TXpBdVpXNWthWFpsIiwic3RyaXBlX2FwaV92ZXJzaW9uIjoiMjAyNi0wOS0zMC5lbmRpdmUifQ) template. It triggers when a delayed Checkout payment fails and emails your team the customer’s email, the amount, and the Checkout Session ID. Choose the team members to notify before publishing the workflow.

[**Test your event handler locally**](https://docs.stripe.com/checkout/fulfillment?ui=full-page#test-event-handler)

The quickest way to develop and test your webhook event handler is with the [Stripe CLI](https://docs.stripe.com/cli). If you don’t have the Stripe CLI, follow the [install guide](https://docs.stripe.com/cli/install) to get started.

When the Stripe CLI is installed, you can test your event handler locally. Run your server (for example, on `localhost:4242`), then run the [stripe listen](https://docs.stripe.com/cli/listen) command to have the Stripe CLI forward events to your local server:

Requires [Stripe CLI](https://docs.stripe.com/cli/upgrade) v1.51.0 or later.

Command Line

```
stripe listen --all-snapshot --forward-to localhost:4242/webhook

Ready! Your webhook signing secret is 'whsec_<REDACTED>' (^C to quit)
```

Add the webhook secret (`whsec_...`) to your event handling code, then test fulfillment by going through Checkout as a customer:

- Press the checkout button that takes you to Checkout, or visit your Payment Link
- Provide the following test data in Checkout:
  - Enter `4242 4242 4242 4242` as the card number
  - Enter any future date for card expiry
  - Enter any 3-digit number for CVV
  - Enter any billing postal code (`90210`)
- Press the **Pay** button

When the payment completes, verify the following:

- On your command line, where `stripe listen` is running, it shows a `checkout.session.completed` event forwarded to your local server.
- Your server logs show the expected output from your `fulfill_checkout` function.

[**Create a webhook endpoint**](https://docs.stripe.com/checkout/fulfillment?ui=full-page#create-webhook-endpoint)

After testing locally, get your webhook event handler up and running on your server. Next, [create a webhook endpoint](https://docs.stripe.com/webhooks#register-webhook) to send `checkout.session.completed` events to your server, then test the Checkout flow again.

[**Configure a landing page URL Recommended**](https://docs.stripe.com/checkout/fulfillment?ui=full-page#configure-landing-page-url)

Configure Checkout to send your customer to a page on your website after they complete Checkout. Include the `{CHECKOUT_SESSION_ID}` placeholder in your page’s URL, which is replaced with the Checkout Session ID when your customer completes the checkout process.

Full hosted page

Full embedded page

### Hosted Checkout

For a full hosted page, Checkout Sessions use the default [ui\_mode](https://docs.stripe.com/api/checkout/sessions/create#create_checkout_session-ui_mode) of `hosted_page`. Set the `success_url`.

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
  -d "line_items[0][price]={{PRICE_ID}}" \
  -d "line_items[0][quantity]=1" \
  -d mode=payment \
  --data-urlencode "success_url=https://example.com/after-checkout?session_id={CHECKOUT_SESSION_ID}"
```

When you have a webhook endpoint set up to listen for `checkout.session.completed` events and you set a `success_url`, Checkout waits up to 10 seconds for your server to respond to the webhook event delivery before redirecting your customer. If you use this approach, make sure your server responds to `checkout.session.completed` events as quickly as possible. If you’re using the Stripe CLI for local testing, Checkout redirects to the `success_url` immediately.

This behavior isn’t supported for webhook endpoints registered in an [organization](https://docs.stripe.com/get-started/account/orgs) account. Stripe doesn’t wait for organization webhook endpoints that listen to `checkout.session.completed` to respond when redirecting Checkout customers.

### Payment Links

Payment Links use a full hosted page. For Payment Links you create with the API, set the [after\_completion.redirect.url](https://docs.stripe.com/api/payment-link/create#create_payment_link-after_completion-redirect-url).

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
curl https://api.stripe.com/v1/payment_links \
  -u "sk_test_...:" \
  -d "line_items[0][price]={{PRICE_ID}}" \
  -d "line_items[0][quantity]=1" \
  -d "after_completion[type]=redirect" \
  --data-urlencode "after_completion[redirect][url]=https://example.com/after-checkout?session_id={CHECKOUT_SESSION_ID}"
```

For Payment Links you [create in the Dashboard](https://dashboard.stripe.com/payment-links/create):

1. Go to the **After Payment** tab.
2. Select **Don’t show confirmation page**.
3. Provide the URL to your landing page that includes the `{CHECKOUT_SESSION_ID}` placeholder (for example, `https://example.com/after-checkout?session_id={CHECKOUT_SESSION_ID}`)

[**Trigger fulfillment on your landing page Recommended**](https://docs.stripe.com/checkout/fulfillment?ui=full-page#trigger-fulfillment-on-landing-page)

[Listening to webhooks](https://docs.stripe.com/checkout/fulfillment?ui=full-page#create-payment-event-handler) is required to make sure you always trigger fulfillment for every payment, but webhooks can sometimes be delayed. To optimize your payment flow and guarantee immediate fulfillment when your customer is present, trigger fulfillment from your landing page as well.

Use the Checkout Session ID from the URL you specified in the previous step to do the following:

1. When your server receives a request for your Checkout landing page, extract the Checkout Session ID from the URL.
2. Run your `fulfill_checkout` function with the ID provided.
3. Render the page after the fulfillment attempt is complete.

When you render your landing page you can display the following:

- Details from the fulfillment process.
- Links or information about services the customer now has access to.
- Shipping or logistical details for physical goods.

#### Webhooks are required

You can’t rely on triggering fulfillment only from your Checkout landing page, because your customers aren’t guaranteed to visit that page. For example, someone can pay successfully in Checkout and then lose their connection to the internet before your landing page loads.

[Set up a webhook event handler](https://docs.stripe.com/checkout/fulfillment?ui=full-page#create-payment-event-handler) so Stripe can send payment events directly to your server, bypassing the client entirely. Webhooks provide the most reliable way to confirm when you get paid. If webhook event delivery fails, Stripe [retries multiple times](https://docs.stripe.com/webhooks#automatic-retries).

On this page

[Automatic fulfillment](https://docs.stripe.com/checkout/fulfillment?ui=full-page#automatic-fulfillment "Automatic fulfillment")

[Create a fulfillment function](https://docs.stripe.com/checkout/fulfillment?ui=full-page#create-fulfillment-function "Create a fulfillment function")

[Create a payment event handler](https://docs.stripe.com/checkout/fulfillment?ui=full-page#create-payment-event-handler "Create a payment event handler")

[Immediate versus delayed payment methods](https://docs.stripe.com/checkout/fulfillment?ui=full-page#immediate-versus-delayed-payment-methods "Immediate versus delayed payment methods")

[Use Workflows to notify your team about payment failures](https://docs.stripe.com/checkout/fulfillment?ui=full-page#notify-team-payment-failures "Use Workflows to notify your team about payment failures")

[Test your event handler locally](https://docs.stripe.com/checkout/fulfillment?ui=full-page#test-event-handler "Test your event handler locally")

[Create a webhook endpoint](https://docs.stripe.com/checkout/fulfillment?ui=full-page#create-webhook-endpoint "Create a webhook endpoint")

[Configure a landing page URL](https://docs.stripe.com/checkout/fulfillment?ui=full-page#configure-landing-page-url "Configure a landing page URL")

[Hosted Checkout](https://docs.stripe.com/checkout/fulfillment?ui=full-page#redirect-hosted-checkout "Hosted Checkout")

[Payment Links](https://docs.stripe.com/checkout/fulfillment?ui=full-page#payment-links "Payment Links")

[Trigger fulfillment on your landing page](https://docs.stripe.com/checkout/fulfillment?ui=full-page#trigger-fulfillment-on-landing-page "Trigger fulfillment on your landing page")

StripeM-Inner