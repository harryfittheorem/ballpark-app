Source: https://www.salesforce.com/news/stories/agents-pricing-packaging-update/
Title: How Agents Will Work with Salesforce, and What It Will Cost - Salesforce
Fetched: 2026-12-04T19:15:14.442Z

[Skip to Content](https://www.salesforce.com/news/stories/agents-pricing-packaging-update/#main-content)

![Property Logo](https://a.sfdcstatic.com/shared/images/c360-nav/mobile_logo.png)

News & Insights

[![](https://a.sfdcstatic.com/shared/images/c360-nav/mobile_logo.png)\\
News & Insights](https://www.salesforce.com/news/)

[Skip to Footer](https://www.salesforce.com/news/stories/agents-pricing-packaging-update/#footer)

0%

In March at TDX, we announced our plan for MCP access to Salesforce and in July we launched our Headless 360 MCP server in beta, available to everyone. This delivered a new way for any AI agent to work directly with Salesforce. Since then we’ve listened. We’ve talked with customers, worked with developers and ISV partners, read thousands of pieces of feedback, and run it across our own internal teams. We’ve also worked directly with Anthropic, OpenAI, Microsoft and AWS to make Salesforce work well inside their AI tools, and we learned a lot doing it.

Customers tell us working with agents this way is changing how their teams work. It delivers more value from Salesforce: work that used to take hours of clicking through screens now gets done in minutes, just by asking. They’ve also asked us, plainly, what it will cost when it becomes generally available.

We want every customer to experience this new way of working. That’s why we’re giving all Salesforce users on Starter, Pro Suite, Enterprise, Unlimited, Core, Advanced and Max editions, at no additional charge, the ability to connect their Salesforce accounts to their personal agents, whether that’s in [Claudeforce](https://www.salesforce.com/claudeforce/), [Copilotforce](https://www.salesforce.com/news/stories/copilotforce-announcement/), [ChatGPTforce](https://www.salesforce.com/news/press-releases/2026/12/02/chatgptforce-announcement/), [Salesforce in Quick](https://www.salesforce.com/news/stories/salesforce-aws-trusted-business-context-for-ai/), or an agent they build or connect from our growing partner ecosystem. We call these personal agents, because the agent signs in to Salesforce with an individual’s identity and can do only what that individual can do.

If you’re on an older edition such as Professional or Performance, there are upgrade options available to you, and your account executive can walk you through them.

Agents that work independently of any one person, acting on behalf of your whole organization, are enterprise agents. We’re treating these differently. These agents will be metered on the work they do, at a price you can predict.

Either way, every agent will need to identify itself, so you always know who or what is acting in your org.

What follows is more detail about our approach. We’ll keep watching how usage develops and adjust where the data tells us to, but we want to be clear about where we stand today.

## One front door for every agent: the Salesforce MCP Server

Going forward, we will enforce that your agents, personal or enterprise, identify themselves when accessing Salesforce. And we think when accessing via MCP, the Salesforce MCP Server is the best option. Connect the Salesforce MCP to Claude, Microsoft Copilot, ChatGPT or any agent that supports MCP, and it just works. Your people get a good experience from the first prompt, because we’ve done the hard work behind it, including the work to make Salesforce behave well inside each of those tools.

Here’s what’s behind it:

- **One server for all of Salesforce**. Instead of setting up and managing a separate server for each product or task, your agents use one entry point. They find what a job needs, learn how it works, then act, across every Salesforce product and service, with each user’s own permissions applied.
- **Skills built for real work**. Skills from Salesforce, plus the ones you create or customize, are built in, so agents finish tasks in fewer steps and with less wasted time. We add new skills all the time, and they show up for your users automatically.
- **Your UI rules, enforced**. Agents respect the same page layouts, validation rules and customizations your people do, so they can’t make an update your org would reject.
- **Grounding in how your org is set up**. Agents semantically understand your objects, fields, and relationships, instead of guessing with API names, so your agents can work with data and take actions faster and more accurately
- **Rich results, not walls of text**. Salesforce UI renders inside Claude, Microsoft Copilot and ChatGPT, so people see a record or a pipeline view, not a wall of text.
- **Agent Identity based scoping**. Once an agent is registered, its scope of access and ability can be defined individually.

## Personal agents access: included with your seats

When one of your people uses Claude, Microsoft Copilot, ChatGPT or an agent to do their own work in Salesforce, acting as themselves, that’s part of what you already bought. Every eligible edition we sell today includes a monthly allowance of agent actions for each licensed user.

What counts is simple. An agent action is the moment an agent actually does something in your org: reads your data, creates or updates a record, runs a Flow or executes Apex. That isn’t the same as an MCP tool call. Let us explain.

When an agent works through the Salesforce MCP Server, it has four tools:

- **Discover** finds the skills and operations that fit the job.
- **Describe** loads the instructions and details for the one the agent picked.
- **Dispatch** does the work, such as creating or updating records.
- **Dispatch read-only** does the work too, limited to reading data.

Discover and Describe are called when your agent is working out how to do something, not doing it, so they’re always free (within standard fair-use limits). Agents can explore your org as much as they need to without touching your allowance. A single request from one of your people, such as “update my pipeline,” may take a few agent actions to complete.

The same rule applies if a registered agent comes through an MCP server you built on our APIs directly: what counts is the work it does in your org. Requests that fail aren’t counted. And agent actions are tracked separately from your existing API limits, so agents never eat into the capacity your integrations depend on.

Importantly, the allowance is pooled across all your licensed users and resets every month. A power user’s heavy week draws on the same shared pool as everyone else.

Every allowance gives your people room to start working with agents. Starter and Pro Suite are built to get going, and Enterprise and above cover everyday use. Across our 1,000 most active MCP beta customers, the typical user takes fewer than 200 agent actions a month. As agents become part of how your teams work, usage grows, and our current editions are built for that.

| Edition | Included agent actions per user per month |
| --- | --- |
| Max and Agentforce 1 Editions | 12,500 |
| Core and Advanced | 5,000 |
| Enterprise and Unlimited | 500 |
| Starter and Pro Suite | 200 |

When your teams need more than your pool includes, you have two options. You can use Flex Credits and pay only for the extra work, at the rates below. Or you can move to an edition with more included capacity: Core and Advanced include 10 times the allowance of Enterprise and Unlimited, and Max includes 25 times.

## Enterprise agents: you pay for the work

Some agents will be designed not to act on behalf of an individual person. You may build agents that run a business process around the clock, for your company. These agents don’t map to a human seat. So we’ll meter them on the work they do, from their first action, using the Flex Credits many of you already buy.

| Action | What it covers | Flex Credits | Price |
| --- | --- | --- | --- |
| Standard | A single create, read, update or delete on one object, including metadata | 2 | $0.01 |
| Advanced | Everything else: work across several objects, a call that triggers a Flow or Apex (including record-triggered automation), or a business process API | 20 | $0.10 |

We want to be direct about one detail. If a simple record update fires a record-triggered Flow or Apex trigger in your org, it counts as Advanced, because that’s the work the platform actually does. Calls that fail on our side are never charged.

Our own agents, Agentforce and Slackbot, and acquired products such as Fin and Qualified, sit outside this meter. They aren’t free; they’re sold under their own published pricing.

## Why agent work is priced differently from API calls

You already have API calls included in your edition, so it’s fair to ask why agent work is any different. Our APIs were built for integrations, where a developer knows exactly what to ask for and the same call runs the same way every time. Agents explore, reason and act, and they need far more context to do that safely. That’s what the Salesforce MCP Server is built to give them: the skills, guardrails and grounding described above.

That’s why your traditional integrations keep their API limits and pricing exactly as they are, while registered agent work is tracked on its own. They’re different jobs, and we price them differently.

## Every agent identifies itself

In our beta, CISOs told us one thing above all: an agent can act on behalf of a person but it must be identifiable as an agent when it does. So the rule is simple. Any software acting as an agent in Salesforce registers and identifies itself as an agent, on every request.

We don’t force a single path to get there. Your agent can use the Salesforce MCP Server, an MCP server you built, or our APIs directly, and that includes agents you’ve already built on our APIs. What we ask is that every agent carries its own identity, whichever path it takes. Presenting an agent as an ordinary integration to avoid registering it isn’t permitted under our terms.

We aren’t alone in this and we think this is a critical step in preserving trust and enforcing governance. Other major platforms are adopting the same principle: agents identify themselves, and admins can see and govern them like any other user. We think it will become the standard for enterprise software, and we want Salesforce to be the easiest place to meet it.

We also want it to be the most trusted. That’s why we’ll also be including our new Agentic Security tools with every eligible edition. Agent registration replaces the External Client App setup many of you know today. For a personal agent it takes a few clicks, and your admin can do it once for everyone. Every registered agent gets:

- Its own identity, separate from any employee’s credentials.
- Scoped access, working only within what the user and your admin allow.
- A record of what it did, so you can see whether a person or an agent made a change.

Those security basics are included for everyone. For teams running agents at scale, Premium Agentic Security adds end-to-end timeline tracing, conversational audit for compliance reviews, and OpenTelemetry streaming into Datadog, Dynatrace or your SIEM. It’s included in Max, Shield, and available as an add-on for any edition.

## What doesn’t change, and what happens next

- **We don’t meter or charge for agent usage today**. Metering starts only after we give you at least 30 days’ written notice. Until then, agent usage is included under your existing subscription terms.
- **Most existing integrations are unaffected.** Traditional, non-agentic integrations keep their current API limits and pricing.
- **Building and testing is free.** Sandboxes, scratch orgs and Developer Edition orgs stay free to build in, within standard fair-use limits.

The rollout:

1. **December 8**: Personal agents and agent registration go GA, with included capacity and baseline security. You’ll have until March 8, 2027 to register the personal agents you already use.
2. **December 14**: Salesforce in Claude is targeted for GA. If you’re in the beta, your current connection keeps working until early March, so you will have time to switch to the GA plugin.
3. **January 21**: Premium Agentic Security is targeted to GA.
4. **February**: Enterprise and partner agents are targeted go GA. Until then, you can keep using your existing APIs for those workflows.

We’re not going to pretend this is the final word on agent pricing. The whole industry is working it out together and we expect to learn a lot more. But we owe you a clear answer now, and here it is: the work your people do through AI is part of what you’ve already bought. New work done by autonomous software operating on behalf of your company is metered, at a price you can predict. And every agent, whoever built it, reaches your data with its own identity and the rules and scope you set.

Thanks for reading.

* * *

_Pricing and packaging are subject to change. Availability may vary by region and is governed by customer agreements. Customers should base purchasing decisions on products and services currently available._

## Share article

- [Share on LinkedIn (Opens in a new tab)](http://www.linkedin.com/shareArticle?mini=true&url=https%3A%2F%2Fwww.salesforce.com%2Fnews%2Fstories%2Fagents-pricing-packaging-update%2F%3Futm_source%3DLinkedIn%26utm_medium%3Dorganic_social%26utm_campaign%3Dus_cbaw%26utm_content%3Dnewsroom-ctt&title=How%20Agents%20Will%20Work%20with%20Salesforce%2C%20and%20What%20It%20Will%20Cost)
- [Share on Twitter (Opens in a new tab)](https://x.com/intent/tweet?text=How%20Agents%20Will%20Work%20with%20Salesforce%2C%20and%20What%20It%20Will%20Cost&url=https%3A%2F%2Fwww.salesforce.com%2Fnews%2Fstories%2Fagents-pricing-packaging-update%2F%3Futm_source%3DX%26utm_medium%3Dorganic_social%26utm_campaign%3Dus_cbaw%26utm_content%3Dnewsroom-ctt&via=salesforce)
- [Share on Facebook (Opens in a new tab)](https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fwww.salesforce.com%2Fnews%2Fstories%2Fagents-pricing-packaging-update%2F%3Futm_source%3DFacebook%26utm_medium%3Dorganic_social%26utm_campaign%3Dus_cbaw%26utm_content%3Dnewsroom-ctt)
- [Add to Preferred Sources](https://www.google.com/preferences/source?q=https%3A%2F%2Fwww.salesforce.com)

### Build and customize autonomous AI agents to support your employees and customers 24/7.

[Discover Agentforce](https://www.salesforce.com/agentforce/?d=cta-body-promo)

## Share article

- [Share on LinkedIn (Opens in a new tab)](http://www.linkedin.com/shareArticle?mini=true&url=https%3A%2F%2Fwww.salesforce.com%2Fnews%2Fstories%2Fagents-pricing-packaging-update%2F%3Futm_source%3DLinkedIn%26utm_medium%3Dorganic_social%26utm_campaign%3Dus_cbaw%26utm_content%3Dnewsroom-ctt&title=How%20Agents%20Will%20Work%20with%20Salesforce%2C%20and%20What%20It%20Will%20Cost)
- [Share on Twitter (Opens in a new tab)](https://x.com/intent/tweet?text=How%20Agents%20Will%20Work%20with%20Salesforce%2C%20and%20What%20It%20Will%20Cost&url=https%3A%2F%2Fwww.salesforce.com%2Fnews%2Fstories%2Fagents-pricing-packaging-update%2F%3Futm_source%3DX%26utm_medium%3Dorganic_social%26utm_campaign%3Dus_cbaw%26utm_content%3Dnewsroom-ctt&via=salesforce)
- [Share on Facebook (Opens in a new tab)](https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fwww.salesforce.com%2Fnews%2Fstories%2Fagents-pricing-packaging-update%2F%3Futm_source%3DFacebook%26utm_medium%3Dorganic_social%26utm_campaign%3Dus_cbaw%26utm_content%3Dnewsroom-ctt)
- [Add to Preferred Sources](https://www.google.com/preferences/source?q=https%3A%2F%2Fwww.salesforce.com)

## Get the latest Salesforce News & Insights, straight to your inbox

Subscribe now

### Build and customize autonomous AI agents to support your employees and customers 24/7.

[Discover Agentforce](https://www.salesforce.com/agentforce/?d=cta-body-promo)

![](https://www.salesforce.com/news/wp-content/themes/newsroom/dist/images/salesforce-cloud.png)

Patrick StokesPresident, Applications

[More by Patrick](https://www.salesforce.com/news/stories/author/patrick-stokes/)

![Astro](https://www.salesforce.com/news/wp-content/themes/newsroom/assets/images/subscribe-astro@1x.png)

Get the latest Salesforce News

Subscribe

Close

Worldwide

Americas

- [América Latina (Español)](https://www.salesforce.com/mx/)
- [Brasil (Português)](https://www.salesforce.com/br/)
- [Canada (English)](https://www.salesforce.com/ca/)
- [Canada (Français)](https://www.salesforce.com/fr-ca/)
- [United States (English)](https://www.salesforce.com/)

Europe, Middle East, and Africa

- [España (Español)](https://www.salesforce.com/es)
- [Deutschland (Deutsch)](https://www.salesforce.com/de/)
- [France (Français)](https://www.salesforce.com/fr/)
- [Italia (Italiano)](https://www.salesforce.com/it/)
- [Nederland (Nederlands)](https://www.salesforce.com/nl/)
- [Sverige (Svenska)](https://www.salesforce.com/se/)
- [United Kingdom (English)](https://www.salesforce.com/uk/)
- [All other countries (English)](https://www.salesforce.com/eu/)

Asia Pacific

- [Australia (English)](https://www.salesforce.com/au/)
- [India (English)](https://www.salesforce.com/in/)
- [日本 (日本語)](https://www.salesforce.com/jp/)
- [中国 (简体中文)](https://www.salesforce.com/cn/)
- [香港 (繁體中文)](https://www.salesforce.com/hk/)
- [台灣 (繁體中文)](https://www.salesforce.com/tw/)
- [한국 (한국어)](https://www.salesforce.com/kr/)
- [Malaysia (English)](https://www.salesforce.com/my/)
- [ประเทศไทย (ไทย)](https://www.salesforce.com/th/)
- [All other countries (English)](https://www.salesforce.com/ap/)

© Copyright 2026 Salesforce, inc. [All rights reserved.](https://www.salesforce.com/company/legal/intellectual/) Various trademarks held by their respective owners. Salesforce, inc. Salesforce Tower, 415 Mission Street, 3rd Floor, San Francisco, CA 94105, United States


[Skip to Content](https://www.salesforce.com/news/stories/agents-pricing-packaging-update/#main) [Skip to Header](https://www.salesforce.com/news/stories/agents-pricing-packaging-update/#header)

|     |
| --- |
|  |

|     |
| --- |
| |     |
| --- |
| |     |
| --- |
| Email \* |

|     |
| --- |
| Country \*<br>Select Your CountryUnited StatesCanadaAfghanistanAlbaniaAlgeriaAmerican SamoaAndorraAngolaAnguillaAntarcticaAntigua and BarbudaArgentinaArmeniaArubaAustraliaAustriaAzerbaijanBahamasBahrainBangladeshBarbadosBelarusBelgiumBelizeBeninBermudaBhutanBoliviaBosnia and HerzegovinaBotswanaBrazilBritish Indian Ocean TerritoryBritish Virgin IslandsBruneiBulgariaBurkina FasoBurundiCambodiaCameroonCape VerdeCayman IslandsCentral African RepublicChadChileChinaChristmas IslandCocos (Keeling) IslandsColombiaComorosCongoCook IslandsCosta RicaCroatiaCubaCuraçaoCyprusCzech RepublicCôte d’IvoireDemocratic Republic of the CongoDenmarkDjiboutiDominicaDominican RepublicEcuadorEgyptEl SalvadorEquatorial GuineaEritreaEstoniaEthiopiaFalkland IslandsFaroe IslandsFijiFinlandFranceFrench GuianaFrench PolynesiaFrench Southern TerritoriesGabonGambiaGeorgiaGermanyGhanaGibraltarGreeceGreenlandGrenadaGuadeloupeGuamGuatemalaGuernseyGuineaGuinea-BissauGuyanaHaitiHondurasHong Kong S.A.R. ChinaHungaryIcelandIndiaIndonesiaIranIraqIrelandIsle of ManIsraelItalyJamaicaJapanJerseyJordanKazakhstanKenyaKiribatiKuwaitKyrgyzstanLaosLatviaLebanonLesothoLiberiaLibyaLiechtensteinLithuaniaLuxembourgMacao S.A.R. ChinaMacedoniaMadagascarMalawiMalaysiaMaldivesMaliMaltaMarshall IslandsMartiniqueMauritaniaMauritiusMayotteMexicoMicronesiaMoldovaMonacoMongoliaMontenegroMontserratMoroccoMozambiqueMyanmarNamibiaNauruNepalNetherlandsNew CaledoniaNew ZealandNicaraguaNigerNigeriaNiueNorfolk IslandNorth KoreaNorthern Mariana IslandsNorwayOmanPakistanPalauPalestinian TerritoryPanamaPapua New GuineaParaguayPeruPhilippinesPitcairnPolandPortugalPuerto RicoQatarRomaniaRussiaRwandaRéunionSaint BarthélemySaint HelenaSaint Kitts and NevisSaint LuciaSaint Pierre and MiquelonSaint Vincent and the GrenadinesSamoaSan MarinoSao Tome and PrincipeSaudi ArabiaSenegalSerbiaSeychellesSierra LeoneSingaporeSlovakiaSloveniaSolomon IslandsSomaliaSouth AfricaSouth KoreaSouth SudanSpainSri LankaSudanSurinameSvalbard and Jan MayenSwazilandSwedenSwitzerlandSyriaTaiwanTajikistanTanzaniaThailandTimor-LesteTogoTokelauTongaTrinidad and TobagoTunisiaTurkeyTurkmenistanTurks and Caicos IslandsTuvaluU.S. Virgin IslandsUgandaUkraineUnited Arab EmiratesUnited KingdomUnited States Minor Outlying IslandsUruguayUzbekistanVanuatuVaticanVenezuelaViet NamWallis and FutunaWestern SaharaYemenZambiaZimbabwe |

|     |
| --- |
| Prefecture<br>Select Prefecture北海道 \- Hokkaido青森県 \- Aomori岩手県 \- Iwate宮城県 \- Miyagi秋田県 \- Akita山形県 \- Yamagata福島県 \- Fukushima茨城県 \- Ibaraki栃木県 \- Tochigi群馬県 \- Gunma埼玉県 \- Saitama千葉県 \- Chiba東京都 \- Tokyo神奈川県 \- Kanagawa新潟県 \- Niigata富山県 \- Toyama石川県 \- Ishikawa福井県 \- Fukui山梨県 \- Yamanashi長野県 \- Nagano岐阜県 \- Gifu静岡県 \- Shizuoka愛知県 \- Aichi三重県 \- Mie滋賀県 \- Shiga京都府 \- Kyoto大阪府 \- Osaka兵庫県 \- Hyogo奈良県 \- Nara和歌山県 \- Wakayama鳥取県 \- Tottori島根県 \- Shimane岡山県 \- Okayama広島県 \- Hiroshima山口県 \- Yamaguchi徳島県 \- Tokushima香川県 \- Kagawa愛媛県 \- Ehime高知県 \- Kochi福岡県 \- Fukuoka佐賀県 \- Saga長崎県 \- Nagasaki熊本県 \- Kumamoto大分県 \- Oita宮崎県 \- Miyazaki鹿児島県 \- Kagoshima沖縄県 \- Okinawa |

|     |
| --- |
| I agree to the [privacy policy](https://www.salesforce.com/company/privacy/full_privacy/) |

|     |
| --- |
| Job Title \*<br>Select Your RoleC-levelVP+DirectorManager/SupervisorMid or Entry LevelOther |

|     |
| --- |
| Company |

By subscribing, you confirm that you agree to the processing of your personal data by Salesforce as described in the [Privacy Statement](https://www.salesforce.com/company/privacy/full_privacy/).


Sign up now | |

Copied

Notifications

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

Twitter Widget Iframe