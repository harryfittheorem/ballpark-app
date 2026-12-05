Source: https://docs.stripe.com/payments/save-and-reuse
Title: Save a customer's payment method without making a payment | Stripe Documentation
Fetched: 2026-12-04T19:12:48.256Z

[Skip to content](https://docs.stripe.com/payments/save-and-reuse#main-content)

Save a payment method without charging it

[Create account](https://dashboard.stripe.com/register) or [Sign in](https://dashboard.stripe.com/login?redirect=https%3A%2F%2Fdocs.stripe.com%2Fpayments%2Fsave-and-reuse)

[The Stripe Docs logo](https://docs.stripe.com/)

Search `/`Ask AI

[Create account](https://dashboard.stripe.com/register) [Sign in](https://dashboard.stripe.com/login?redirect=https%3A%2F%2Fdocs.stripe.com%2Fpayments%2Fsave-and-reuse)

APIs & SDKsHelp

[Overview](https://docs.stripe.com/payments) [Accept a payment](https://docs.stripe.com/payments/accept-a-payment)

Online payments

[Overview](https://docs.stripe.com/payments/online-payments) [Find your use case](https://docs.stripe.com/payments/use-cases/get-started)

[Use Payment Links](https://docs.stripe.com/payment-links)

[Build a payments page](https://docs.stripe.com/payments/checkout)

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

[Quickstart](https://docs.stripe.com/payments/quickstart-payment-intents)

[Stripe Elements](https://docs.stripe.com/payments/elements)

[Compare Checkout Sessions and PaymentIntents](https://docs.stripe.com/payments/checkout-sessions-and-payment-intents-comparison)

[Design an advanced integration](https://docs.stripe.com/payments/payment-element/design-an-integration)

[Customize look and feel](https://docs.stripe.com/elements/appearance-api)

[Manage payment methods](https://docs.stripe.com/payments/advanced/payment-methods/manage)

[Collect additional information](https://docs.stripe.com/payments/advanced/collect-additional-info)

[Build a subscriptions integration](https://docs.stripe.com/payments/advanced/build-subscriptions)

[Dynamic updates](https://docs.stripe.com/payments/advanced/dynamic-updates)

[Collect taxes on your payments](https://docs.stripe.com/payments/advanced/tax)

[Let customers pay in their local currency](https://docs.stripe.com/payments/custom/localize-prices)

[Save and retrieve customer payment methods](https://docs.stripe.com/payments/save-customer-payment-methods)

[Save a payment method while charging it](https://docs.stripe.com/payments/advanced/save-during-payment)

Save a payment method without charging it

[Authorize and capture a payment separately](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method)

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

# Save a customer's payment method without making apayment

## Learn how to save a payment method and charge it later.

Ask about this page

Copy for LLM

View as Markdown

Set up agent

The [Setup Intents API](https://docs.stripe.com/api/setup_intents) lets you save a customer’s payment details without an initial payment. This is helpful if you want to onboard customers now, set them up for payments, and charge them in the future—when they’re offline.

The Setup Intents API authenticates the payment method when required. You can use the [Off-Session Payments API](https://docs.stripe.com/payments/off-session-payments/integrate-with-off-session-payments) to charge it later when the customer isn’t present. A later payment might still require customer authentication.

Use this integration to set up recurring payments or to create one-time payments with a final amount determined later, often after the customer receives your service.

#### Card-present transactions

Card-present transactions, such as collecting card details through Stripe Terminal, use a different process for saving the payment method. For details, see [the Terminal documentation](https://docs.stripe.com/terminal/features/saving-payment-details/save-directly).

## Compliance

You’re responsible for your compliance with all applicable laws, regulations, and network rules when saving a customer’s payment details.These requirements generally apply if you want to save your customer’s payment method for future use, such as displaying a customer’s payment method to them in the checkout flow for a future purchase or charging them when they’re not actively using your website or app.Add terms to your website or app that state how you plan to save payment method details and allow customers to opt in.

When you save a payment method, you can only use it for the specific usage you’ve included in your terms.To charge a payment method when a customer is offline and save it as an option for future purchases, make sure that you explicitly collect consent from the customer for this specific use. For example, include a “Save my payment method for future use” checkbox to collect consent.

To charge them when they’re offline, make sure your terms include the following:

- The customer’s agreement to your initiating a payment or a series of payments on their behalf for specified transactions.
- The anticipated timing and frequency of payments (for example, if the charges are for scheduled installments, subscription payments, or unscheduled top-ups).
- How you determine the payment amount.
- Your cancellation policy, if the payment method is for a subscription service.

Make sure you keep a record of your customer’s written agreement to these terms.

#### Note

If you need to use manual server-side confirmation or your integration requires presenting payment methods separately, see our [alternative guide](https://docs.stripe.com/payments/save-and-reuse-cards-only).

[**Set up Stripe Server-side**](https://docs.stripe.com/payments/save-and-reuse#set-up-stripe)

First, [create a Stripe account](https://dashboard.stripe.com/register) or [sign in](https://dashboard.stripe.com/login).

Use our official libraries to access the Stripe API from your application:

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

[**Enable payment methods**](https://docs.stripe.com/payments/save-and-reuse#enable-payment-methods)

View your [payment methods settings](https://dashboard.stripe.com/settings/payment_methods) and enable the payment methods you want to support. You need at least one payment method enabled to create a [SetupIntent](https://docs.stripe.com/api/setup_intents).

By default, Stripe enables cards and other prevalent payment methods that can help you reach more customers, but we recommend turning on additional payment methods that are relevant for your business and customers. See [Payment method support](https://docs.stripe.com/payments/payment-methods/payment-method-support) for product and payment method support, and our [pricing page](https://stripe.com/pricing/local-payment-methods) for fees.

[**Create a Customer Server-side**](https://docs.stripe.com/payments/save-and-reuse#create-customer)

To set up a payment method for future payments, you must attach it to an object that represents your customer. When your customer creates an account or has their first transaction with your business, create either a customer-configured [Account](https://docs.stripe.com/api/v2/core/accounts/create) object with the Accounts v2 API or a [Customer](https://docs.stripe.com/api/customers/create) object with the Customers API.

#### Use the Accounts v2 API to represent customers

The Accounts v2 API is generally available for Connect users, and in public preview for other Stripe users. If you’re part of the Accounts v2 preview, you need to specify a [preview version](https://docs.stripe.com/api-v2-overview#sdk-and-api-versioning) in your code.

To join the Accounts v2 preview, go to [Account previews and features](https://dashboard.stripe.com/settings/previews) in your Dashboard and enable **Reusable payment methods for Global Payouts**.

For most use cases, we recommend [modeling your customers as customer-configured Account objects](https://docs.stripe.com/accounts-v2/use-accounts-as-customers) instead of using [Customer](https://docs.stripe.com/api/customers) objects.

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
curl -X POST https://api.stripe.com/v1/customers \
  -u "sk_test_...:"
```

[**Create a SetupIntent Server-side**](https://docs.stripe.com/payments/save-and-reuse#create-intent)

#### Note

If you want to render the Payment Element without first creating a SetupIntent, see [Collect payment details before creating an Intent](https://docs.stripe.com/payments/accept-a-payment-deferred?type=setup).

A [SetupIntent](https://docs.stripe.com/api/setup_intents) is an object that represents your intent to set up a customer’s payment method for future payments. The payment methods shown to customers during the checkout process are also included on the `SetupIntent`. You can let Stripe automatically pull payment methods from your Dashboard settings or you can list them manually.

Unless your integration requires a code-based option for offering payment methods, Stripe recommends the automated option. This is because Stripe evaluates the currency, payment method restrictions, and other parameters to determine the list of supported payment methods. Payment methods that increase conversion and that are most relevant to the currency and customer’s location are prioritized. Lower priority payment methods are hidden beneath an overflow menu.

Manage payment methods from the Dashboard

Manually list payment methods

Some payment methods can’t be saved for future payments, and customers don’t see them as options when setting up future payments. For more details about managing payment methods, see [Payment method integration options](https://docs.stripe.com/payments/payment-methods/integration-options).

You can optionally create a SetupIntent with `automatic_payment_methods` enabled, and the SetupIntent is created using the payment methods you configured in the Dashboard. Specifying the `automatic_payment_methods` parameter is optional because Stripe enables its functionality by default in the latest version of the API.

You can manage payment methods from the [Dashboard](https://dashboard.stripe.com/settings/payment_methods). Stripe handles the return of eligible payment methods based on factors such as the transaction’s amount, currency, and payment flow.

Accounts v2

Customers v1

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
curl https://api.stripe.com/v1/setup_intents \
  -u "sk_test_...:" \
  -d "customer_account={{CUSTOMER_ACCOUNT_ID}}" \
  -d "automatic_payment_methods[enabled]=true"
```

### Retrieve the client secret

The SetupIntent includes a [client secret](https://docs.stripe.com/api/setup_intents/object#setup_intent_object-client_secret) that the client side uses to securely complete the setup process. You can use different approaches to pass the client secret to the client side.

Single-page application

Server-side rendering

Retrieve the client secret from an endpoint on your server, using the browser’s `fetch` function. This approach is best if your client side is a single-page application, particularly one built with a modern front-end framework like React. Create the server endpoint that serves the client secret:

main.rb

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
get '/secret' do
  intent = # ... Create or retrieve the SetupIntent
  {client_secret: intent.client_secret}.to_json
end
```

And then fetch the client secret with JavaScript on the client side:

```
(async () => {
  const response = await fetch('/secret');
  const {client_secret: clientSecret} = await response.json();
  // Render the form using the clientSecret
})();
```

#### Using Radar

When saving a customer’s payment method without an initial payment, [Radar](https://docs.stripe.com/radar) doesn’t act on the SetupIntent by default. If you want to activate this as the default, go to the [Radar settings](https://dashboard.stripe.com/settings/radar) and enable **Use Radar on payment methods saved for future use**.

[**Collect payment details Client-side**](https://docs.stripe.com/payments/save-and-reuse#collect-payment-details)

You’re ready to collect payment details on the client with the [Payment Element](https://docs.stripe.com/payments/payment-element). The Payment Element is a prebuilt UI component that simplifies collecting payment details for a variety of payment methods.

The Payment Element contains an iframe that securely sends payment information to Stripe over an HTTPS connection. The checkout page address must start with `https://` rather than `http://` for your integration to work. You can test your integration without doing so, but remember to [enable HTTPS](https://docs.stripe.com/security/guide#tls) when you’re ready to accept live payments.

HTML + JS

React

### Set up Stripe.js

The Payment Element is automatically available as a feature of Stripe.js. Include the Stripe.js script on your checkout page by adding it to the `head` of your HTML file. Always load Stripe.js directly from js.stripe.com to remain PCI compliant. Don’t include the script in a bundle or host a copy of it yourself.

checkout.html

```
<head>
  <title>Checkout</title>
  <script src="https://js.stripe.com/endive/stripe.js"></script>
</head>
```

Create an instance of Stripe with the following JavaScript on your checkout page:

checkout.js

```
// Set your publishable key: remember to change this to your live publishable key in production
// See your keys here: https://dashboard.stripe.com/apikeys
const stripe = Stripe('pk_test_...');
```

### Add the Payment Element to your payment setup page

The Payment Element needs a place to live on your payment setup page. Create an empty DOM node (container) with a unique ID in your payment form:

checkout.html

```
<form id="payment-form">
  <div id="payment-element">
    <!-- Elements will create form elements here -->
  </div>
  <button id="submit">Submit</button>
  <div id="error-message">
    <!-- Display error message to your customers here -->
  </div>
</form>
```

When the previous form loads, create an instance of the Payment Element and mount it to the container DOM node. Pass the [client secret](https://docs.stripe.com/api/setup_intents/object#setup_intent_object-client_secret) from the previous step into `options` when you create the [Elements](https://docs.stripe.com/js/elements_object/create) instance:

checkout.js

```
const options = {
  clientSecret: '{{CLIENT_SECRET}}',
  // Fully customizable with appearance API.
  appearance: {/*...*/},
};

// Set up Stripe.js and Elements using the SetupIntent's client secret
const elements = stripe.elements(options);

// Create and mount the Payment Element
const paymentElementOptions = { layout: 'accordion'};
const paymentElement = elements.create('payment', paymentElementOptions);
paymentElement.mount('#payment-element');
```

The Payment Element renders a dynamic form that allows your customer to pick a payment method. For each payment method, the form automatically asks the customer to fill in all necessary payment details.

### Customize appearance

Customize the Payment Element to match the design of your site by passing the [appearance object](https://docs.stripe.com/js/elements_object/create#stripe_elements-options-appearance) into `options` when creating the `elements` instance. Stripe Elements is a collection of drop-in UI components. To further customize your form or collect different customer information, browse the [Elements docs](https://docs.stripe.com/payments/elements).

### Request Apple Pay merchant token

If you accept Apple Pay payments, we recommend configuring the `applePay` [option](https://docs.stripe.com/js/elements_object/create_payment_element#payment_element_create-options-applePay) to modify what’s displayed in the Apple Pay interface.By doing this, Apple Pay’s [merchant tokens](https://docs.stripe.com/apple-pay/merchant-tokens?pay-element=web-pe) are used.The following example shows a configuration for a payment that begins on January 5, 2030. This information will be reflected in the Apple Pay interface.

checkout.js

```
const paymentElement = elements.create('payment', {
  applePay: {
    deferredPaymentRequest: {
      paymentDescription: 'My deferred payment',
      managementURL: 'https://example.com/billing',
      deferredBilling: {
        amount: 2500,
        label: 'Deferred Fee',
        deferredPaymentDate: new Date('2030-01-05')
      },
    }
  },
  // Other options
});
```

### Configure currency

When using SetupIntents with [automatic\_payment\_methods](https://docs.stripe.com/api/setup_intents/create#create_setup_intent-automatic_payment_methods), you can specify the currency when you [create the Payment Element](https://docs.stripe.com/js/elements_object/create#stripe_elements-options-currency). The Payment Element renders the enabled payment methods that support the provided currency. For more details, see [the Payment Element documentation](https://docs.stripe.com/payments/payment-methods/integration-options).

### Collect addresses

By default, the Payment Element only collects the necessary billing address details. Some behavior, such as [calculating tax](https://docs.stripe.com/api/tax/calculations/create) or entering shipping details, requires your customer’s full address. You can:

- Use the [Address Element](https://docs.stripe.com/elements/address-element) to take advantage of autocomplete and localization features to collect your customer’s full address. This helps ensure the most accurate tax calculation.
- Collect address details using your own custom form.

[**OptionalLink in your checkout page Client-side**](https://docs.stripe.com/payments/save-and-reuse#enable-checkout-link)

Let your customer check out faster by using [Link](https://docs.stripe.com/payments/link) in the [Payment Element](https://docs.stripe.com/payments/payment-element). You can autofill information for any logged-in customer already using Link, regardless of whether they initially saved their information in Link with another business. The default Payment Element integration includes a Link prompt in the card form. To manage Link in the Payment Element, go to your [payment method settings](https://dashboard.stripe.com/settings/payment_methods).

![Authenticate or enroll with Link directly in the Payment Element during checkout](https://b.stripecdn.com/docs-statics-srv/assets/link-in-pe.2efb5138a4708b781b8a913ebddd9aba.png)

Collect a customer email address for Link authentication or enrollment

### Integration options

There are two ways you can integrate Link with the Payment Element. Of these, Stripe recommends passing a customer email address to the Payment Element if available. Remember to consider how your checkout flow works when deciding between these options:

| Integration option | Checkout flow | Description |
| --- | --- | --- |
| Pass a customer email address to the Payment Element Recommended | - Your customer enters their email address before landing on the checkout page (in a previous account creation step, for example).<br>- You prefer to use your own email input field. | Programmatically pass a customer email address to the Payment Element. In this scenario, a customer authenticates to Link directly in the payment form instead of a separate UI component. |
| Collect a customer email address in the Payment Element | - Your customers can choose to enter their email and authenticate or enroll with Link directly in the Payment Element during checkout.<br>- No code change is required. | If a customer hasn’t enrolled with Link and they choose a supported payment method in the Payment Element, they’re prompted to save their details using Link. For those who have already enrolled, Link automatically populates their payment information. |

Use [defaultValues](https://docs.stripe.com/js/elements_object/create_payment_element#payment_element_create-options-defaultValues) to pass a customer email address to the Payment Element.

checkout.js

```
const paymentElement = elements.create('payment', {
  defaultValues: {
    billingDetails: {
      email: 'foo@bar.com',
    }
  },
  // Other options
});
```

For more information, read how to [build a custom checkout page that includes Link](https://docs.stripe.com/payments/link/add-link-elements-integration).

[**OptionalSave and retrieve customer payment methods**](https://docs.stripe.com/payments/save-and-reuse#save-payment-methods)

You can configure the Payment Element to save your customer’s payment methods for future use. This section shows you how to integrate the [saved payment methods feature](https://docs.stripe.com/payments/save-customer-payment-methods), which enables the Payment Element to:

- Prompt customers for consent to save a payment method
- Save payment methods when customers provide consent
- Display saved payment methods to customers for future purchases
- [Automatically update lost or expired cards](https://docs.stripe.com/payments/cards/overview#automatic-card-updates) when customers replace them

![The Payment Element and a saved payment method checkbox](https://b.stripecdn.com/docs-statics-srv/assets/spm-save.fe0b24afd0f0a06e0cf4eecb0ce2403a.png)

Save payment methods.

![The Payment Element with a Saved payment method selected](https://b.stripecdn.com/docs-statics-srv/assets/spm-saved.5dba5a8a190a9a0e9f1a99271bed3f4b.png)

Reuse a previously saved payment method.

### Enable saving the payment method in the Payment Element

Create a [CustomerSession](https://docs.stripe.com/api/customer_sessions/) on your server by providing the customer’s ID (using either `customer` for a `Customer` object or `customer_account` for a customer-configured `Account` object) and enabling the [payment\_element](https://docs.stripe.com/api/customer_sessions/object#customer_session_object-components-payment_element) component for your session. Configure which saved payment method [features](https://docs.stripe.com/api/customer_sessions/create#create_customer_session-components-payment_element-features) you want to enable. For instance, enabling [payment\_method\_save](https://docs.stripe.com/api/customer_sessions/create#create_customer_session-components-payment_element-features-payment_method_save) displays a checkbox that allows customers to save their payment details for future use.

You can specify `setup_future_usage` on a PaymentIntent or Checkout Session to override the default behavior for saving payment methods. This ensures that you automatically save the payment method for future use, even if the customer doesn’t explicitly choose to save it. If you intend to specify `setup_future_usage`, don’t set `payment_method_save_usage` in the same payment transaction because `setup_future_usage` controls the save behavior.

#### Use the Accounts v2 API to represent customers

The Accounts v2 API is generally available for Connect users, and in public preview for other Stripe users. If you’re part of the Accounts v2 preview, you need to specify a [preview version](https://docs.stripe.com/api-v2-overview#sdk-and-api-versioning) in your code.

To join the Accounts v2 preview, go to [Account previews and features](https://dashboard.stripe.com/settings/previews) in your Dashboard and enable **Reusable payment methods for Global Payouts**.

For most use cases, we recommend [modeling your customers as customer-configured Account objects](https://docs.stripe.com/accounts-v2/use-accounts-as-customers) instead of using [Customer](https://docs.stripe.com/api/customers) objects.

Accounts v2

Customers v1

server.rb

Select a language

Ruby

Ruby

Python

PHP

Node.js

Java

Go

.NET

```
# Don't put any keys in code. See https://docs.stripe.com/keys-best-practices.
# Find your keys at https://dashboard.stripe.com/apikeys.
client = Stripe::StripeClient.new('sk_test_...')

post '/create-intent-and-customer-session' do
  intent = client.v1.setup_intents.create({
    automatic_payment_methods: {enabled: true},
    customer_account: {{CUSTOMER_ACCOUNT_ID}},
  })
  customer_session = client.v1.customer_sessions.create({
    customer_account: {{CUSTOMER_ACCOUNT_ID}},
    components: {
      payment_element: {
          enabled: true,
          features: {
            payment_method_redisplay: 'enabled',
            payment_method_save: 'enabled',
            payment_method_save_usage: 'off_session',
            payment_method_remove: 'enabled',
          },
        },
    },
  })
  {
    client_secret: intent.client_secret,
    customer_session_client_secret: customer_session.client_secret
  }.to_json
end
```

Your Elements instance uses the CustomerSession’s client secret to access that customer’s saved payment methods.[Handle errors](https://docs.stripe.com/error-handling) properly when you create the CustomerSession. If an error occurs, you don’t need to provide the CustomerSession client secret to the Elements instance, as it’s optional.

Create the Elements instance using the client secrets for both the SetupIntent and the CustomerSession. Then, use this Elements instance to create a Payment Element.

checkout.js

```
// Create the CustomerSession and obtain its clientSecret
const res = await fetch("/create-intent-and-customer-session", {
  method: "POST"
});

const {
  customer_session_client_secret: customerSessionClientSecret
} = await res.json();

const elementsOptions = {
  clientSecret: '{{CLIENT_SECRET}}',
  customerSessionClientSecret,
  // Fully customizable with appearance API.
  appearance: {/*...*/},
};

// Set up Stripe.js and Elements to use in checkout form, passing the client secret
// and CustomerSession's client secret obtained in a previous step
const elements = stripe.elements(elementsOptions);

// Create and mount the Payment Element
const paymentElementOptions = { layout: 'accordion'};
const paymentElement = elements.create('payment', paymentElementOptions);
paymentElement.mount('#payment-element');
```

When confirming the SetupIntent, Stripe.js automatically controls setting [allow\_redisplay](https://docs.stripe.com/api/payment_methods/object#payment_method_object-allow_redisplay) on the PaymentMethod, depending on whether the customer checked the box to save their payment details.

### Detect the selection of a saved payment method

To control dynamic content when a saved payment method is selected, listen to the Payment Element `change` event, which is populated with the selected payment method.

checkout.js

```
paymentElement.on('change', function(event) {
  if (event.value.payment_method) {
    // Control dynamic content if a saved payment method is selected
  }
})
```

[**Submit the payment details to Stripe Client-side**](https://docs.stripe.com/payments/save-and-reuse#submit-payment-details)

Use [stripe.confirmSetup](https://docs.stripe.com/js/setup_intents/confirm_setup) to complete the setup using details collected by the Payment Element. Provide a [return\_url](https://docs.stripe.com/api/setup_intents/create#create_setup_intent-return_url) to this function so that Stripe can redirect the user after they complete setup. We might first redirect them to an intermediate site, like a bank authorization page, before redirecting them to the `return_url`.

If your customer saves their card details, we immediately redirect them to the `return_url` when setup is successful. If you don’t want to redirect for card payments, you can set [redirect](https://docs.stripe.com/js/setup_intents/confirm_setup#confirm_setup_intent-options-redirect) to `if_required`. This only redirects customers that check out with redirect-based payment methods.

HTML + JS

React

checkout.js

```
const form = document.getElementById('payment-form');

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const {error} = await stripe.confirmSetup({
    //`Elements` instance that was used to create the Payment Element
    elements,
    confirmParams: {
      return_url: 'https://example.com/account/payments/setup-complete',
    }
  });

  if (error) {
    // This point will only be reached if there is an immediate error when
    // confirming the payment. Show error to your customer (for example, payment
    // details incomplete)
    const messageContainer = document.querySelector('#error-message');
    messageContainer.textContent = error.message;
  } else {
    // Your customer will be redirected to your `return_url`. For some payment
    // methods like iDEAL, your customer will be redirected to an intermediate
    // site first to authorize the payment, then redirected to the `return_url`.
  }
});
```

Make sure the `return_url` corresponds to a page on your website that [provides the status](https://docs.stripe.com/payments/payment-intents/verifying-status) of the `SetupIntent`. Stripe provides the following URL query parameters to verify the status when we redirect the customer to the `return_url`. You can also append your own query parameters when providing the `return_url`, and they persist through the redirect process.

| Parameter | Description |
| --- | --- |
| `setup_intent` | The unique identifier for the `SetupIntent`. |
| `setup_intent_client_secret` | The [client secret](https://docs.stripe.com/api/setup_intents/object#setup_intent_object-client_secret) of the `SetupIntent` object. |

You can use [stripe.retrieveSetupIntent](https://docs.stripe.com/js/setup_intents/retrieve_setup_intent) to retrieve the `SetupIntent` using the `setup_intent_client_secret` query parameter. Successful confirmation of the `SetupIntent` saves the resulting `PaymentMethod` ID (in `result.setupIntent.payment_method`) to the provided customer-configured `Account` or `Customer`.

HTML + JS

React

status.js

```
// Initialize Stripe.js using your publishable key
const stripe = Stripe('{PUBLISHABLE_KEY}');

// Retrieve the "setup_intent_client_secret" query parameter appended to
// your return_url by Stripe.js
const clientSecret = new URLSearchParams(window.location.search).get(
  'setup_intent_client_secret'
);

// Retrieve the SetupIntent
stripe.retrieveSetupIntent(clientSecret).then(({setupIntent}) => {
  const message = document.querySelector('#message')

  // Inspect the SetupIntent `status` to indicate the status of the payment
  // to your customer.
  //
  // Some payment methods will [immediately succeed or fail][0] upon
  // confirmation, while others will first enter a `processing` state.
  //
  // [0]: https://stripe.com/docs/payments/payment-methods#payment-notification
  switch (setupIntent.status) {
    case 'succeeded': {
      message.innerText = 'Success! Your payment method has been saved.';
      break;
    }

    case 'processing': {
      message.innerText = "Processing payment details. We'll update you when processing is complete.";
      break;
    }

    case 'requires_payment_method': {
      message.innerText = 'Failed to process payment details. Please try another payment method.';

      // Redirect your user back to your payment page to attempt collecting
      // payment again

      break;
    }
  }
});
```

#### Caution

If you have tooling that tracks the customer’s browser session, you might need to add the `stripe.com` domain to the referrer exclude list. Redirects cause some tools to create new sessions which prevents you from tracking the complete session.

[**Charge the saved payment method later Server-side**](https://docs.stripe.com/payments/save-and-reuse#charge-saved-payment-method)

To find a payment method to charge, list the payment methods associated with your customer. This example lists cards, but you can list any supported [type](https://docs.stripe.com/api/payment_methods/object#payment_method_object-type).

#### Use the Accounts v2 API to represent customers

The Accounts v2 API is generally available for Connect users, and in public preview for other Stripe users. If you’re part of the Accounts v2 preview, you need to specify a [preview version](https://docs.stripe.com/api-v2-overview#sdk-and-api-versioning) in your code.

To join the Accounts v2 preview, go to [Account previews and features](https://dashboard.stripe.com/settings/previews) in your Dashboard and enable **Reusable payment methods for Global Payouts**.

For most use cases, we recommend [modeling your customers as customer-configured Account objects](https://docs.stripe.com/accounts-v2/use-accounts-as-customers) instead of using [Customer](https://docs.stripe.com/api/customers) objects.

Accounts v2

Customers v1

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
curl -G https://api.stripe.com/v1/payment_methods \
  -u "sk_test_...:" \
  -d "customer_account={{CUSTOMER_ACCOUNT_ID}}" \
  -d type=card
```

When you’re ready to charge your customer off-session, use the ID of the `Customer` or customer-configured `Account` and the `PaymentMethod` ID to create a `PaymentIntent` with the amount and currency of the payment. Set a few other parameters to make the off-session payment:

- Set [off\_session](https://docs.stripe.com/api/payment_intents/create#create_payment_intent-off_session) to true to indicate that the customer isn’t in your checkout flow to respond to any authentication requests. If, during your checkout flow, a partner (such as a card issuer or bank) requests authentication, Stripe requests exemptions using customer information from a previous on-session transaction. If the conditions for exemption aren’t met, the `PaymentIntent` might throw an error.
- Set [confirm](https://docs.stripe.com/api/payment_intents/create#create_payment_intent-confirm) to true to trigger confirmation immediately when the `PaymentIntent` is created.
- Set [payment\_method](https://docs.stripe.com/api#create_payment_intent-payment_method) to the `PaymentMethod`’s ID.
- Depending on how you represent customers in your integration, set either [customer\_account](https://docs.stripe.com/api/payment_intents/create#create_payment_intent-customer_account) to the ID of the customer-configured `Account` or [customer](https://docs.stripe.com/api#create_payment_intent-customer) to the ID of the `Customer`.

Accounts v2

Customers v1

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
curl https://api.stripe.com/v1/payment_intents \
  -u "sk_test_...:" \
  -d amount=1099 \
  -d currency=usd \
  -d "automatic_payment_methods[enabled]=true" \
  -d "customer_account={{CUSTOMER_ACCOUNT_ID}}" \
  -d "payment_method={{PAYMENT_METHOD_ID}}" \
  --data-urlencode "return_url=https://example.com/order/123/complete" \
  -d off_session=true \
  -d confirm=true
```

When a payment attempt fails, the request also fails with a 402 HTTP status code and the status of the PaymentIntent is requires\_payment\_method. You must notify your customer to return to your application to complete the payment (for example, by sending an email or in-app notification).

Check the code of the [error](https://docs.stripe.com/api/errors/handling) raised by the Stripe API library. If the payment failed due to an [authentication\_required](https://docs.stripe.com/declines/codes) decline code, use the declined PaymentIntent’s client secret with confirmPayment to allow the customer to authenticate the payment.

checkout.js

```
const form = document.getElementById('payment-form');

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const {error} = await stripe.confirmPayment({
    // The client secret of the PaymentIntent
    clientSecret,
    confirmParams: {
      return_url: 'https://example.com/order/123/complete',
    },
  });

  if (error) {
    // This point will only be reached if there is an immediate error when
    // confirming the payment. Show error to your customer (for example, payment
    // details incomplete)
    const messageContainer = document.querySelector('#error-message');
    messageContainer.textContent = error.message;
  } else {
    // Your customer will be redirected to your `return_url`. For some payment
    // methods like iDEAL, your customer will be redirected to an intermediate
    // site first to authorize the payment, then redirected to the `return_url`.
  }
});
```

#### Note

`stripe.confirmPayment` can take several seconds to complete. During that time, disable your form from being resubmitted and show a waiting indicator such as a spinner. If you receive an error, show it to the customer, re-enable the form, and hide the waiting indicator. If the customer must perform additional steps to complete the payment, such as authentication, Stripe.js walks them through that process.

If the payment failed for other reasons, such as insufficient funds, send your customer to a payment page to enter a new payment method. You can reuse the existing PaymentIntent to attempt the payment again with the new payment details.

[**Test the integration**](https://docs.stripe.com/payments/save-and-reuse#test-the-integration)

Use test payment details and the test redirect page to verify your integration. Click the tabs below to view details for each payment method.

Cards

Bank redirects

Bank debits

| Payment method | Scenario | How to test |
| --- | --- | --- |
| Credit card | The card setup succeeds and doesn’t require [authentication](https://docs.stripe.com/strong-customer-authentication). | Fill out the credit card form using the credit card number `4242 4242 4242 4242` with any expiration, CVC, and postal code. |
| Credit card | The card requires authentication for the initial setup, then succeeds for subsequent payments. | Fill out the credit card form using the credit card number `4000 0025 0000 3155` with any expiration, CVC, and postal code. |
| Credit card | The card requires authentication for the initial setup and also requires authentication for subsequent payments. | Fill out the credit card form using the credit card number `4000 0027 6000 3184` with any expiration, CVC, and postal code. |
| Credit card | The card is declined during setup. | Fill out the credit card form using the credit card number `4000 0000 0000 9995` with any expiration, CVC, and postal code. |

### Test charging a saved SEPA Debit PaymentMethod

Confirming the `SetupIntent` using iDEAL or Sofort generates a [SEPA Direct Debit](https://docs.stripe.com/payments/sepa-debit)[PaymentMethod](https://docs.stripe.com/api/payment_methods).

SEPA Direct Debit is a [delayed notification](https://docs.stripe.com/payments/payment-methods#payment-notification) payment method that transitions to an intermediate `processing` state before transitioning several days later to a `succeeded` or `requires_payment_method` state.

Email

PaymentMethod

Set `payment_method.billing_details.email` to one of the following values to test the `PaymentIntent` status transitions. You can include your own custom text at the beginning of the email address followed by an underscore. For example, `test_1_generatedSepaDebitIntentsFail@example.com` results in a SEPA Direct Debit PaymentMethod that always fails when used with a `PaymentIntent`.

| Email Address | Description |
| --- | --- |
| `generatedSepaDebitIntentsSucceed@example.com` | The `PaymentIntent` status transitions from `processing` to `succeeded`. |
| `generatedSepaDebitIntentsSucceedDelayed@example.com` | The `PaymentIntent` status transitions from `processing` to `succeeded` after at least three minutes. |
| `generatedSepaDebitIntentsFail@example.com` | The `PaymentIntent` status transitions from `processing` to `requires_payment_method`. |
| `generatedSepaDebitIntentsFailDelayed@example.com` | The `PaymentIntent` status transitions from `processing` to `requires_payment_method` after at least three minutes. |
| `generatedSepaDebitIntentsSucceedDisputed@example.com` | The `PaymentIntent` status transitions from `processing` to `succeeded`, but a dispute is created immediately. |
| `generatedSepaDebitIntentsFailsDueToInsufficientFunds@example.com` | The `PaymentIntent` status transitions from `processing` to `requires_payment_method` with the `insufficient_funds` failure code. |

[**OptionalCustomize the layout Client-side**](https://docs.stripe.com/payments/save-and-reuse#customize-layout)

You can customize the Payment Element’s layout (accordion or tabs) to fit your checkout interface. For more information about each of the properties, see [elements.create](https://docs.stripe.com/js/elements_object/create_payment_element#payment_element_create-options).

Accordion

Tabs

You can start using the layout features by passing a layout `type` and other optional properties when creating the Payment Element:

```
const paymentElement = elements.create('payment', {
  layout: {
    type: 'accordion',
    defaultCollapsed: false,
    radios: 'always',
    spacedAccordionItems: false
  }
});
```

The following image is the same Payment Element rendered using different layout configurations:

![Three checkout form experiences](https://b.stripecdn.com/docs-statics-srv/assets/pe_layout_example.525f78bcb99b95e49be92e5dd34df439.png)

Payment Element layouts

[**OptionalApple Pay and Google Pay Client-side**](https://docs.stripe.com/payments/save-and-reuse#apple-pay-and-google-pay)

When you [enable card payments](https://docs.stripe.com/payments/save-and-reuse?platform=web&ui=elements#create-intent), we display Apple Pay and Google Pay for customers whose environment meets the [wallet display conditions](https://docs.stripe.com/testing/wallets). To accept payments from these wallets, you must also:

- Enable them in your [payment methods settings](https://dashboard.stripe.com/settings/payment_methods). Apple Pay is enabled by default.
- [Register your domain](https://docs.stripe.com/payments/payment-methods/pmd-registration).

#### Regional Testing      India

Stripe accounts based in India don’t support Google Pay. For Stripe accounts based outside India, users with IP addresses in India can test Google Pay in a sandbox, but can’t use Google Pay in live mode. Apple Pay doesn’t display for IP addresses in India in any mode.

## Disclose Stripe to your customers

Stripe collects information on customer interactions with Elements to provide services to you, prevent fraud, and improve its services. This includes using cookies and IP addresses to identify which Elements a customer saw during a single checkout session. You’re responsible for disclosing and obtaining all rights and consents necessary for Stripe to use data in these ways. For more information, visit our [privacy center](https://stripe.com/legal/privacy-center#as-a-business-user-what-notice-do-i-provide-to-my-end-customers-about-stripe).

## See also

- [Accept a payment](https://docs.stripe.com/payments/accept-a-payment)
- [Save payment details during payment](https://docs.stripe.com/payments/advanced/save-during-payment)
- [The Elements Appearance API](https://docs.stripe.com/elements/appearance-api)
- [Send complete risk factors](https://docs.stripe.com/radar/optimize-risk-factors)

On this page

[Compliance](https://docs.stripe.com/payments/save-and-reuse#compliance "Compliance")

[Set up Stripe](https://docs.stripe.com/payments/save-and-reuse#set-up-stripe "Set up Stripe")

[Enable payment methods](https://docs.stripe.com/payments/save-and-reuse#enable-payment-methods "Enable payment methods")

[Create a Customer](https://docs.stripe.com/payments/save-and-reuse#create-customer "Create a Customer")

[Create a SetupIntent](https://docs.stripe.com/payments/save-and-reuse#create-intent "Create a SetupIntent")

[Retrieve the client secret](https://docs.stripe.com/payments/save-and-reuse#retrieve-the-client-secret "Retrieve the client secret")

[Collect payment details](https://docs.stripe.com/payments/save-and-reuse#collect-payment-details "Collect payment details")

[Set up Stripe.js](https://docs.stripe.com/payments/save-and-reuse#set-up-stripejs "Set up Stripe.js")

[Add the Payment Element to your payment setup page](https://docs.stripe.com/payments/save-and-reuse#add-the-payment-element-to-your-payment-setup-page "Add the Payment Element to your payment setup page")

[Customize appearance](https://docs.stripe.com/payments/save-and-reuse#customize-appearance "Customize appearance")

[Request Apple Pay merchant token](https://docs.stripe.com/payments/save-and-reuse#request-apple-pay-merchant-token "Request Apple Pay merchant token")

[Configure currency](https://docs.stripe.com/payments/save-and-reuse#configure-currency "Configure currency")

[Collect addresses](https://docs.stripe.com/payments/save-and-reuse#collect-addresses "Collect addresses")

[Link in your checkout pageOptional](https://docs.stripe.com/payments/save-and-reuse#enable-checkout-link "Link in your checkout page")

[Integration options](https://docs.stripe.com/payments/save-and-reuse#integration-options "Integration options")

[Save and retrieve customer payment methodsOptional](https://docs.stripe.com/payments/save-and-reuse#save-payment-methods "Save and retrieve customer payment methods")

[Enable saving the payment method in the Payment Element](https://docs.stripe.com/payments/save-and-reuse#enable-saving-the-payment-method-in-the-payment-element "Enable saving the payment method in the Payment Element")

[Detect the selection of a saved payment method](https://docs.stripe.com/payments/save-and-reuse#detect-the-selection-of-a-saved-payment-method "Detect the selection of a saved payment method")

[Submit the payment details to Stripe](https://docs.stripe.com/payments/save-and-reuse#submit-payment-details "Submit the payment details to Stripe")

[Charge the saved payment method later](https://docs.stripe.com/payments/save-and-reuse#charge-saved-payment-method "Charge the saved payment method later")

[Test the integration](https://docs.stripe.com/payments/save-and-reuse#test-the-integration "Test the integration")

[Test charging a saved SEPA Debit PaymentMethod](https://docs.stripe.com/payments/save-and-reuse#test-charging-a-saved-sepa-debit-paymentmethod "Test charging a saved SEPA Debit PaymentMethod")

[Customize the layoutOptional](https://docs.stripe.com/payments/save-and-reuse#customize-layout "Customize the layout")

[Apple Pay and Google PayOptional](https://docs.stripe.com/payments/save-and-reuse#apple-pay-and-google-pay "Apple Pay and Google Pay")

[Disclose Stripe to your customers](https://docs.stripe.com/payments/save-and-reuse#disclose-cookies "Disclose Stripe to your customers")

[See also](https://docs.stripe.com/payments/save-and-reuse#see-also "See also")

StripeM-Inner