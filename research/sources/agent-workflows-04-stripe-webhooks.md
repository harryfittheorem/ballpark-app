Source: https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin
Title: Receive Stripe events in your webhook endpoint | Stripe Documentation
Fetched: 2026-12-04T19:13:03.387Z

[Skip to content](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#main-content)

Send events directly to your application

[Create account](https://dashboard.stripe.com/register) or [Sign in](https://dashboard.stripe.com/login?redirect=https%3A%2F%2Fdocs.stripe.com%2Fwebhooks)

[The Stripe Docs logo](https://docs.stripe.com/)

Search `/`Ask AI

[Create account](https://dashboard.stripe.com/register) [Sign in](https://dashboard.stripe.com/login?redirect=https%3A%2F%2Fdocs.stripe.com%2Fwebhooks)

APIs & SDKsHelp

[Overview](https://docs.stripe.com/development)

Versioning

[Changelog](https://docs.stripe.com/changelog)

[Upgrade your integration](https://docs.stripe.com/upgrades) [How API versioning works](https://docs.stripe.com/api-versions)

Essentials

[SDKs](https://docs.stripe.com/sdks)

[API](https://docs.stripe.com/apis)

[Events](https://docs.stripe.com/event-destinations/overview)

[How events work](https://docs.stripe.com/events/how-events-work)

[Set up events](https://docs.stripe.com/events/set-up-events)

Send events directly to your application

[Manage webhook endpoints](https://docs.stripe.com/events/manage-webhook-endpoints)

[Webhook versioning](https://docs.stripe.com/webhooks/versioning)

[Migrate to thin events](https://docs.stripe.com/webhooks/migrate-snapshot-to-thin-events)

[Testing](https://docs.stripe.com/testing/overview)

[Stripe CLI](https://docs.stripe.com/stripe-cli)

Tools

Stripe Dashboard

[Stripe Projects](https://docs.stripe.com/projects)

[Provisioning](https://docs.stripe.com/provisioning)

[Workbench](https://docs.stripe.com/workbench)

[Developers Dashboard](https://docs.stripe.com/development/dashboard)

[Stripe for Visual Studio Code](https://docs.stripe.com/stripe-vscode)

[Terraform](https://docs.stripe.com/terraform)

[Stripe Discord server](https://docs.stripe.com/discord)

Features

[Workflows](https://docs.stripe.com/workflows)

[Batch jobs](https://docs.stripe.com/batch-api)

[Stripe health alerts](https://docs.stripe.com/health-alerts) [File uploads](https://docs.stripe.com/file-upload)

AI tools

[Agent plugins](https://docs.stripe.com/agents/plugin) [Model Context Protocol](https://docs.stripe.com/mcp) [Agent skills](https://docs.stripe.com/skills)

[Stripe Directory](https://docs.stripe.com/directory)

Extend Stripe

[Overview](https://docs.stripe.com/extensibility)

[Build Stripe apps](https://docs.stripe.com/stripe-apps)

[Use apps from Stripe](https://docs.stripe.com/use-stripe-apps)

[Build extensions](https://docs.stripe.com/extensions/how-extensions-work)

[Custom objects](https://docs.stripe.com/custom-objects)

Security and privacy

[Security](https://docs.stripe.com/security)

[Activity logs](https://docs.stripe.com/activity-logs) [Stripebot web crawler](https://docs.stripe.com/stripebot-crawler) [Handling customer deletion requests](https://docs.stripe.com/privacy/deletion-requests)

[Redact personal data](https://docs.stripe.com/privacy/redaction)

Partners

[Partner ecosystem](https://docs.stripe.com/partners)

[Partner certification](https://docs.stripe.com/partners/training-and-certification)

United States

English (United States)

# Receive Stripe events in your webhookendpoint

## Listen for events from Stripe on your webhook endpoint so your integration can automatically trigger reactions.

Ask about this page

Copy for LLM

View as Markdown

Set up agent

You can create an HTTPS webhook endpoint to receive events. After you register a webhook endpoint, Stripe pushes real-time data to it when [events](https://docs.stripe.com/events/how-events-work#event-formats) happen in your Stripe account. Stripe uses HTTPS to send webhook events to your app as a JSON payload that includes event information.

Receiving webhook events helps you respond to asynchronous events, such as when a customer’s bank confirms a payment, a customer disputes a charge, or a recurring payment succeeds.

You can also consume Stripe events in your AWS or Azure infrastructure by sending events directly to [Amazon EventBridge](https://docs.stripe.com/event-destinations/eventbridge) or [Azure Event Grid](https://docs.stripe.com/event-destinations/eventgrid).

Complete the steps below to start receiving webhook events in your app. You can register and create one endpoint to handle several different event types at the same time or set up individual endpoints for specific events.

[**Set up your endpoint**](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#register-webhook)

Use [EventDestinations](https://docs.stripe.com/api/v2/event-destinations) or the [Webhooks tab in Workbench](https://dashboard.stripe.com/webhooks) to create and register your webhook endpoint with an accessible URL so Stripe knows where to deliver events. You can register up to 16 event destinations with Stripe. Registered webhook endpoints must be publicly accessible HTTPS URLs.

- If you have a localhost server but don’t have a publicly accessible HTTPS URL, you can use a tunnelling tool such as [ngrok](https://ngrok.com/) to generate a temporary publicly accessible HTTPS URL to use for testing purposes.
- Alternatively, you can [test locally using Stripe CLI](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#local-listener) before registering a publicly accessible HTTPS URL.

### Webhook URL format

The URL format to register a webhook endpoint is:

```
https://<your-website>/<your-webhook-endpoint>
```

For example, if your domain is `https://example.com` and the route to your webhook endpoint is `/webhook-handler`, specify `https://example.com/webhook-handler` as the endpoint URL.

### Create an event destination for your webhook endpoint

Dashboard

API

To create a new webhook endpoint in the Dashboard:

1. Open the [Webhooks](https://dashboard.stripe.com/webhooks) tab in Workbench.
2. Click **Create an event destination**.
3. Select **Your account** to listen to events from your own account.
4. Choose the payload format: **Thin** (recommended) or **Snapshot**. For snapshot destinations, also select the API version.
5. Select the event types you want to receive. See the [thin event catalog](https://docs.stripe.com/api/v2/core/events/event-types) or the [snapshot event catalog](https://docs.stripe.com/api/events/types) for available types.
6. Select **Continue**, then select **Webhook endpoint** as the destination type.
7. Click **Continue**, then provide the **Endpoint URL** and an optional description for the webhook.
8. On the webhook settings page, a signing secret beginning with `whsec_` appears. Click **Reveal secret** and copy the value to use when you [create a handler](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#webhook-endpoint-def).

### Test locally without a registered URL

If you don’t have a registered publicly accessible HTTPS URL, you can test webhooks locally by using the Stripe CLI to [forward events to your local endpoint](https://docs.stripe.com/cli/listen):

1. If you haven’t already, [install the Stripe CLI](https://docs.stripe.com/cli/install) on your machine.

2. Log in to your Stripe account and set up the CLI by running `stripe login` on the command line.

3. Allow your local host to receive a simulated event by running [stripe listen](https://docs.stripe.com/cli/listen), depending on the scope and type of event:

Requires [Stripe CLI](https://docs.stripe.com/cli/upgrade) v1.51.0 or later.











Forward snapshot events



















Forward thin events


















Use the following command to forward [thin events](https://docs.stripe.com/events/how-events-work#event-formats) from your account to your local listener.



















Command Line

































```
stripe listen --forward-thin-to localhost:4242/webhook --thin-events "*"
```










This command assumes you have a localhost website on port 4242 with a `POST /webhook` endpoint, which you can configure when you [create a handler](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#webhook-endpoint-def).

4. The `stripe listen` command outputs the `{{WEBHOOK_SIGNING_SECRET}}`. Copy this value to use when you [create a handler](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#webhook-endpoint-def).















































```
Ready! Your webhook signing secret is '{{WEBHOOK_SIGNING_SECRET}}' (^C to quit)
```


#### Note

To use the `--forward-to` argument with `stripe listen`, you must run the command with [Stripe CLI](https://docs.stripe.com/cli) in a terminal. This command can’t be run in the [Workbench Shell](https://docs.stripe.com/workbench/shell) because it doesn’t support the `--forward-to` argument.

[**Create a handler**](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#webhook-endpoint-def)

Set up an HTTP or HTTPS endpoint function that can accept webhook requests with a POST method. If you’re still developing your endpoint function on your local machine, it can use HTTP. After it’s publicly accessible, your webhook endpoint function must use HTTPS.

Use the Stripe API reference to identify the [thin event objects](https://docs.stripe.com/api/v2/core/events/event-types) or [snapshot event objects](https://docs.stripe.com/api/events/types) your webhook handler needs to process.

Set up your endpoint function so that it:

- Handles POST requests with a JSON payload that includes event information.
- Verifies the webhook request is generated by Stripe using the JSON payload, the `Stripe-Signature` header, and the `whsec_` webhook signing secret from the previous step. If verification fails, you get an error.
- Quickly returns a successful status code (`2xx`) before any complex logic that might cause a timeout. For example, you must return a `200` response before updating a customer’s invoice as paid in your accounting system.

#### Don't manipulate the raw body request

Stripe requires the raw body of the request to perform signature verification. If you’re using a framework, make sure it doesn’t manipulate the raw body. Any manipulation to the raw body of the request causes the verification to fail.

Learn how to [troubleshoot signature verification errors](https://docs.stripe.com/events/manage-webhook-endpoints#signature-errors).

#### Example endpoint

This code snippet is a webhook function configured to receive events through a webhook event destination, handle the specified events, and return a successful `2xx` response. For most integrations, use the [thin](https://docs.stripe.com/events/how-events-work#event-formats) event handler for new integrations. Use the [snapshot](https://docs.stripe.com/events/how-events-work#event-formats) event handler if a third-party tool requires the complete `Event` object payload or you need `previous_attributes` without an additional API call.

Snapshot event handler

Thin event handler (Clover+)

When you create a thin event handler, use the `fetchRelatedObject()` method to retrieve the latest version of the object associated with the event. Events might contain [additional data](https://docs.stripe.com/events/how-events-work#fetch-data) that you can only retrieve through the `.fetchEvent()` instance method on `EventNotification`. The exact shape of that data depends on the `type` of the Event.

Event types must be available at the time of release to generate classes in that SDK version. To handle Events the SDK doesn’t have classes for, use the `UnknownEventNotification` class.

Select a language

Typescript

Python

Ruby

PHP

Java

Typescript

Go

.NET

```
import {Stripe} from 'stripe';
import express from 'express';

const app = express();

const apiKey = process.env.STRIPE_API_KEY ?? '';
const webhookSecret = process.env.WEBHOOK_SECRET ?? '';

const client = new Stripe(apiKey);

app.post(
  '/webhook',
  express.raw({type: 'application/json'}),
  async (req, res) => {
    const sig = req.headers['stripe-signature'] ?? '';

    try {
      const eventNotification = client.parseEventNotification(
        req.body,
        sig,
        webhookSecret
      );

      // TS will narrow event based on the `type` property
      if (eventNotification.type == 'v1.billing.meter.error_report_triggered') {
        // this this block, eventNotification is correctly
        // a Stripe.Events.V1BillingMeterErrorReportTriggeredEventNotification

        // there's basic info about the related object in the notification
        console.log(
          `Meter w/ id ${eventNotification.related_object.id} had a problem`
        );

        // or you can fetch the full object from the API for more details
        const meter = await eventNotification.fetchRelatedObject();
        console.log(`Meter ${meter.display_name} (${meter.id}) had a problem`);

        // And you can always fetch the full event:
        const event = await eventNotification.fetchEvent();
        console.log(`More info: ${event.data.developer_message_summary}`);
      } else if (eventNotification.type === 'v1.billing.meter.no_meter_found') {
        // in this block, eventNotification is correctly
        // a Stripe.Events.V1BillingMeterNoMeterFoundEventNotification

        // that interface doesn't define `fetchRelatedObject()` because the event
        // has no related object. so this line would correctly give a type error:
        // eventNotification.fetchRelatedObject();

        // but fetching the event always works:
        const event = await eventNotification.fetchEvent();
        console.log(
          `Err: No meter found: ${event.data.developer_message_summary}`
        );
      // Events that were introduced after this SDK version release are
      // represented as `UnknownEventNotification`s.
      // They're valid, the SDK just doesn't have corresponding classes for them.
      // In that case, you ignore the type mismatch and cast to UnknownEventNotification
      // @ts-expect-error
      } else if (eventNotification.type === 'some.new.event') {
        const unknownEvent = eventNotification as Stripe.Events.UnknownEventNotification;

        // you can still fetch the related object, if one exists
        // but its type is `unknown`
        const obj = await unknownEvent.fetchRelatedObject();

        // and you can still fetch the event:
        const event = await unknownEvent.fetchEvent();
        // @ts-expect-error
        console.log(`Got new event: ${event.data}`);
      }

      res.sendStatus(200);
    } catch (err) {
      console.log(`Webhook Error: ${(err as any).stack}`);
      res.status(400).send(`Webhook Error: ${(err as any).message}`);
    }
  }
);

app.listen(4242, () => console.log('Running on port 4242'));
```

[**Test your handler**](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#test-webhook)

Before you go live with your webhook endpoint function, we recommend testing your application integration by triggering events in a sandbox or sending test events with the [Stripe CLI](https://docs.stripe.com/cli).

### Trigger test events

To send test events, trigger an event type that your event destination is subscribed to by manually creating an object in the Stripe Dashboard. Learn how to trigger events with [Stripe for VS Code](https://docs.stripe.com/stripe-vscode).

Trigger a snapshot event

Trigger a thin event

You can use the following command in either [Stripe Shell](https://docs.stripe.com/workbench/shell) or [Stripe CLI](https://docs.stripe.com/cli).This example triggers a `payment_intent.succeeded` event:

Command Line

```
stripe trigger payment_intent.succeeded
Running fixture for: payment_intent
Trigger succeeded! Check dashboard for event details.
```

[**OptionalCreate an event destination for Connect**](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#webhook-connect)

When you [create an event destination](https://docs.stripe.com/webhooks#create-webhook-endpoint) as a Connect platform, you choose which scope it listens to:

Dashboard

API

- **Your account**: Events from resources in your account.
- **Connected accounts**: Events from resources that belong to your connected accounts.

Register an event destination for **Connected accounts** to receive events for resources that belong to your connected accounts. Examples include [direct charges](https://docs.stripe.com/connect/direct-charges), Customers and payment methods of connected accounts, payout failures, and legacy snapshot connected-account lifecycle updates, such as onboarding, verification, external-account changes, and account disconnections. For Accounts v2, this scope only receives snapshot events for Account objects representing your connected accounts.

Depending on your Connect integration, you might also need to register an event destination for **Your account**. Reasons include:

- Processing events for resources in your platform account, including platform Customers, platform-owned charges, [destination charges](https://docs.stripe.com/connect/destination-charges), and [separate charges and transfers](https://docs.stripe.com/connect/separate-charges-and-transfers).
- Processing thin events related to Accounts v2 objects representing connected accounts.

See [Connect webhooks](https://docs.stripe.com/connect/webhooks?accounts-namespace=v2) for more details.

### Test Connect locally without a registered URL

Snapshot events

Thin events

Use the following command to forward [snapshot events](https://docs.stripe.com/events/how-events-work#event-formats) from connected accounts to your local listener.

Command Line

```
stripe listen --all-snapshot --forward-connect-to localhost:4242/webhook
```

[**OptionalCreate an event destination for Organizations**](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#webhook-org)

When you [create an event destination](https://docs.stripe.com/webhooks#create-webhook-endpoint) as an Organization, you choose which scope it listens to:

Dashboard

API

- **Accounts in your organization**: Events from resources in your organization’s accounts.
- **Connected accounts**: Events from resources inside your organization’s connected accounts.

### Unsupported event type behaviors for organization event destinations

Stripe sends most event types asynchronously, but waits for a response for some event types. In these cases, Stripe behaves differently based on whether the event destination responds.

If your event destination receives [Organization](https://docs.stripe.com/get-started/account/orgs) events, those requiring a response have the following limitations:

- You can’t subscribe to `issuing_authorization.request` for organization destinations. Instead, set up a [webhook endpoint](https://docs.stripe.com/webhooks#example-endpoint) in a Stripe account within the organization to subscribe to this event type. Use `issuing_authorization.request` to authorize purchase requests in real-time.
- Organization destinations receiving `checkout.session.completed` can’t [handle redirect behavior](https://docs.stripe.com/checkout/fulfillment#redirect-hosted-checkout) when you embed [Checkout](https://docs.stripe.com/payments/checkout) directly in your website or redirect customers to a Stripe-hosted payment page. To influence Checkout redirect behavior, process this event type with a [webhook endpoint](https://docs.stripe.com/webhooks#example-endpoint) configured in a Stripe account within the organization.
- Organization destinations responding unsuccessfully to an `invoice.created` event can’t influence [automatic invoice finalization when using automatic collection](https://docs.stripe.com/billing/subscriptions/webhooks#understand). You must process this event type with a [webhook endpoint](https://docs.stripe.com/webhooks#example-endpoint) configured in a Stripe account within the organization to trigger automatic invoice finalization.

#### Using context

Snapshot events

Thin event handler (Clover+)

Use the `EventNotification`’s `context` property to identify the account for events within your [organization](https://docs.stripe.com/get-started/account/orgs). You must set the [Stripe-Context header](https://docs.stripe.com/context) manually for all API calls except `.fetchRelatedObject()` and `.fetchEvent()`, which do this for you automatically.

Select a language

Typescript

Python

Ruby

Typescript

Java

PHP

Go

.NET

```
const orgApiKey = process.env.STRIPE_API_KEY;
const webhookSecret = process.env.WEBHOOK_SECRET;
const client = new Stripe(orgApiKey);

// inside your webhook handler
const eventNotification = client.parseEventNotification(
  req.body,
  sig,
  webhookSecret
);

// uses `context` automatically:
await eventNotification.fetchEvent()

// pass context manually for other requests:
client.invoices.list(undefined, {
  stripeContext: eventNotification.context,
});
```

## Debug webhook integrations

Multiple types of issues can occur when delivering events to your webhook endpoint:

- Stripe might not be able to deliver an event to your webhook endpoint.
- Your webhook endpoint might have an SSL issue.
- Your network connectivity is intermittent.
- Your webhook endpoint isn’t receiving events that you expect to receive.

### View event deliveries

To view event deliveries, open [Workbench](https://docs.stripe.com/workbench), select the webhook endpoint under **Webhooks**, then select the **Event deliveries** tab. The **Event deliveries** tab provides a list of events and whether they’re `Delivered`, `Pending`, or `Failed`. Click an event to view metadata, including the HTTP status code of the delivery attempt and the time of pending future deliveries.

You can also use the [Stripe CLI](https://docs.stripe.com/cli) to [listen for events](https://docs.stripe.com/webhooks#test-webhook) directly in your terminal.

### Fix HTTP status codes

When an event displays a status code of `200`, it indicates successful delivery to the webhook endpoint. You might also receive a status code other than `200`. View the table below for a list of common HTTP status codes and recommended solutions.

| Pending webhook status | Description | Fix |
| --- | --- | --- |
| (Unable to connect) ERR | We’re unable to establish a connection to the destination server. | Make sure that your host domain is publicly accessible to the internet. |
| (`302`) ERR (or other `3xx` status) | The destination server attempted to redirect the request to another location. We consider redirect responses to webhook requests as failures. | Set the webhook endpoint destination to the URL resolved by the redirect. |
| (`400`) ERR (or other `4xx` status) | The destination server can’t or won’t process the request. This might occur when the server detects an error (`400`), when the destination URL has access restrictions, (`401`, `403`, `405`), or when the destination URL doesn’t exist (`404`). | Make sure that your endpoint is publicly accessible to the internet and accepts a POST HTTP method. |
| (`500`) ERR (or other `5xx` status) | The destination server encountered an error while processing the request. | Review your application’s logs to understand why it’s returning a `500` error. |
| (TLS error) ERR | We couldn’t establish a secure connection to the destination server. Issues with the SSL/TLS certificate or an intermediate certificate in the destination server’s certificate chain usually cause these errors. Stripe requires [TLS](https://docs.stripe.com/security/guide#tls) version `v1.2` or higher. | Perform an [SSL server test](https://www.ssllabs.com/ssltest/) to find issues that might cause this error. |
| (Timed out) ERR | The destination server took too long to respond to the webhook request. | Make sure you defer complex logic and return a successful response immediately in your webhook handling code. |

## Event delivery behaviors

This section helps you understand different behaviors to expect regarding how Stripe sends events to your webhook endpoint.

### Automatic retries

Stripe attempts to deliver events to your destination for up to three days with an exponential back off in live mode. View when the next retry will occur, if applicable, in your event destination’s **Event deliveries** tab.We retry event deliveries created in a sandbox three times over the course of a few hours.If your destination has been disabled or deleted when we attempt a retry, we prevent future retries of that event. However, if you disable and then re-enable the event destination before we’re able to retry, you still see future retry attempts.

### Manual retries

There are two ways to manually retry events:

- In the Stripe Dashboard, click **Resend** when looking at a specific event. This works for up to 15 days after the event creation.
- With the [Stripe CLI](https://docs.stripe.com/cli/events/resend), run the `stripe events resend <event_id> --webhook-endpoint=<endpoint_id>` command. This works for up to 30 days after the event creation.

Manually resending an event that failed to reach a webhook endpoint doesn’t cancel Stripe’s [automatic retry behavior](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#automatic-retries), even if it results in a `2xx` status code. Learn how to [process undelivered webhook events](https://docs.stripe.com/events/manage-webhook-endpoints#process-undelivered-events) to stop future retries.

### Event ordering

Stripe doesn’t guarantee the delivery of events in the order that they’re generated. For example, creating a subscription might generate the following events:

- `customer.subscription.created`
- `invoice.created`
- `invoice.paid`
- `charge.created` (if there’s a charge)

Make sure that your event destination isn’t dependent on receiving events in a specific order. Snapshot events record `created` in seconds, so distinct events can share a timestamp. Don’t use `created` to determine event order or whether you’ve already processed an event. Track [event IDs](https://docs.stripe.com/api/events/object#event_object-id) to identify duplicate deliveries instead.You can also use the API to retrieve any missing objects. For example, you can retrieve the invoice, charge, and subscription objects with the information from `invoice.paid` if you receive this event first.

### API versioning

The API version in your account settings when the event occurs dictates the API version, and therefore the structure of an [Event](https://docs.stripe.com/api/events) sent to your destination. For example, if your account is set to an older API version, such as 2015-02-16, and you change the API version for a specific request with [versioning](https://docs.stripe.com/api#versioning), the [Event](https://docs.stripe.com/api/events) object generated and sent to your destination is still based on the 2015-02-16 API version.You can’t change [Event](https://docs.stripe.com/api/events) objects after creation. For example, if you update a charge, the original charge event remains unchanged. As a result, subsequent updates to your account’s API version don’t retroactively alter existing [Event](https://docs.stripe.com/api/events) objects. Retrieving an older [Event](https://docs.stripe.com/api/events) by calling `/v1/events` using a newer API version also has no impact on the structure of the received event.You can set test event destinations to either your default API version or the latest API version. The [Event](https://docs.stripe.com/api/events) sent to the destination is structured for the event destination’s specified version.

## Best practices for using webhooks

Review these best practices to make sure your webhook endpoints remain secure and function well with your integration.

### Handle duplicate events

Webhook endpoints might occasionally receive the same event more than once. You can guard against duplicated event receipts by logging the [event IDs](https://docs.stripe.com/api/events/object#event_object-id) you’ve processed, and then not processing already-logged events.

In some cases, two separate Event objects are generated and sent. To identify these duplicates, use the ID of the object in `data.object` along with the `event.type`.

### Only listen to event types your integration requires

Configure your webhook endpoints to receive only the types of events required by your integration. Listening for extra events (or all events) puts undue strain on your server and we don’t recommend it.

You can [change the events](https://docs.stripe.com/api/webhook_endpoints/update#update_webhook_endpoint-enabled_events) that a webhook endpoint receives in the Dashboard or with the API.

### Handle events asynchronously

Configure your handler to process incoming events with an asynchronous queue. You might encounter scalability issues if you choose to process events synchronously. Any large spike in webhook deliveries (for example, during the beginning of the month when all subscriptions renew) might overwhelm your endpoint hosts.

Asynchronous queues allow you to process the concurrent events at a rate your system can support.

### Exempt webhook route from CSRF protection

If you’re using Rails, Django, or another web framework, your site might automatically check that every POST request contains a _CSRF token_. This is an important security feature that helps protect you and your users from [cross-site request forgery](https://www.owasp.org/index.php/Cross-Site_Request_Forgery_(CSRF)) attempts. However, this security measure might also prevent your site from processing legitimate events. If so, you might need to exempt the webhooks route from CSRF protection.

Select a language

Rails

Rails

Django

```
class StripeController < ApplicationController
  # If your controller accepts requests other than Stripe webhooks,
  # you'll probably want to use `protect_from_forgery` to add CSRF
  # protection for your application. But don't forget to exempt
  # your webhook route!
  protect_from_forgery except: :webhook

  def webhook
    # Process webhook data in `params`
  end
end
```

### Receive events with an HTTPS server

If you use an HTTPS URL for your webhook endpoint (required in live mode), Stripe validates that the connection to your server is secure before sending your webhook data. For this to work, your server must be correctly configured to support HTTPS with a valid server certificate. Stripe webhooks support only [TLS](https://docs.stripe.com/security/guide#tls) versions v1.2 and v1.3.

### Roll endpoint signing secrets periodically

The secret used for verifying that events come from Stripe is modifiable in the [Webhooks](https://dashboard.stripe.com/webhooks) tab in Workbench. To keep them safe, we recommend that you roll (change) secrets periodically, or when you suspect a compromised secret.

To roll a secret:

1. Click each endpoint in the Workbench [Webhooks](https://dashboard.stripe.com/webhooks) tab that you want to roll the secret for.
2. Navigate to the overflow menu () and click **Roll secret**. You can choose to immediately expire the current secret or delay its expiration for up to 7 days to allow yourself time to update the verification code on your server. During this time, multiple secrets are active for the endpoint. Stripe generates one signature per secret until expiration.

### Verify events are sent from Stripe

Without verification, an attacker could send fake webhook events to your endpoint to trigger actions like fulfilling orders, granting account access, or modifying records. Always verify that webhook events originate from Stripe before acting on them.

Use both of these protections:

- **IP allowlisting**: Stripe sends webhook events from a set list of [IP addresses](https://docs.stripe.com/ips). Configure your server or firewall to only accept webhook requests from these addresses.
- **Signature verification**: Stripe signs every webhook event by including a signature in the `Stripe-Signature` header. Verify this signature using our [official libraries](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#verify-signature) or [manually](https://docs.stripe.com/webhooks?verify=verify-manually#verify-manually) to confirm that the event wasn’t sent or modified by a third party.

The following section describes how to verify webhook signatures:

1. Retrieve your endpoint’s secret.
2. Verify the signature.

#### Retrieving your endpoint’s secret

Use Workbench and go to the [Webhooks](https://dashboard.stripe.com/webhooks) tab to view all your endpoints. Select an endpoint that you want to obtain the secret for, then click **Click to reveal**.

Stripe generates a unique secret key for each endpoint. If you use the same endpoint for both [test and live API keys](https://docs.stripe.com/keys#test-live-modes), the secret is different for each one. Additionally, if you use multiple endpoints, you must obtain a secret for each one you want to verify signatures on. After this setup, Stripe starts to sign each webhook it sends to the endpoint.

#### Verify the signature

Verify with official libraries (recommended)

Verify manually

### Verify webhook signatures with official libraries

We recommend using our official libraries to verify signatures. You perform the verification by providing the event payload, the `Stripe-Signature` header, and the endpoint’s secret. If verification fails, you get an error.

If you get a signature verification error, read our [troubleshooting guide](https://docs.stripe.com/events/manage-webhook-endpoints#signature-errors). An SDK error might reference the `payload` entry in the `Stripe-Signature` header to help diagnose whether the request body changed. This entry is unsigned debugging metadata. Only a valid `v1` HMAC signature authenticates the request and verifies payload integrity.

#### Warning

Stripe requires the raw body of the request to perform signature verification. If you’re using a framework, make sure it doesn’t manipulate the raw body. Any manipulation to the raw body of the request causes the verification to fail.

Select a language

Node.js

Ruby

Python

PHP

Java

Node.js

Go

.NET

```
// Don't put any keys in code. See https://docs.stripe.com/keys-best-practices.
// Find your keys at https://dashboard.stripe.com/apikeys.
const stripe = require('stripe')('sk_test_...');

// If you are testing your webhook locally with the Stripe CLI you
// can find the endpoint's secret by running `stripe listen`
// Otherwise, find your endpoint's secret in your webhook settings in the Developer Dashboard
const endpointSecret = 'whsec_...';

// This example uses Express to receive webhooks
const express = require('express');

const app = express();

// Match the raw body to content type application/json
app.post('/webhook', express.raw({type: 'application/json'}), (request, response) => {
  const sig = request.headers['stripe-signature'];

  let event;

  try {
    event = stripe.webhooks.constructEvent(request.body, sig, endpointSecret);
  }
  catch (err) {
    response.status(400).send(`Webhook Error: ${err.message}`);
    return;
  }

  // Handle the event
  switch (event.type) {
    case 'payment_intent.succeeded':
      const paymentIntent = event.data.object;
      console.log('PaymentIntent was successful!');
      break;
    case 'payment_method.attached':
      const paymentMethod = event.data.object;
      console.log('PaymentMethod was attached to a Customer!');
      break;
    // ... handle other event types
    default:
      console.log(`Unhandled event type ${event.type}`);
  }

  // Return a response to acknowledge receipt of the event
  response.json({received: true});
});

app.listen(4242, () => console.log('Running on port 4242'));
```

### Preventing replay attacks

A [replay attack](https://en.wikipedia.org/wiki/Replay_attack) is when an attacker intercepts a valid payload and its signature, then re-transmits them. To mitigate such attacks, Stripe includes a timestamp in the `Stripe-Signature` header. Because this timestamp is part of the signed payload, it’s also verified by the signature, so an attacker can’t change the timestamp without invalidating the signature. If the signature is valid but the timestamp is too old, you can have your application reject the payload.

Our libraries have a default tolerance of 5 minutes between the timestamp and the current time. You can change this tolerance by providing an additional parameter when verifying signatures. Use Network Time Protocol ( [NTP](https://en.wikipedia.org/wiki/Network_Time_Protocol)) to make sure that your server’s clock is accurate and synchronizes with the time on Stripe’s servers.

#### Common mistake

Don’t use a tolerance value of `0`. Using a tolerance value of `0` disables the recency check entirely.

Stripe generates the timestamp and signature each time we send an event to your endpoint. If Stripe retries an event (for example, your endpoint previously replied with a non-`2xx` status code), then we generate a new signature and timestamp for the new delivery attempt.

### Quickly return a 2xx response

Your [endpoint](https://docs.stripe.com/webhooks#example-endpoint) must quickly return a successful status code (`2xx`) before any complex logic that could cause a timeout. For example, you must return a `200` response before updating a customer’s invoice as paid in your accounting system.

## See also

- [List of thin event types](https://docs.stripe.com/api/v2/core/events/event-types)
- [List of snapshot event types](https://docs.stripe.com/api/events/)
- [Interactive webhook endpoint builder](https://docs.stripe.com/webhooks/quickstart)

[Code quickstart](https://docs.stripe.com/webhooks/quickstart)

On this page

[Set up your endpoint](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#register-webhook "Set up your endpoint")

[Webhook URL format](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#url-format "Webhook URL format")

[Create an event destination for your webhook endpoint](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#create-webhook-endpoint "Create an event destination for your webhook endpoint")

[Test locally without a registered URL](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#local-listener "Test locally without a registered URL")

[Create a handler](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#webhook-endpoint-def "Create a handler")

[Test your handler](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#test-webhook "Test your handler")

[Trigger test events](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#trigger-test-events "Trigger test events")

[Create an event destination for ConnectOptional](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#webhook-connect "Create an event destination for Connect")

[Test Connect locally without a registered URL](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#local-listener-connect "Test Connect locally without a registered URL")

[Create an event destination for OrganizationsOptional](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#webhook-org "Create an event destination for Organizations")

[Unsupported event type behaviors for organization event destinations](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#unsupported-event-type-behaviors-for-organization-event-destinations "Unsupported event type behaviors for organization event destinations")

[Debugging](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#debugging "Debugging")

[View event deliveries](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#view-event-deliveries "View event deliveries")

[Fix HTTP status codes](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#fix-http-status-codes "Fix HTTP status codes")

[Event delivery behaviors](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#behaviors "Event delivery behaviors")

[Automatic retries](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#automatic-retries "Automatic retries")

[Manual retries](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#manual-retries "Manual retries")

[Event ordering](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#event-ordering "Event ordering")

[API versioning](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#api-versioning "API versioning")

[Best practices](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#best-practices "Best practices")

[Handle duplicate events](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#handle-duplicate-events "Handle duplicate events")

[Only listen to event types your integration requires](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#only-listen-to-event-types-your-integration-requires "Only listen to event types your integration requires")

[Handle events asynchronously](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#handle-events-asynchronously "Handle events asynchronously")

[Exempt webhook route from CSRF protection](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#csrf-protection "Exempt webhook route from CSRF protection")

[Receive events with an HTTPS server](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#receive-events-with-an-https-server "Receive events with an HTTPS server")

[Roll endpoint signing secrets periodically](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#roll-endpoint-secrets "Roll endpoint signing secrets periodically")

[Verify events are sent from Stripe](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#verify-events "Verify events are sent from Stripe")

[Verify webhook signatures with official libraries](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#verify-webhook-signatures-with-official-libraries "Verify webhook signatures with official libraries")

[Preventing replay attacks](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#replay-attacks "Preventing replay attacks")

[Quickly return a 2xx response](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#acknowledge-events-immediately "Quickly return a 2xx response")

[See also](https://docs.stripe.com/webhooks?lang=node&snapshot-or-thin=thin#see-also "See also")

StripeM-Inner