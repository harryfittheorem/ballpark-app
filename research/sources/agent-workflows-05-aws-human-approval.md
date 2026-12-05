Source: https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-human-approval.html
Title: Deploying a workflow that waits for human approval in Step Functions - AWS Step Functions
Fetched: 2026-12-04T19:13:06.017Z

## Select your cookie preferences

We use essential cookies and similar tools that are necessary to provide our site and services. We use performance cookies to collect anonymous statistics, so we can understand how customers use our site and make improvements. Essential cookies cannot be deactivated, but you can choose “Customize” or “Decline” to decline performance cookies.

If you agree, AWS and approved third parties will also use cookies to provide useful site features, remember your preferences, and display relevant content, including relevant advertising. To accept or decline all non-essential cookies, choose “Accept” or “Decline.” To make more detailed choices, choose “Customize.”

AcceptDeclineCustomize

## Customize cookie preferences

We use cookies and similar tools (collectively, "cookies") for the following purposes.

### Essential

Essential cookies are necessary to provide our site and services and cannot be deactivated. They are usually set in response to your actions on the site, such as setting your privacy preferences, signing in, or filling in forms.

Allowed

### Performance

Performance cookies provide anonymous statistics about how customers navigate our site so we can improve site experience and performance. Approved third parties may perform analytics on our behalf, but they cannot use the data for their own purposes.

Allowed

### Functional

Functional cookies help us provide useful site features, remember your preferences, and display relevant content. Approved third parties may set these cookies to provide certain site features. If you do not allow these cookies, then some or all of these services may not function properly.

Allowed

### Advertising

Advertising cookies may be set through our site by us or our advertising partners and help us deliver relevant marketing content. If you do not allow these cookies, you will experience less relevant advertising.

Allowed

Blocking some types of cookies may impact your experience of our sites. You may review and change your choices at any time by selecting Cookie preferences in the footer of this site. We and selected third-parties use cookies or similar technologies as specified in the [AWS Cookie Notice](https://aws.amazon.com/legal/cookies/).

CancelSave preferences

## Your privacy choices

We and our advertising partners (“we”) may use information we collect from or about you to show you ads on other websites and online services. Under certain laws, this activity is referred to as “cross-context behavioral advertising” or “targeted advertising.”

To opt out of our use of cookies or similar technologies to engage in these activities, select “Opt out of cross-context behavioral ads” and “Save preferences” below. If you clear your browser cookies or visit this site from a different device or browser, you will need to make your selection again. For more information about cookies and how we use them, read our [Cookie Notice](https://aws.amazon.com/legal/cookies/).

Allow cross-context behavioral adsOpt out of cross-context behavioral ads

To opt out of the use of other identifiers, such as contact information, for these activities, fill out the form [here](https://pulse.aws/application/ZRPLWLL6?p=0).

For more information about how AWS handles your information, read the [AWS Privacy Notice](https://aws.amazon.com/privacy/).

CancelSave preferences

## Unable to save cookie preferences

We will only store essential cookies at this time, because we were unable to save your cookie preferences.

If you want to change your cookie preferences, try again later using the link in the AWS console footer, or contact support if the problem persists.

Dismiss

# Deploying a workflow that waits for human approval in Step Functions

[PDF](https://docs.aws.amazon.com/pdfs/step-functions/latest/dg/step-functions-dg.pdf#tutorial-human-approval "Download PDF")

[RSS](https://docs.aws.amazon.com/step-functions/latest/dg/recent-updates.rss "Subscribe to RSS")

[Markdown](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-human-approval.md "Download Markdown")

Agent SetupUp-to-date AWS docs, tested procedures, and IAM guardrails via a single setup prompt in your AI coding agent.

Focus mode

Deploying a workflow that waits for human approval in Step Functions - AWS Step Functions

[Open PDF](https://docs.aws.amazon.com/pdfs/step-functions/latest/dg/step-functions-dg.pdf#tutorial-human-approval "Open PDF")

[Step 1: Create a Template](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-human-approval.html#human-approval-deploy) [Step 2: Create a stack](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-human-approval.html#human-approval-create-stack) [Step 3: Approve the SNS\\
subscription](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-human-approval.html#human-approval-approve-sub) [Step 4: Run the state machine](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-human-approval.html#human-approval-run) [Template Source Code](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-human-approval.html#human-approval-yaml)

This tutorial shows you how to deploy a human approval project that allows an AWS Step Functions
execution to pause during a task, and wait for a user to respond to an email. The workflow
progresses to the next state once the user has approved the task to proceed.

Deploying the CloudFormation stack included in this tutorial will create all necessary resources,
including:

- Amazon API Gateway resources

- An AWS Lambda functions

- An AWS Step Functions state machine

- An Amazon Simple Notification Service email topic

- Related AWS Identity and Access Management roles and permissions


Note

You will need to provide a valid email address that you have access to when you create the CloudFormation stack.

For more information, see [Working with\\
CloudFormation Templates](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/template-guide.html) and the `AWS::StepFunctions::StateMachine` resource in the
_AWS CloudFormation User Guide_.

## Step 1: Create an CloudFormation template

1. Copy the example code from the [CloudFormation Template Source Code](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-human-approval.html#human-approval-yaml) section.

2. Paste the source of the CloudFormation template into a file on your local machine.

For this example the file is called `human-approval.yaml`.


## Step 2: Create a stack

1. Log into the [CloudFormation console](https://console.aws.amazon.com/cloudformation/home).

2. Choose **Create Stack**, and then choose **With new resources (standard)**.

3. On the **Create stack** page, do the following:
1. In the **Prerequisite - Prepare template** section, make sure **Template is ready** is selected.

2. In the **Specify template** section, choose **Upload a template file** and then choose **Choose file** to
       upload the `human-approval.yaml` file you created earlier that includes the [template source \\
       code](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-human-approval.html#human-approval-yaml).
4. Choose **Next**.

5. On the **Specify stack details** page, do the following:
1. For **Stack name**, enter a name for your stack.

2. Under **Parameters**, enter a valid email address. You'll use this email address to subscribe to the Amazon SNS topic.
6. Choose **Next**, and then choose **Next** again.

7. On the **Review** page, choose **I acknowledge that CloudFormation might create IAM resources** and then choose
    **Create**.

CloudFormation begins to create your stack and displays the **CREATE\_IN\_PROGRESS** status. When the process is complete, CloudFormation displays the
    **CREATE\_COMPLETE** status.

8. (Optional) To display the resources in your stack, select the stack and choose the **Resources** tab.


## Step 3: Approve the Amazon SNS subscription

Once the Amazon SNS topic is created, you will receive an email requesting that you confirm
subscription.

1. Open the email account you provided when you created the CloudFormation stack.

2. Open the message **AWS Notification - Subscription Confirmation**
    from **no-reply@sns.amazonaws.com**

The email will list the Amazon Resource Name for the Amazon SNS topic, and a confirmation link.

3. Choose the **confirm subscription** link.

![Illustrative screenshot of a subscription confirmation email.](https://docs.aws.amazon.com/images/step-functions/latest/dg/images/tutorial-human-approval-sub-conf.png)


## Step 4: Run the state machine

1. On the **HumanApprovalLambdaStateMachine** page, choose **Start execution**.

The **Start execution** dialog box is displayed.

2. In the **Start execution** dialog box, do the following:
1. (Optional) Enter a custom execution name to override the generated default.





      Non-ASCII names and logging







      Step Functions accepts names for state machines, executions, activities, and labels that contain non-ASCII characters. Because such characters will prevent Amazon CloudWatch from logging data, we recommend using only ASCII characters so you can track Step Functions metrics.

2. In the **Input** box, enter the following JSON input to run your workflow.


      ```

      {
          "Comment": "Testing the human approval tutorial."
      }
      ```

3. Choose **Start execution**.

      The **ApprovalTest** state machine execution starts, and pauses at the **Lambda Callback** task.

4. The Step Functions console directs you to a page that's titled with your execution ID. This page is known as the _Execution Details_ page. On this page, you can review the execution results as the execution progresses or after it's complete.

      To review the execution results, choose individual states on the **Graph view**, and then choose the individual tabs on the [Step details](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-view-execution-details.html#exec-details-intf-step-details) pane to view each state's details including input, output, and definition respectively. For details about the execution information you can view on the _Execution Details_ page, see [Execution details overview](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-view-execution-details.html#exec-details-interface-overview).

      ![Execution waiting for callback](https://docs.aws.amazon.com/images/step-functions/latest/dg/images/tutorial-human-approval-pause.png)
3. In the email account you used for the Amazon SNS topic earlier, open the message with the subject **Required approval from AWS Step Functions**.

The message includes separate URLs for **Approve** and **Reject**.

4. Choose the **Approve** URL.

The workflow continues based on your choice.

![Execution waiting for callback](https://docs.aws.amazon.com/images/step-functions/latest/dg/images/tutorial-human-approval-continue.png)


## CloudFormation Template Source Code

Use this AWS CloudFormation template to deploy an example of a human approval process
workflow.

```

AWSTemplateFormatVersion: "2010-09-09"
Description: "AWS Step Functions Human based task example. It sends an email with an HTTP URL for approval."
Parameters:
  Email:
    Type: String
    AllowedPattern: "^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\\.[a-zA-Z0-9-.]+$"
    ConstraintDescription: Must be a valid email address.
Resources:
  # Begin API Gateway Resources
  ExecutionApi:
    Type: "AWS::ApiGateway::RestApi"
    Properties:
      Name: "Human approval endpoint"
      Description: "HTTP Endpoint backed by API Gateway and Lambda"
      FailOnWarnings: true

  ExecutionResource:
    Type: 'AWS::ApiGateway::Resource'
    Properties:
      RestApiId: !Ref ExecutionApi
      ParentId: !GetAtt "ExecutionApi.RootResourceId"
      PathPart: execution

  ExecutionMethod:
    Type: "AWS::ApiGateway::Method"
    Properties:
      AuthorizationType: NONE
      HttpMethod: GET
      Integration:
        Type: AWS
        IntegrationHttpMethod: POST
        Uri: !Sub "arn:aws:apigateway:${AWS::Region}:lambda:path/2015-03-31/functions/${LambdaApprovalFunction.Arn}/invocations"
        IntegrationResponses:
          - StatusCode: 302
            ResponseParameters:
              method.response.header.Location: "integration.response.body.headers.Location"
        RequestTemplates:
          application/json: |
            {
              "body" : $input.json('$'),
              "headers": {
                #foreach($header in $input.params().header.keySet())
                "$header": "$util.escapeJavaScript($input.params().header.get($header))" #if($foreach.hasNext),#end

                #end
              },
              "method": "$context.httpMethod",
              "params": {
                #foreach($param in $input.params().path.keySet())
                "$param": "$util.escapeJavaScript($input.params().path.get($param))" #if($foreach.hasNext),#end

                #end
              },
              "query": {
                #foreach($queryParam in $input.params().querystring.keySet())
                "$queryParam": "$util.escapeJavaScript($input.params().querystring.get($queryParam))" #if($foreach.hasNext),#end

                #end
              }
            }
      ResourceId: !Ref ExecutionResource
      RestApiId: !Ref ExecutionApi
      MethodResponses:
        - StatusCode: 302
          ResponseParameters:
            method.response.header.Location: true

  ApiGatewayAccount:
    Type: 'AWS::ApiGateway::Account'
    Properties:
      CloudWatchRoleArn: !GetAtt "ApiGatewayCloudWatchLogsRole.Arn"

  ApiGatewayCloudWatchLogsRole:
    Type: 'AWS::IAM::Role'
    Properties:
      AssumeRolePolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Effect: Allow
            Principal:
              Service:
                - apigateway.amazonaws.com
            Action:
              - 'sts:AssumeRole'
      Policies:
        - PolicyName: ApiGatewayLogsPolicy
          PolicyDocument:
            Version: 2012-10-17
            Statement:
              - Effect: Allow
                Action:
                  - "logs:*"
                Resource: !Sub "arn:${AWS::Partition}:logs:*:*:*"

  ExecutionApiStage:
    DependsOn:
      - ApiGatewayAccount
    Type: 'AWS::ApiGateway::Stage'
    Properties:
      DeploymentId: !Ref ApiDeployment
      MethodSettings:
        - DataTraceEnabled: true
          HttpMethod: '*'
          LoggingLevel: INFO
          ResourcePath: /*
      RestApiId: !Ref ExecutionApi
      StageName: states

  ApiDeployment:
    Type: "AWS::ApiGateway::Deployment"
    DependsOn:
      - ExecutionMethod
    Properties:
      RestApiId: !Ref ExecutionApi
      StageName: DummyStage
  # End API Gateway Resources

  # Begin
  # Lambda that will be invoked by API Gateway
  LambdaApprovalFunction:
    Type: 'AWS::Lambda::Function'
    Properties:
      Code:
        ZipFile:
          Fn::Sub: |
            const { SFN: StepFunctions } = require("@aws-sdk/client-sfn");
            var redirectToStepFunctions = function(lambdaArn, statemachineName, executionName, callback) {
              const lambdaArnTokens = lambdaArn.split(":");
              const partition = lambdaArnTokens[1];
              const region = lambdaArnTokens[3];
              const accountId = lambdaArnTokens[4];

              console.log("partition=" + partition);
              console.log("region=" + region);
              console.log("accountId=" + accountId);

              const executionArn = "arn:" + partition + ":states:" + region + ":" + accountId + ":execution:" + statemachineName + ":" + executionName;
              console.log("executionArn=" + executionArn);

              const url = "https://console.aws.amazon.com/states/home?region=" + region + "#/executions/details/" + executionArn;
              callback(null, {
                  statusCode: 302,
                  headers: {
                    Location: url
                  }
              });
            };

            exports.handler = (event, context, callback) => {
              console.log('Event= ' + JSON.stringify(event));
              const action = event.query.action;
              const taskToken = event.query.taskToken;
              const statemachineName = event.query.sm;
              const executionName = event.query.ex;

              const stepfunctions = new StepFunctions();

              var message = "";

              if (action === "approve") {
                message = { "Status": "Approved! Task approved by ${Email}" };
              } else if (action === "reject") {
                message = { "Status": "Rejected! Task rejected by ${Email}" };
              } else {
                console.error("Unrecognized action. Expected: approve, reject.");
                callback({"Status": "Failed to process the request. Unrecognized Action."});
              }

              stepfunctions.sendTaskSuccess({
                output: JSON.stringify(message),
                taskToken: event.query.taskToken
              })
              .then(function(data) {
                redirectToStepFunctions(context.invokedFunctionArn, statemachineName, executionName, callback);
              }).catch(function(err) {
                console.error(err, err.stack);
                callback(err);
              });
            }
      Description: Lambda function that callback to AWS Step Functions
      FunctionName: LambdaApprovalFunction
      Handler: index.handler
      Role: !GetAtt "LambdaApiGatewayIAMRole.Arn"
      Runtime: nodejs18.x

  LambdaApiGatewayInvoke:
    Type: "AWS::Lambda::Permission"
    Properties:
      Action: "lambda:InvokeFunction"
      FunctionName: !GetAtt "LambdaApprovalFunction.Arn"
      Principal: "apigateway.amazonaws.com"
      SourceArn: !Sub "arn:aws:execute-api:${AWS::Region}:${AWS::AccountId}:${ExecutionApi}/*"

  LambdaApiGatewayIAMRole:
    Type: "AWS::IAM::Role"
    Properties:
      AssumeRolePolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Action:
              - "sts:AssumeRole"
            Effect: "Allow"
            Principal:
              Service:
                - "lambda.amazonaws.com"
      Policies:
        - PolicyName: CloudWatchLogsPolicy
          PolicyDocument:
            Statement:
              - Effect: Allow
                Action:
                  - "logs:*"
                Resource: !Sub "arn:${AWS::Partition}:logs:*:*:*"
        - PolicyName: StepFunctionsPolicy
          PolicyDocument:
            Statement:
              - Effect: Allow
                Action:
                  - "states:SendTaskFailure"
                  - "states:SendTaskSuccess"
                Resource: "*"
  # End Lambda that will be invoked by API Gateway

  # Begin state machine that publishes to Lambda and sends an email with the link for approval
  HumanApprovalLambdaStateMachine:
    Type: AWS::StepFunctions::StateMachine
    Properties:
      RoleArn: !GetAtt LambdaStateMachineExecutionRole.Arn
      DefinitionString:
        Fn::Sub: |
          {
              "StartAt": "Lambda Callback",
              "TimeoutSeconds": 3600,
              "States": {
                  "Lambda Callback": {
                      "Type": "Task",
                      "Resource": "arn:${AWS::Partition}:states:::lambda:invoke.waitForTaskToken",
                      "Parameters": {
                        "FunctionName": "${LambdaHumanApprovalSendEmailFunction.Arn}",
                        "Payload": {
                          "ExecutionContext.$": "$$",
                          "APIGatewayEndpoint": "https://${ExecutionApi}.execute-api.${AWS::Region}.amazonaws.com/states"
                        }
                      },
                      "Next": "ManualApprovalChoiceState"
                  },
                  "ManualApprovalChoiceState": {
                    "Type": "Choice",
                    "Choices": [\
                      {\
                        "Variable": "$.Status",\
                        "StringEquals": "Approved! Task approved by ${Email}",\
                        "Next": "ApprovedPassState"\
                      },\
                      {\
                        "Variable": "$.Status",\
                        "StringEquals": "Rejected! Task rejected by ${Email}",\
                        "Next": "RejectedPassState"\
                      }\
                    ]
                  },
                  "ApprovedPassState": {
                    "Type": "Pass",
                    "End": true
                  },
                  "RejectedPassState": {
                    "Type": "Pass",
                    "End": true
                  }
              }
          }

  SNSHumanApprovalEmailTopic:
    Type: AWS::SNS::Topic
    Properties:
      Subscription:
        -
           Endpoint: !Sub ${Email}
           Protocol: email

  LambdaHumanApprovalSendEmailFunction:
    Type: "AWS::Lambda::Function"
    Properties:
      Handler: "index.lambda_handler"
      Role: !GetAtt LambdaSendEmailExecutionRole.Arn
      Runtime: "nodejs18.x"
      Timeout: "25"
      Code:
        ZipFile:
          Fn::Sub: |
            console.log('Loading function');
            const { SNS } = require("@aws-sdk/client-sns");
            exports.lambda_handler = (event, context, callback) => {
                console.log('event= ' + JSON.stringify(event));
                console.log('context= ' + JSON.stringify(context));

                const executionContext = event.ExecutionContext;
                console.log('executionContext= ' + executionContext);

                const executionName = executionContext.Execution.Name;
                console.log('executionName= ' + executionName);

                const statemachineName = executionContext.StateMachine.Name;
                console.log('statemachineName= ' + statemachineName);

                const taskToken = executionContext.Task.Token;
                console.log('taskToken= ' + taskToken);

                const apigwEndpint = event.APIGatewayEndpoint;
                console.log('apigwEndpint = ' + apigwEndpint)

                const approveEndpoint = apigwEndpint + "/execution?action=approve&ex=" + executionName + "&sm=" + statemachineName + "&taskToken=" + encodeURIComponent(taskToken);
                console.log('approveEndpoint= ' + approveEndpoint);

                const rejectEndpoint = apigwEndpint + "/execution?action=reject&ex=" + executionName + "&sm=" + statemachineName + "&taskToken=" + encodeURIComponent(taskToken);
                console.log('rejectEndpoint= ' + rejectEndpoint);

                const emailSnsTopic = "${SNSHumanApprovalEmailTopic}";
                console.log('emailSnsTopic= ' + emailSnsTopic);

                var emailMessage = 'Welcome! \n\n';
                emailMessage += 'This is an email requiring an approval for a step functions execution. \n\n'
                emailMessage += 'Check the following information and click "Approve" link if you want to approve. \n\n'
                emailMessage += 'Execution Name -> ' + executionName + '\n\n'
                emailMessage += 'Approve ' + approveEndpoint + '\n\n'
                emailMessage += 'Reject ' + rejectEndpoint + '\n\n'
                emailMessage += 'Thanks for using Step functions!'

                const sns = new SNS();
                var params = {
                  Message: emailMessage,
                  Subject: "Required approval from AWS Step Functions",
                  TopicArn: emailSnsTopic
                };

                sns.publish(params)
                  .then(function(data) {
                    console.log("MessageID is " + data.MessageId);
                    callback(null);
                  }).catch(
                    function(err) {
                    console.error(err, err.stack);
                    callback(err);
                  });
            }

  LambdaStateMachineExecutionRole:
    Type: "AWS::IAM::Role"
    Properties:
      AssumeRolePolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Effect: Allow
            Principal:
              Service: states.amazonaws.com
            Action: "sts:AssumeRole"
      Policies:
        - PolicyName: InvokeCallbackLambda
          PolicyDocument:
            Statement:
              - Effect: Allow
                Action:
                  - "lambda:InvokeFunction"
                Resource:
                  - !Sub "${LambdaHumanApprovalSendEmailFunction.Arn}"

  LambdaSendEmailExecutionRole:
    Type: "AWS::IAM::Role"
    Properties:
      AssumeRolePolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Effect: Allow
            Principal:
              Service: lambda.amazonaws.com
            Action: "sts:AssumeRole"
      Policies:
        - PolicyName: CloudWatchLogsPolicy
          PolicyDocument:
            Statement:
              - Effect: Allow
                Action:
                  - "logs:CreateLogGroup"
                  - "logs:CreateLogStream"
                  - "logs:PutLogEvents"
                Resource: !Sub "arn:${AWS::Partition}:logs:*:*:*"
        - PolicyName: SNSSendEmailPolicy
          PolicyDocument:
            Statement:
              - Effect: Allow
                Action:
                  - "SNS:Publish"
                Resource:
                  - !Sub "${SNSHumanApprovalEmailTopic}"

# End state machine that publishes to Lambda and sends an email with the link for approval
Outputs:
  ApiGatewayInvokeURL:
    Value: !Sub "https://${ExecutionApi}.execute-api.${AWS::Region}.amazonaws.com/states"
  StateMachineHumanApprovalArn:
    Value: !Ref HumanApprovalLambdaStateMachine
```

Show more

[Document Conventions](https://docs.aws.amazon.com/general/latest/gr/docconventions.html)

Create a state machine that uses Lambda

Repeat actions with Inline Map

Did this page help you? - Yes

Thanks for letting us know we're doing a good job!

If you've got a moment, please tell us what we did right so we can do more of it.

Did this page help you? - No

Thanks for letting us know this page needs work. We're sorry we let you down.

If you've got a moment, please tell us how we can make the documentation better.

### View related pages

Abstracts generated by AI

- 1
- 2
- 3

Step-functions › dg
[Create a callback pattern example with Amazon SQS, Amazon SNS, and Lambda![](https://prod.us-west-2.tcx-beacon.docs.aws.dev/recommendation-beacon/similar/impressions/null/Ov7eQAD07NIM_uRSmt5iUjfI0Klel1eAwaH7wvlStTNtUsjNfGey3w==/https:%7C%7Cdocs.aws.amazon.com%7Cstep-functions%7Clatest%7Cdg%7Ctutorial-human-approval.html/https:%7C%7Cdocs.aws.amazon.com%7Cstep-functions%7Clatest%7Cdg%7Ccallback-task-sample-sqs.html)](https://docs.aws.amazon.com/step-functions/latest/dg/callback-task-sample-sqs.html)
Learn how to create a callback pattern example with AWS Step Functions using Amazon SQS, Amazon SNS, and Lambda, including creating and running a demo state machine.

_August 6, 2023_

Step-functions › dg
[Interact with an API managed by API Gateway![](https://prod.us-west-2.tcx-beacon.docs.aws.dev/recommendation-beacon/similar/impressions/null/Ov7eQAD07NIM_uRSmt5iUjfI0Klel1eAwaH7wvlStTNtUsjNfGey3w==/https:%7C%7Cdocs.aws.amazon.com%7Cstep-functions%7Clatest%7Cdg%7Ctutorial-human-approval.html/https:%7C%7Cdocs.aws.amazon.com%7Cstep-functions%7Clatest%7Cdg%7Csample-apigateway-workflow.html)](https://docs.aws.amazon.com/step-functions/latest/dg/sample-apigateway-workflow.html)
Learn how to use AWS Step Functions to make a call to an API managed by Amazon API Gateway and verify the call succeeded using a starter template.

_August 6, 2023_

Codepipeline › userguide
[Add a manual approval action to a stage![](https://prod.us-west-2.tcx-beacon.docs.aws.dev/recommendation-beacon/similar/impressions/null/Ov7eQAD07NIM_uRSmt5iUjfI0Klel1eAwaH7wvlStTNtUsjNfGey3w==/https:%7C%7Cdocs.aws.amazon.com%7Cstep-functions%7Clatest%7Cdg%7Ctutorial-human-approval.html/https:%7C%7Cdocs.aws.amazon.com%7Ccodepipeline%7Clatest%7Cuserguide%7Capprovals.html)](https://docs.aws.amazon.com/codepipeline/latest/userguide/approvals.html)
Learn how to add manual approval actions to AWS CodePipeline stages, configure Amazon SNS notifications, and manage approval workflows including approve and reject responses.

_August 6, 2023_

- On this page


- Recommended tasks




















### Learn about











[AWS Systems Manager Automation approval process details![](https://prod.us-west-2.tcx-beacon.docs.aws.dev/recommendation-beacon/journey/impressions/null/Ov7eQAD07NIM_uRSmt5iUjfI0Klel1eAwaH7wvlStTNtUsjNfGey3w==/https:%7C%7Cdocs.aws.amazon.com%7Cstep-functions%7Clatest%7Cdg%7Ctutorial-human-approval.html/https:%7C%7Cdocs.aws.amazon.com%7Csystems-manager%7Clatest%7Cuserguide%7Cautomation-action-approve.html)](https://docs.aws.amazon.com/systems-manager/latest/userguide/automation-action-approve.html)



[CodeBuild samples for CodePipeline integration![](https://prod.us-west-2.tcx-beacon.docs.aws.dev/recommendation-beacon/journey/impressions/null/Ov7eQAD07NIM_uRSmt5iUjfI0Klel1eAwaH7wvlStTNtUsjNfGey3w==/https:%7C%7Cdocs.aws.amazon.com%7Cstep-functions%7Clatest%7Cdg%7Ctutorial-human-approval.html/https:%7C%7Cdocs.aws.amazon.com%7Ccodebuild%7Clatest%7Cuserguide%7Csample-codepipeline.html)](https://docs.aws.amazon.com/codebuild/latest/userguide/sample-codepipeline.html)

- Did this page help you?








Yes



No





















[Provide feedback](https://docs.aws.amazon.com/feedback/doc-feedback.html?hidden_service_name=Step+Functions&topic_url=https%3A%2F%2Fdocs.aws.amazon.com%2Fstep-functions%2Flatest%2Fdg%2Ftutorial-human-approval.html)


**Next topic:** [Repeat actions with Inline Map](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-map-inline.html)

**Previous topic:** [Create a state machine that uses Lambda](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-creating-lambda-state-machine.html)

## Illustrative screenshot of a subscription confirmation email.

![Illustrative screenshot of a subscription confirmation email.](https://docs.aws.amazon.com/images/step-functions/latest/dg/images/tutorial-human-approval-sub-conf.png)

Close

## Execution waiting for callback

![Execution waiting for callback](https://docs.aws.amazon.com/images/step-functions/latest/dg/images/tutorial-human-approval-pause.png)

Close

## Execution waiting for callback

![Execution waiting for callback](https://docs.aws.amazon.com/images/step-functions/latest/dg/images/tutorial-human-approval-continue.png)

Close