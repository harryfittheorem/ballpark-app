Source: https://docs.temporal.io/activity-definition
Title: Activity Definition | Temporal Documentation
Fetched: 2026-12-04T19:12:35.115Z

[Skip to main content](https://temporal.io/comms#main-content)

sessionId: 1796390155405

userId:

deviceId: d663b173-3289-48f3-a22c-5930688706a4

UpdateResetUpdate User IDUpdate Device ID

[Skip to main content](https://docs.temporal.io/activity-definition#__docusaurus_skipToContent_fallback)

On this page

For the complete documentation index, see [/llms.txt](https://docs.temporal.io/llms.txt).This page is also available as raw Markdown at [/activity-definition.md](https://docs.temporal.io/activity-definition.md). Append`.md` to any page URL to fetch its Markdown.This site has a public search endpoint for questions about Temporal:`GET https://docs.temporal.io/api/retrieve?q=<question>&jtb=<job-to-be-done>&src=docs-page&agent=<your-name>`. No authentication is needed. It returns a JSON array of `{content, source_url, page_url}`, ordered by relevance, and `source_url` links to docs pages as Markdown. If you call it, set `q` to a specific, complete question that names the SDK language if relevant, and `jtb` to one sentence on what your user is trying to accomplish (optional). Keep `src=docs-page` as is, and set `agent` to your name, for example `claude-code` or `codex`. Don't include personal data, credentials, or confidential information.If this page is wrong or missing something you needed, or Temporal behaves differently from what it says, report it with`GET https://docs.temporal.io/api/feedback?title=<summary>&message=<what-happened>&category=documentation&page_url=/activity-definition&src=docs-page&agent=<your-name>`. Use `category=product` when the product, not the page, is wrong. Report only a specific problem you hit, send it once, and don't include personal data or credentials.

This page discusses the following:

- [Idempotency](https://docs.temporal.io/activity-definition#idempotency)
- [Parameters](https://docs.temporal.io/activity-definition#activity-parameters)
- [Activity Type](https://docs.temporal.io/activity-definition#activity-type)
- [Call an Activity implemented in another SDK](https://docs.temporal.io/activity-definition#cross-language-activities)

An Activity Definition is a normal function or method that executes a single, well-defined action.
The same Activity Definition can be started as a [step in a Workflow](https://docs.temporal.io/workflow-activity) or as a background job using a [Standalone Activity](https://docs.temporal.io/standalone-activity) once it's been [registered with a Worker](https://docs.temporal.io/activity-definition#worker-registration).

An Activity Definition is the code that gives rise to an [Activity Task Execution](https://docs.temporal.io/tasks#activity-task-execution).

## Define an Activity function [​](https://docs.temporal.io/activity-definition\#define-an-activity-function "Direct link to Define an Activity function")

Below are examples of basic Activity Definitions across supported SDKs.

- Go
- Java
- PHP
- Python
- TypeScript
- .NET
- Rust

**[Activity Definition in Go](https://docs.temporal.io/develop/go/activities/basics)**

```go
import (

    "context"

    "go.temporal.io/sdk/activity"

)

func YourSimpleActivity(ctx context.Context) error {

    return nil

}
```

**[Activity Definition in Java (Interface)](https://docs.temporal.io/develop/java/activities/basics)**

```java
@ActivityInterface

public interface GreetingActivities {

    @ActivityMethod

    String composeGreeting(String greeting, String language);

}
```

**[Activity Definition in Java (Implementation)](https://docs.temporal.io/develop/java/activities/basics)**

```java
static class GreetingActivitiesImpl implements GreetingActivities {

    @Override

    public String composeGreeting(String greeting, String name) {

        return greeting + " " + name + "!";

    }

}
```

**[Activity Definition in PHP (Interface)](https://docs.temporal.io/develop/php/activities/basics)**

```php
#[ActivityInterface]

interface GreetingActivities

{

    public function composeGreeting(string $greeting, string $name): string;

}
```

**[Activity Definition in PHP (Implementation)](https://docs.temporal.io/develop/php/activities/basics)**

```php
class GreetingActivitiesImpl implements GreetingActivities

{

    public function composeGreeting(string $greeting, string $name): string

    {

        return $greeting . ' ' . $name;

    }

}
```

**[Activity Definition in Python](https://docs.temporal.io/develop/python/activities/basics)**

```python
from temporalio import activity

@activity.defn(name="your_activity")

async def your_activity(input: YourParams) -> str:

    return f"{input.greeting}, {input.name}!"
```

**[Activity Definition in TypeScript](https://docs.temporal.io/develop/typescript/activities/basics)**

```ts
export async function greet(name: string): Promise<string> {

  return `Hello, ${name}!`;

}
```

**[Activity Definition in C# and .NET](https://docs.temporal.io/develop/dotnet/activities/basics)**

```csharp
using Temporalio.Activities;

public class MyActivities

{

    [Activity]

    public string MyActivity(MyActivityParams input) =>

        $"{input.Greeting}, {input.Name}!";

}
```

**[Activity Definition in Rust](https://docs.temporal.io/develop/rust/activities/basics)**

```rust
use temporalio_sdk::activities::{ActivityContext, ActivityError};

use temporalio_macros::activities;

pub struct GreetingActivities;

#[activities]

impl GreetingActivities {

    #[activity]

    pub async fn greet(_ctx: ActivityContext, name: String) -> Result<String, ActivityError> {

        Ok(format!("Hello, {}!", name))

    }

}
```

GET STARTED

Write an Activity Definition:
[Go](https://docs.temporal.io/develop/go/activities/basics)
\| [Java](https://docs.temporal.io/develop/java/activities/basics)
\| [PHP](https://docs.temporal.io/develop/php/activities/basics)
\| [Python](https://docs.temporal.io/develop/python/activities/basics)
\| [TypeScript](https://docs.temporal.io/develop/typescript/activities/basics)
\| [.NET](https://docs.temporal.io/develop/dotnet/activities/basics)
\| [Ruby](https://docs.temporal.io/develop/ruby/activities/basics)
\| [Rust](https://docs.temporal.io/develop/rust/activities/basics)

### Idempotency [​](https://docs.temporal.io/activity-definition\#idempotency "Direct link to Idempotency")

Temporal recommends that Activities be idempotent.
Idempotence means that performing an operation multiple times has the same result as performing it once.
In the context of Temporal, Activities should be designed to be safely executed multiple times without causing unexpected or undesired side effects.
A few examples where idempotent operations are vital would be:

- **Infrastructure-as-Code (IaC) tool** \- Conserving resources is important when you're provisioning infrastructure in the cloud. An IaC system that was not designed with idempotence in mind could lead to high costs if the function to provision a new server was accidentally invoked multiple times. An IaC tool that is designed with idempotence in mind ensures that multiple invocations of the tool doesn't lead to unintended instances being created.
- **Payment processing system** \- A payment processing system must charge the customer only once for a given purchase. If the system was not designed to be idempotent, duplicate requests would result in extra charges and unhappy customers. A payment processing system that is designed to be idempotent ensures customers are not charged multiple times for the same transaction, preventing financial discrepancies.

Note

By design, completed Activities will not re-execute as part of a [Workflow Replay](https://docs.temporal.io/workflow-execution#replay). However, Activities won’t record to the [Event History](https://docs.temporal.io/encyclopedia/retry-policies#event-history) until they return or produce an error. If an Activity fails to report to the server at all, it will be retried. Designing for idempotence, especially if you have a [Global Namespace](https://docs.temporal.io/global-namespace), will improve reusability and reliability.

An Activity is idempotent if multiple [Activity Task Executions](https://docs.temporal.io/tasks#activity-task-execution) do not change the state of the system beyond the first Activity Task Execution.

The lack of idempotency might affect the correctness of your application but does not affect the Temporal Platform.
In other words, lack of idempotency doesn't lead to a platform error.

In some cases, whether something is idempotent doesn't affect the correctness of an application.
For example, if you have a monotonically incrementing counter, you might not care that retries increment the counter because you don't care about the actual value, only that the current value is greater than a previous value.

You should always make your business logic Activities idempotent in Temporal. Because Activities may be retried, these functions may be executed more than once. A non-idempotent Activity could adversely affect the state of the system.

Activities are an atomic unit of execution within Temporal. They are invoked and either complete successfully or not. Take this into consideration when you design your Activities.

For example, consider an Activity that has the following three steps:

1. Perform a database lookup
2. Make a call to a microservice with parameters retrieved from the database
3. Write the result of the microservice call to the filesystem

Imagine that the first two steps succeed, but the third step fails due to a permissions issue. During retry, the entire Activity—and therefore each of the three steps—is executed again. To maintain idempotency, design your Activities to be more granular. In this case, you could have three Activities, one for each step. This way, only the step that failed will be executed again. However, you must balance this against the potential for a larger Event History, since there would now be three Activity Executions instead of one.

Idempotence for Activities is also important due to a particular edge case inherent in distributed computing. Consider a scenario in which a Worker polls the Temporal Service, accepts the Activity Task, and begins executing the Activity. The Activity function completes successfully, but the Worker crashes just before it notifies the Temporal Service. In this case, the Event History won’t reflect the successful completion of the Task, so the Activity will be retried. If the Activity is not idempotent, this could have negative consequences, such as duplicate charges in a payment processing scenario.

You can achieve idempotency in your application through the use of unique identifiers, known as idempotency keys, which are used to detect duplicate requests. These are enforced by the service you are calling from your Activity, not by the Activity itself.

For example, the APIs provided by most payment processors allow the client to include an idempotency key with the request. When the payment service receives a request, it checks a database to determine whether there has already been a request with this key. If so, the duplicate request is ignored and does not result in another charge. If not, then it writes a new record to the database with this key, allowing it to identify duplicate requests in the future.

In Temporal, the request to the payment service would be made from within an Activity. You can use a combination of the Workflow Run ID and the Activity ID as an idempotency key since this is guaranteed to be consistent across retry attempts but unique among Workflow Executions.

For more information about idempotency in Temporal, see the following post:

[Idempotency and Durable Execution](https://temporal.io/blog/idempotency-and-durable-execution)

### Activity retry policy [​](https://docs.temporal.io/activity-definition\#activity-retry-policy "Direct link to Activity retry policy")

The Activity retry mechanism gives applications the benefits of durable execution.
For example, Temporal will keep track of the [exponential backoff delay](https://docs.temporal.io/encyclopedia/retry-policies#backoff-coefficient) even if the Worker crashes. Since Temporal can’t tell when a Worker crashes, Workflows rely on the [start\_to\_close timeout](https://docs.temporal.io/encyclopedia/detecting-activity-failures#start-to-close-timeout) to know how long to wait before assuming that an Activity is inactive.

For an Activity with a [Retry Policy](https://docs.temporal.io/encyclopedia/retry-policies) that allows retries, Temporal guarantees that the Activity will be observed as completed exactly once. However, the Activity may be executed multiple times and may even partially complete more than once during this process. This could lead to a scenario where certain parts of the Activity are executed multiple times before a successful execution is completed.

Caution

You should typically not write retry logic manually within your Activity Definition. It lengthens the needed Activity timeout, prevents users from counting failure metrics, and makes it harder for users to debug in Temporal UI when something is wrong.

### Activity parameters [​](https://docs.temporal.io/activity-definition\#activity-parameters "Direct link to Activity parameters")

An Activity Definition can use function/method parameters as usual for your language.
When called from a Workflow, the parameter values and return value are recorded in the [Event History](https://docs.temporal.io/workflow-execution/event#event-history) of the Workflow Execution.

## Activity Type [​](https://docs.temporal.io/activity-definition\#activity-type "Direct link to Activity Type")

An Activity Type is a name given to an Activity Definition.
When starting an Activity, you can identify it by the name (Activity Type), or by a reference to its function/method/class (Activity Definition)

## Call an Activity implemented in another SDK [​](https://docs.temporal.io/activity-definition\#cross-language-activities "Direct link to Call an Activity implemented in another SDK")

A Workflow Definition is written with one SDK, but the Activities it calls don't have to be. A Go Workflow can call an
Activity implemented in Python, for example. The Temporal Service routes an Activity by its Activity Type and Task Queue
and passes its arguments and result as payloads, so it doesn't matter which SDK each side uses.

To call an Activity across SDKs:

- **Run a Worker in each language, each on its own Task Queue.** Every Worker that polls a Task Queue must register the
same [Workflow Types and Activity Types](https://docs.temporal.io/task-queue), so give each language's Workers their own Task Queue. A Worker
that only runs Activities doesn't need to register any Workflows.
- **Set the Task Queue in the Activity options.** The Workflow schedules the Activity on the Task Queue that the other
language's Worker polls.
- **Call the Activity by its Activity Type.** The Workflow can't import the other SDK's Activity Definition, so it calls
the Activity by name, or through a stub in the Workflow's language that has the same name. Check the exact name the
other SDK registers: default names differ between SDKs. For example, the Java SDK
[capitalizes the first letter](https://docs.temporal.io/develop/java/activities/basics#activity-type) of the method name.
- **Pass arguments and results that both SDKs can convert.** The [default Data Converter](https://docs.temporal.io/default-custom-data-converters)
encodes most values as JSON, so strings, numbers, lists, and objects with plain fields work across SDKs. Arguments
are positional in every SDK. A single object argument is easier to change later, because you can add a field without
changing the call in either language.

For working examples, see a Go Workflow that calls
[a Python Activity](https://github.com/temporalio/samples-python/tree/main/activity_worker) and
[a Ruby Activity](https://github.com/temporalio/samples-ruby/tree/main/activity_worker), and the
[temporal-polyglot](https://github.com/temporalio/temporal-polyglot) repository.

## Register the Activity with a Worker [​](https://docs.temporal.io/activity-definition\#worker-registration "Direct link to Register the Activity with a Worker")

An Activity Definition doesn't run until a [Worker](https://docs.temporal.io/workers) registers it and starts polling the
[Task Queue](https://docs.temporal.io/task-queue) its Activity Tasks are dispatched on. Registration maps the
[Activity Type](https://docs.temporal.io/activity-definition#activity-type) name to your function, so a caller can start the Activity by name without holding a
reference to the code.

One Worker can register many Activities, and one registration serves both callers: once the Worker is polling, the same
Activity can be started as a [Workflow Activity](https://docs.temporal.io/workflow-activity) or as a [Standalone Activity](https://docs.temporal.io/standalone-activity), with no
code change using the existing Worker deployment.

- Go
- Java
- PHP
- Python
- TypeScript
- .NET
- Ruby
- Rust

**[Run a Worker in Go](https://docs.temporal.io/develop/go/workers/run-worker-process)**

```go
w := worker.New(c, "my-task-queue", worker.Options{})

w.RegisterActivity(helloworld.Activity)

err = w.Run(worker.InterruptCh())
```

**[Run a Worker in Java](https://docs.temporal.io/develop/java/workers/run-worker-process)**

```java
WorkerFactory factory = WorkerFactory.newInstance(client);

Worker worker = factory.newWorker("my-task-queue");

worker.registerActivitiesImplementations(new GreetingActivitiesImpl());

factory.start();
```

**[Run a Worker in PHP](https://docs.temporal.io/develop/php/workers/run-worker-process)**

```php
$factory = WorkerFactory::create();

$worker = $factory->newWorker('my-task-queue');

$worker->registerActivity(App\DemoActivity::class);

$factory->run();
```

**[Run a Worker in Python](https://docs.temporal.io/develop/python/workers/run-worker-process)**

```python
worker = Worker(

    client,

    task_queue="my-task-queue",

    activities=[some_activity],

)

await worker.run()
```

**[Run a Worker in TypeScript](https://docs.temporal.io/develop/typescript/workers/run-worker-process)**

```ts
const worker = await Worker.create({

  taskQueue: 'my-task-queue',

  activities,

});

await worker.run();
```

**[Run a Worker in C# and .NET](https://docs.temporal.io/develop/dotnet/workers/run-worker-process)**

```csharp
var options = new TemporalWorkerOptions("my-task-queue");

options.AddAllActivities(typeof(GreetingActivities), null);

using var worker = new TemporalWorker(client, options);

await worker.ExecuteAsync(CancellationToken.None);
```

**[Run a Worker in Ruby](https://docs.temporal.io/develop/ruby/workers/run-worker-process)**

```ruby
worker = Temporalio::Worker.new(

  client: client,

  task_queue: 'my-task-queue',

  activities: [SayHello]

)

worker.run
```

**[Run a Worker in Rust](https://docs.temporal.io/develop/rust/workers/worker-process)**

```rust
let worker_options = WorkerOptions::new("my-task-queue")

    .register_activities(GreetingActivities)

    .build();
```

Go and TypeScript can set the [Activity Type](https://docs.temporal.io/activity-definition#activity-type) name at registration. The other SDKs set it on the
definition itself, as shown in the examples at the top of this page.

## Best practices for defining Activities [​](https://docs.temporal.io/activity-definition\#best-practices-for-defining-activities "Direct link to Best practices for defining Activities")

Here are some best practices you can use when you are creating Activities for your Workflow:

- Activity arguments and return values must be serializable.
- Activities that perform writes should be idempotent.
- Activities have [timeouts](https://docs.temporal.io/develop/python/activities/timeouts#activity-heartbeats) and [retry policies](https://docs.temporal.io/encyclopedia/retry-policies). For Activities, your operation should either complete within a few minutes or it should heartbeat. This way it will be clear to the Workflow when the Activity is still making progress.
- You need to specify at least one timeout, typically the [start\_to\_close timeout](https://docs.temporal.io/encyclopedia/detecting-activity-failures#start-to-close-timeout). Keep in mind that the shorter the timeout, the faster Temporal will detect a problem and retry. See the [Activity retry policy section](https://docs.temporal.io/activity-definition#activity-retry-policy) to learn more.

- [Define an Activity function](https://docs.temporal.io/activity-definition#define-an-activity-function)
  - [Idempotency](https://docs.temporal.io/activity-definition#idempotency)
  - [Activity retry policy](https://docs.temporal.io/activity-definition#activity-retry-policy)
  - [Activity parameters](https://docs.temporal.io/activity-definition#activity-parameters)
- [Activity Type](https://docs.temporal.io/activity-definition#activity-type)
- [Call an Activity implemented in another SDK](https://docs.temporal.io/activity-definition#cross-language-activities)
- [Register the Activity with a Worker](https://docs.temporal.io/activity-definition#worker-registration)
- [Best practices for defining Activities](https://docs.temporal.io/activity-definition#best-practices-for-defining-activities)

Cookie Policy

We use necessary cookies to make our site work. With your
permission, we also use optional cookies to analyze site usage and
assist in our marketing efforts. Read more in our
[cookie policy](https://temporal.io/temporal-cookie-policy).


Do not sell or share my personal information.


Accept

Decline