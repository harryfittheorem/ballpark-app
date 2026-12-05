Source: https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted
Title: Build a subscriptions integration with Checkout | Stripe Documentation
Fetched: 2026-12-04T19:12:46.187Z

[Skip to content](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#main-content)

Build a subscriptions integration

[Create account](https://dashboard.stripe.com/register/billing) or [Sign in](https://dashboard.stripe.com/login?redirect=https%3A%2F%2Fdocs.stripe.com%2Fpayments%2Fcheckout%2Fbuild-subscriptions)

[The Stripe Docs logo](https://docs.stripe.com/)

Search `/`Ask AI

[Create account](https://dashboard.stripe.com/register/billing) [Sign in](https://dashboard.stripe.com/login?redirect=https%3A%2F%2Fdocs.stripe.com%2Fpayments%2Fcheckout%2Fbuild-subscriptions)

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

Build a subscriptions integration

[Use Trial Offers with Checkout](https://docs.stripe.com/payments/checkout/trial-offers)

[Configure free trials for Checkout](https://docs.stripe.com/payments/checkout/free-trials)

[Limit customers to one subscription](https://docs.stripe.com/payments/checkout/limit-subscriptions)

[Set billing cycle date](https://docs.stripe.com/payments/checkout/billing-cycle)

[Manage payment methods](https://docs.stripe.com/payments/checkout/payment-methods)

[Let customers pay in their local currency](https://docs.stripe.com/payments/checkout/localize-prices)

[Add discounts, upsells, and optional items](https://docs.stripe.com/payments/checkout/promotions)

[Set up future payments](https://docs.stripe.com/payments/checkout/save-and-reuse)

[Save payment details during payment](https://docs.stripe.com/payments/checkout/save-during-payment)

[Manually approve payments on your server](https://docs.stripe.com/payments/custom/manual-approval)

[After the payment](https://docs.stripe.com/payments/checkout/after-the-payment)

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

# Build a subscriptions integration withCheckout

## Create and manage subscriptions to accept recurring payments with Checkout.

Ask about this page

Copy for LLM

View as Markdown

Set up agent

#### Private preview

Need item-level paid introductory pricing? Eligible integrations can [use Trial Offers with Checkout](https://docs.stripe.com/payments/checkout/trial-offers).

Full hosted page

Full embedded page

Embedded form

Elements

![Checkout subscription page](https://b.stripecdn.com/docs-statics-srv/assets/checkout-subs-preview.d409ee79bf1f3280b9dfd3968b314c21.png)

### Integration effort

Low code

### UI customization

Limited customization

### Integration type

Use prebuilt hosted pages to collect payments and manage your [subscriptions](https://docs.stripe.com/billing/subscriptions/creating).

[Try it out](https://checkout.stripe.dev/)

Build a [subscription](https://docs.stripe.com/billing/subscriptions/creating) flow using [Stripe Checkout](https://docs.stripe.com/payments/checkout) to sell fixed-price subscriptions.

- **Pricing**: Model your business by building a product catalog.
- **Signup and payment**: Add a checkout button that creates a Checkout Session and redirects customers to a Stripe-hosted payment page, and add a success page to your site. Stripe displays the payment form, collects payment details, and creates the customer and subscription.
- **Lifecycle and access**: Listen for subscription events and provision access to your service.
- **Customer management**: Set up the Stripe-hosted customer portal and add a button that sends customers to the portal to manage their subscription.
- **Testing**: Test payment methods and monitor subscription change events.

You also learn how to use [flexible billing mode](https://docs.stripe.com/billing/subscriptions/billing-mode) to access additional billing behavior and features.

After you complete the integration, you can extend it with features such as [taxes](https://docs.stripe.com/payments/checkout/taxes), [discounts](https://docs.stripe.com/billing/subscriptions/coupons#using-coupons-in-checkout), and [free trial periods](https://docs.stripe.com/billing/subscriptions/trials/free-trials).

[**Set up Stripe**](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#set-up-stripe)

Install the Stripe client of your choice:

Command Line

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
# Available as a gem
sudo gem install stripe
```

Gemfile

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
# If you use bundler, you can add this line to your Gemfile
gem 'stripe'
```

Optionally, install the Stripe CLI. The CLI provides [webhook](https://docs.stripe.com/webhooks#test-webhook) testing, and you can run it to create your products and prices.

Install the Stripe CLI using the installation script for your operating system. Script installations enable [automatic updates](https://docs.stripe.com/cli/upgrade) by default.

On macOS or Linux:

Command Line

```
curl -fsSL https://cli.stripe.com/install.sh | sh
```

On Windows, run the following command in PowerShell:

```
irm https://cli.stripe.com/install.ps1 | iex
```

After installation, open a new terminal and log in to your Stripe account:

Command Line

```
stripe login
```

After you install the CLI, you can also install [agent tooling](https://docs.stripe.com/cli/agent/setup), or set up [autocompletion](https://docs.stripe.com/cli/completion).

#### Note

For more installation options for Windows, macOS, Linux, and Docker, see the [Stripe CLI readme](https://github.com/stripe/stripe-cli#installation) on GitHub.

[**Create the pricing model Dashboard or Stripe CLI**](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#create-pricing-model)

[Recurring pricing models](https://docs.stripe.com/products-prices/pricing-models) represent the products or services you sell, how much they cost, what currency you accept for payments, and the service period for subscriptions. To build the pricing model, create [products](https://docs.stripe.com/api/products) (what you sell) and [prices](https://docs.stripe.com/api/prices) (how much and how often to charge for your products).

This example uses flat-rate pricing with two different service-level options: Basic and Premium. For each service-level option, you need to create a product and a recurring price. To add a one-time charge for something like a setup fee, create a third product with a one-time price.

Each product bills at monthly intervals. The price for the Basic product is 5 USD. The price for the Premium product is 15 USD. See the [flat rate pricing](https://docs.stripe.com/subscriptions/pricing-models/flat-rate-pricing) guide for an example with three tiers.

Dashboard

API

Go to the [Add a product](https://dashboard.stripe.com/test/products/create) page and create two products. Add one price for each product, each with a monthly recurring billing period:

- Premium product: Premium service with extra features

  - Price: Flat rate \| 15 USD
- Basic product: Basic service with minimum features

  - Price: Flat rate \| 5 USD

After you create the prices, record the price IDs so you can use them in other steps. Price IDs look like this: `price_G0FvDp6vZvdwRZ`.

When you’re ready, use the **Copy to live mode** button at the top right of the page to clone your product from [a sandbox to live mode](https://docs.stripe.com/keys#test-live-modes).

If you offer multiple billing periods, use Checkout to [upsell](https://docs.stripe.com/payments/checkout/upsells) customers on longer billing periods and collect more revenue upfront.

For other pricing models, see [Billing examples](https://docs.stripe.com/products-prices/pricing-models).

[**OptionalCollect taxes Server**](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#collect-taxes)

If your business collects sales tax, VAT, or GST, set `automatic_tax[enabled]=true` in the request that creates the Checkout Session in the next step. This enables [Stripe Tax](https://docs.stripe.com/tax) to calculate tax.

To configure your head office address, product tax codes, price tax behavior, and registrations, see [Collect taxes for recurring payments](https://docs.stripe.com/billing/taxes/collect-taxes).

Stripe only calculates tax in jurisdictions where you have an active [tax registration](https://docs.stripe.com/tax/registering). Without a registration in the customer’s location, the calculation returns zero tax. To learn more, see [Understand zero tax amounts](https://docs.stripe.com/tax/zero-tax).

[**Create a Checkout Session Client and server**](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#create-session)

Add a checkout button to your website that calls a server-side endpoint to create a Checkout Session.

index.html

[View full sample](https://github.com/stripe-samples/checkout-single-subscription/blob/master/client/index.html "View full sample on GitHub")

```
<html>
  <head>
    <title>Checkout</title>
  </head>
  <body>
    <form action="/create-checkout-session" method="POST">
      <!-- Note: If using PHP set the action to /create-checkout-session.php -->

      <input type="hidden" name="priceId" value="{{PRICE_ID}}" />
      <button type="submit">Checkout</button>
    </form>
  </body>
</html>
```

On the back end of your application, define an endpoint that [creates the session](https://docs.stripe.com/api/checkout/sessions/create) for your front end to call. You need these values:

- The price ID of the subscription the customer is signing up for (your front end passes this value)
- Your `success_url`, which is a page on your website that Checkout returns your customer to after they complete the payment

You can optionally:

- Configure a [billing cycle anchor](https://docs.stripe.com/billing/subscriptions/billing-cycle) to your subscription in this call.
- Use [custom text](https://docs.stripe.com/payments/checkout/custom-components?platform=web&payment-ui=stripe-hosted#customize-text) to include your subscription and cancellation terms, and a link to where your customers can update or cancel their subscription. We recommend configuring [email reminders and notifications](https://docs.stripe.com/invoicing/send-email#email-configuration) for your subscribers.

If you created a one-time price in [step 2](https://docs.stripe.com/billing/subscriptions/build-subscriptions#create-pricing-model), pass that price ID as well. After creating a Checkout Session, redirect your customer to the [URL](https://docs.stripe.com/api/checkout/sessions/object#checkout_session_object-url) returned in the response.

You can enable more accurate and predictable subscription behavior when you create a Checkout Session by setting the [billing mode](https://docs.stripe.com/billing/subscriptions/billing-mode) type to `flexible`. You must use the [Stripe API version 2025-06-30.basil](https://docs.stripe.com/upgrades) or later.

#### Note

You can use [lookup\_keys](https://docs.stripe.com/products-prices/manage-prices#lookup-keys) to fetch prices rather than price IDs. For an example, see the [sample application](https://github.com/stripe-samples/subscription-use-cases/tree/main/fixed-price-subscriptions).

server.rb

Select a language

Ruby

Ruby

Python

PHP

Java

Node.js

Go

.NET

[View full sample](https://github.com/stripe-samples/checkout-single-subscription/blob/master/server/ruby/server.rb "View full sample on GitHub")

```
# Don't put any keys in code. See https://docs.stripe.com/keys-best-practices.
# Find your keys at https://dashboard.stripe.com/apikeys.
client = Stripe::StripeClient.new('sk_test_...')

# The price ID passed from the front end.
#   price_id = params['priceId']
price_id = '{{PRICE_ID}}'

session = client.v1.checkout.sessions.create

({
  success_url

: 'https://example.com/success.html?session_id={CHECKOUT_SESSION_ID}',
  mode

: 'subscription',
  line_items

: [{\
    # For usage-based billing, don't pass quantity\
    quantity\
\
: 1,\
    price\
\
: price_id\
  }],
  subscription_data

: {
    billing_mode

: { type

: 'flexible' }
  }
})

# Redirect to the URL returned on the session
#   redirect session.url, 303
```

This example customizes the `success_url` by appending the session ID. Learn more about [customizing your success page](https://docs.stripe.com/payments/checkout/custom-success-page).

From your [Dashboard](https://dashboard.stripe.com/settings/payment_methods), enable the payment methods you want to accept from your customers. Checkout supports [several payment methods](https://docs.stripe.com/payments/payment-methods/payment-method-support#product-support).

[**Provision and monitor subscriptions Server**](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#provision-and-monitor)

After the subscription signup succeeds, the customer returns to your website at the `success_url`, which initiates a `checkout.session.completed`[webhook](https://docs.stripe.com/webhooks). When you receive a `checkout.session.completed` event, use [entitlements](https://docs.stripe.com/billing/entitlements) to provision the subscription. Continue to provision each month (if billing monthly) as you receive `invoice.paid` events. If you receive an `invoice.payment_failed` event, notify your customer and send them to the customer portal to update their payment method.

To determine the next step for your system’s logic, check the event type and parse the payload of each [event object](https://docs.stripe.com/api/events/object), such as `invoice.paid`. Store the IDs of the `Subscription` and `Customer` or `Account` objects in your database for verification.

For testing purposes, you can monitor events in the [Events tab](https://dashboard.stripe.com/workbench/events) of [Workbench](https://docs.stripe.com/workbench). For production, set up a webhook endpoint and subscribe to appropriate event types. If you don’t know your `STRIPE_WEBHOOK_SECRET` key, go to the destination details view of the [Webhooks tab](https://dashboard.stripe.com/workbench/webhooks) in Workbench to view it.

server.rb

Select a language

Ruby

Ruby

Python

PHP

Java

Node.js

Go

.NET

[View full sample](https://github.com/stripe-samples/checkout-single-subscription/blob/master/server/ruby/server.rb "View full sample on GitHub")

```
# Don't put any keys in code. See https://docs.stripe.com/keys-best-practices.
# Find your keys at https://dashboard.stripe.com/apikeys.
client = Stripe::StripeClient.new('sk_test_...')

post '/webhook' do
  webhook_secret = '{{STRIPE_WEBHOOK_SECRET}}'
  payload = request.body.read
  if !webhook_secret.empty?
    # Retrieve the event by verifying the signature using the raw body and secret if webhook signing is configured.
    sig_header = request.env['HTTP_STRIPE_SIGNATURE']
    event = nil

    begin
      event = Stripe::Webhook.construct_event(
        payload, sig_header, webhook_secret
      )
    rescue JSON::ParserError => e
      # Invalid payload
      status 400
      return
    rescue Stripe::SignatureVerificationError => e
      # Invalid signature
      puts '⚠️  Webhook signature verification failed.'
      status 400
      return
    end
  else
    data = JSON.parse(payload, symbolize_names: true)
    event = Stripe::Event.construct_from(data)
  end
  # Get the type of webhook event sent
  event_type = event['type']
  data = event['data']
  data_object = data['object']

  case event_type
  when 'checkout.session.completed'
    # Payment is successful and the subscription is created.
    # Provision the subscription and save the customer ID to your database.
  when 'invoice.paid'
    # Continue to provision the subscription as payments continue to be made.
    # Store the status in your database and check when a customer accesses your service.
    # This approach helps you avoid hitting rate limits.
  when 'invoice.payment_failed'
    # The payment failed or the customer doesn't have a valid payment method.
    # The subscription becomes past_due. Notify your customer and send them to the
    # customer portal to update their payment information.
  else
    puts "Unhandled event type: #{event.type}"
  end

  status 200
end
```

The minimum event types to monitor:

| Event name | Description |
| --- | --- |
| `checkout.session.completed` | Sent when a customer successfully completes the Checkout Session, informing you of a new purchase. |
| `invoice.paid` | Sent each billing period when a payment succeeds. |
| `invoice.payment_failed` | Sent each billing period if there’s an issue with your customer’s payment method. |

For even more events to monitor, see [Subscription webhooks](https://docs.stripe.com/billing/subscriptions/webhooks).

[**Configure the customer portal Dashboard**](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#configure-portal)

The [customer portal](https://docs.stripe.com/customer-management) lets your customers directly manage their existing subscriptions and invoices.

Use the [Dashboard](https://dashboard.stripe.com/test/settings/billing/portal) to configure the portal. At a minimum, make sure to [configure the portal](https://docs.stripe.com/customer-management) so that customers can update their payment methods.

[**Create a portal session Server**](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#create-portal-session)

Define an endpoint that [creates the customer portal session](https://docs.stripe.com/api/customer_portal/sessions/create) for your front end to call. Include the ID of the customer created by the Checkout Session that you saved while processing the `checkout.session.completed` webhook. You can also set a default redirect link for the portal in the Dashboard.

Pass an optional `return_url` value for the page on your site to redirect your customer to after they finish managing their subscription:

Accounts v2

Customers v1

server.rb

Select a language

Ruby

Ruby

Python

PHP

Java

Node.js

Go

.NET

[View full sample](https://github.com/stripe-samples/checkout-single-subscription/blob/master/server/ruby/server.rb "View full sample on GitHub")

```
# Don't put any keys in code. See https://docs.stripe.com/keys-best-practices.
# Find your keys at https://dashboard.stripe.com/apikeys.
client = Stripe::StripeClient.new('sk_test_...')

# This is the URL that users are redirected to after they're done
# managing their billing.
return_url = '{{DOMAIN_URL}}'
customer_account_id = '{{CUSTOMER_ACCOUNT_ID}}'

session = client.v1.billing_portal.sessions.create

({
  customer_account

: customer_account_id,
  return_url

: return_url

,
})

# Redirect to the URL for the session
#   redirect session.url, 303
```

[**Send customers to the customer portal Client**](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#send-to-portal)

On your front end, add a button to the page at the `success_url` that provides a link to the customer portal:

success.html

[View full sample](https://github.com/stripe-samples/checkout-single-subscription/blob/master/client/success.html "View full sample on GitHub")

```
<html>
  <head>
    <title>Manage Billing</title>
  </head>
  <body>
    <form action="/customer-portal" method="POST">
      <!-- Note: If using PHP set the action to /customer-portal.php -->
      <button type="submit">Manage Billing</button>
    </form>
  </body>
</html>
```

After exiting the customer portal, the customer returns to your website at the `return_url`. Continue to [monitor events](https://docs.stripe.com/billing/subscriptions/webhooks) to track the status of the customer’s subscription.

If you configure the customer portal to allow actions such as canceling a subscription, [monitor additional events](https://docs.stripe.com/customer-management/integrate-customer-portal#webhooks).

[**Test your integration**](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#test)

### Test payment methods

Use the following table to test different payment methods and scenarios.

| Payment method | Scenario | How to test |
| --- | --- | --- |
| BECS Direct Debit | Your customer successfully pays with BECS Direct Debit. | Fill out the form using the account number `900123456` and BSB `000000`. The confirmed PaymentIntent initially transitions to `processing`, then transitions to the `succeeded` status three minutes later. |
| BECS Direct Debit | Your customer’s payment fails with an `account_closed` error code. | Fill out the form using the account number `111111113` and BSB `000000`. |
| Credit card | The card payment succeeds and doesn’t require authentication. | Fill out the credit card form using the credit card number `4242 4242 4242 4242` with any expiration, CVC, and postal code. |
| Credit card | The card payment requires [authentication](https://docs.stripe.com/strong-customer-authentication). | Fill out the credit card form using the credit card number `4000 0025 0000 3155` with any expiration, CVC, and postal code. |
| Credit card | The card is declined with a decline code like `insufficient_funds`. | Fill out the credit card form using the credit card number `4000 0000 0000 9995` with any expiration, CVC, and postal code. |
| SEPA Direct Debit | Your customer successfully pays with SEPA Direct Debit. | Fill out the form using the account number `AT321904300235473204`. The confirmed PaymentIntent initially transitions to processing, then transitions to the succeeded status three minutes later. |
| SEPA Direct Debit | Your customer’s PaymentIntent status transitions from `processing` to `requires_payment_method`. | Fill out the form using the account number `AT861904300235473202`. |

### Monitor events

Set up webhooks to listen to subscription change events, such as upgrades and cancellations. You can view [subscription webhook events](https://docs.stripe.com/billing/subscriptions/webhooks) in the [Dashboard](https://dashboard.stripe.com/test/events) or with the [Stripe CLI](https://docs.stripe.com/webhooks#test-webhook).

Learn more about [testing your Billing integration](https://docs.stripe.com/billing/testing).

## See also

- [Offer customers a free trial period](https://docs.stripe.com/billing/subscriptions/trials/free-trials)
- [Apply discounts](https://docs.stripe.com/billing/subscriptions/coupons#using-coupons-in-checkout)
- [Manage prorations](https://docs.stripe.com/billing/subscriptions/prorations)
- [Integrate entitlements to manage access to your product’s features](https://docs.stripe.com/billing/entitlements)

On this page

[Set up Stripe](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#set-up-stripe "Set up Stripe")

[Create the pricing model](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#create-pricing-model "Create the pricing model")

[Collect taxesOptional](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#collect-taxes "Collect taxes")

[Create a Checkout Session](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#create-session "Create a Checkout Session")

[Provision and monitor subscriptions](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#provision-and-monitor "Provision and monitor subscriptions")

[Configure the customer portal](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#configure-portal "Configure the customer portal")

[Create a portal session](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#create-portal-session "Create a portal session")

[Send customers to the customer portal](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#send-to-portal "Send customers to the customer portal")

[Test your integration](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#test "Test your integration")

[Test payment methods](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#test-payment-methods "Test payment methods")

[Monitor events](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#monitor-events "Monitor events")

[See also](https://docs.stripe.com/payments/checkout/build-subscriptions?payment-ui=stripe-hosted&platform=web&ui=stripe-hosted#see-also "See also")

StripeM-Inner