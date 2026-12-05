Source: https://help.salesforce.com/s/articleView?id=005315874&language=en_US&type=1
Title: Agentforce Security and the Shared Responsibility Model | Salesforce Help
Fetched: 2026-12-04T19:13:27.723Z

![Help](https://a.sfdcstatic.com/shared/images/salesforce-no-type-logo.svg)

Help

[![](https://a.sfdcstatic.com/shared/images/salesforce-no-type-logo.svg)\\
Help](https://help.salesforce.com/s)

Loading

[×](https://help.salesforce.com/s/articleView?id=005315874&type=1# "Cancel and close") Sorry to interrupt

CSS Error

[Refresh](https://help.salesforce.com/s/articleView?nocache=https%3A%2F%2Fhelp.salesforce.com%2Fs%2FarticleView%3Fid%3D005315874%26language%3Den_US%26type%3D1)

Modal Body...

The Trailblazer Community is live in Slack!Read More

Close

# Agentforce Security and the Shared Responsibility Model

Publish Date: Feb 25, 2026

Description

**Agentforce** is Salesforce's platform for building and deploying autonomous AI agents. These agents are designed to reason, plan, and execute complex, multi-step tasks across the Salesforce ecosystem and external systems.

Given their autonomous nature and deep integration with sensitive data, securing Agentforce is critical. The security framework is built on a **shared responsibility model**: Salesforce provides a secure foundational layer, while administrators are responsible for configuring access, permissions, and agent-specific guardrails.

This article details the primary security controls governing the Agentforce platform.

Resolution

## **1\. The Einstein Trust Layer: The Secure AI Foundation**

The core of Agentforce's security is the **Einstein Trust Layer**. This is a built-in set of security and privacy controls that intercepts all interactions (prompts and responses) between your Salesforce org and the Large Language Models (LLMs) that power the agents.

Its key features include:

- **Zero Data Retention:** Prompts and responses are not retained by the third-party OOTB LLM providers. Your data is not used to train their models.

- **Toxicity and Prompt Injection Detection:** The layer helps to protect both user inputs (prompts) and LLM outputs (responses) from malicious content, hate speech, and common attack vectors used in **prompt injection**.

- **Audit Trails:** Track the use of generative AI in your Salesforce org and ensure that AI usage complies with your security, privacy, regulatory, and AI governance policies. For more information, please refer to: [https://help.salesforce.com/s/articleView?id=ai.generative\_ai\_audit\_trail.htm&type=5](https://help.salesforce.com/s/articleView?id=ai.generative_ai_audit_trail.htm&type=5&language=en_US)


## **2\. Access Controls:**

This is the most critical security concept for administrators to understand.Many AI agents, such as agents that connect to Messaging channels, operate as Salesforce users in your organization. The permissions that you give to these agent users determine the actions that AI agents can take.

Salesforce Agentforce supports two distinct interaction models, **Employee** and **Customer**, each with a tailored security architecture.

- **Employee Agents (Internal):** These agents typically operate within secure environments like Lightning Experience. They execute in the **context of the logged-in user**, meaning they automatically respect your existing security framework, including user licenses, permission sets, field-level security, and sharing rules.

- **Customer Agents (External):** Because these agents interact via public channels (e.g., Messaging or Web Chat), they operate as a dedicated **Agent User**. This is a specialized Integration User that allows the agent to securely perform actions and access data that an external guest user cannot.


**Security Best Practice:** When configuring a Customer Agent, use **Agent Creator** to generate a "New Agent User." This ensures the agent starts with minimal access. You should then manually grant only the specific permissions required, adhering strictly to the **Principle of Least Privilege (PoLP)**.

## **3\. Administrative Guardrails & Agent Configuration**

Beyond user permissions, administrators have direct control over the _behavior_ and _scope_ of each agent using tools like the **Agent Builder** and **Prompt Builder**.

These administrative guardrails include:

- **Restricting Topics:** You can define the specific topics and business functions an agent is allowed to discuss or handle.

- **Limiting Actions:** You can (and should) limit an agent to only execute pre-defined, approved actions, such as specific **Salesforce Flows**, **Apex classes**, or API calls. This prevents the agent from performing unintended or malicious operations.

- **Configuring Rejection Responses:** Admins can configure custom messages that the agent delivers when a user's request is out-of-scope, unethical, or violates a defined security policy.

- **Data Grounding:** Agents are "grounded" in your specific Salesforce data (like Data Cloud, Knowledge articles, or specific records) to provide relevant and accurate responses. Your Field Level Security (FLS) and object security settings can also control which data is available for this grounding.


## **4\. Integration with Salesforce Shield & Security Center**

For organizations with advanced compliance and security needs, Agentforce's security can be enhanced by other Salesforce security products which Salesforce recommends:

- **Salesforce Shield:**
  - **Event Monitoring:** Comprehensive security and operational logging system that records granular actions performed by users, agents or automated processes. Offers real-time visibility into [agent/user activities](https://help.salesforce.com/s/articleView?id=release-notes.rn_security_em.htm&release=226&type=5&language=en_US) and other security-related events.

  - **Field Audit Trail:** Creates a detailed history of changes to your data by Agents/users, which is crucial for compliance.
- **Security Center:** Provides a single, holistic view of your security, compliance, and governance posture across all your Salesforce orgs, including Agentforce-related activities.


## **Summary of Responsibilities:**

**Salesforce's Responsibility:**

- Securing the core platform & infrastructure.

- Providing the Einstein Trust Layer (zero-retention, Toxicity and Prompt Injection Detection etc.).

- Detecting broad threats like toxicity and prompt injection.

- Providing audit logging capabilities.


**Customer’s Responsibility:**

- Implementing the Principle of Least Privilege for all users.

- Correctly configuring Profiles, Permission Sets, and FLS.

- Building secure Agent Guardrails (restricting topics and actions).

- Regularly monitoring and auditing agent and user activity.

- Ensuring data in Data Cloud is clean, accurate, and secure.

- Enable Enhanced Event Logs

- Enable Human-in-the-loop for custom actions


## **Conclusion:**

Agentforce is designed to be as secure as it is intelligent. However, in an era of autonomous AI, the traditional boundaries of access control are more important than ever. By embracing the shared responsibility model outlined here, you can confidently deploy agents that not only solve complex business problems but also uphold the highest standards of data privacy and trust, the core pillar of the Salesforce ecosystem.

Additional Resources

[**Salesforce’s Agentforce Privacy FAQ**](https://www.salesforce.com/en-us/wp-content/uploads/sites/4/documents/legal/Privacy/agentforce-privacy-FAQ.pdf) [**Prompt Injection Detection**](https://help.salesforce.com/s/articleView?id=ai.generative_ai_trust_prompt_injection_detection.htm&type=5&language=en_US) [**Agentforce Audit Trail**](https://help.salesforce.com/s/articleView?id=ai.generative_ai_audit_trail.htm&type=5&language=en_US) [**Best Practices for Agent User Permissions**](https://help.salesforce.com/s/articleView?id=ai.agent_user.htm&type=5&language=en_US) [**Trust and Agentforce**](https://help.salesforce.com/s/articleView?id=ai.copilot_trust.htm&type=5&language=en_US) [**Trust Layer**](https://developer.salesforce.com/docs/ai/agentforce/guide/trust.html) [**Enable Enhanced Event Logs**](https://help.salesforce.com/s/articleView?id=ai.copilot_setup_enhanced_event_logs.htm&type=5&language=en_US)

Knowledge Article Number

005315874

Did this article solve your issue?

Let us know so we can improve!

YesNo

Loading

Salesforce Help \| Article

![Salesforce](https://a.sfdcstatic.com/digital/one-trust/core/stable/consent/8e783e8c-0ad0-475d-8fca-4a03afa0a02a/019e3ba8-766d-7090-bf0d-c2f7beefa22d/logos/ddb906c9-f57b-40fc-85a1-c8bcbc371b0d/6a33a761-886e-4860-8e17-abc0832f7a62/corporate_logo_big.png)

## Cookie Consent Manager

## Cookie Consent Manager

- ### General Information

- ### Required Cookies

- ### Functional Cookies

- ### Advertising Cookies


#### General Information

We use three kinds of cookies on our websites: required, functional, and advertising. You can choose whether functional and advertising cookies apply. Click on the different cookie categories to find out more about each category and to change the default settings.


[Privacy Statement](https://www.salesforce.com/company/privacy/full_privacy/)

#### Required Cookies

Always Active

Required cookies are necessary for basic website functionality. Some examples include: session cookies needed to transmit the website, authentication cookies, and security cookies.

Cookies Details

#### Functional Cookies

Functional Cookies

Functional cookies enhance functions, performance, and services on the website. Some examples include: cookies used to analyze site traffic, cookies used for market research, and cookies used to display advertising that is not directed to a particular individual.

Cookies Details

#### Advertising Cookies

Advertising Cookies

Advertising cookies track activity across websites in order to understand a viewer’s interests, and direct them specific marketing. Some examples include: cookies used for remarketing, or interest-based advertising.

Cookies Details

Back Button

### Cookie List

Filter Button

ConsentLeg.Interest

checkbox labellabel

checkbox labellabel

checkbox labellabel

Clear

- checkbox labellabel


ApplyCancel

Save Settings

Accept All Cookies

![](https://downloads.intercomcdn.com/i/o/udbi4dh7/953010/51ede6a9417afd1f86fa337a271f/8620d3bd0568978fa1f5e26d91a0225a.png)