---
description: Generate a local client landing page, wire lead-capture webhooks to their CRM and Revantage KC analytics, and deploy.
---

Set up a new client funnel for Revantage KC using these details: $ARGUMENTS

1. Inspect the existing project structure to locate the landing page template and API/webhook routes.
2. Create a new client landing page customized with the client's business name, city, and niche from $ARGUMENTS.
3. Wire the form submission and call-tracking events to forward leads to the client's CRM webhook URL AND log live conversion metrics into the Revantage KC dashboard database.
4. Run the project build to verify there are no errors, then deploy and output the live URL.
