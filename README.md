# Forge ContextOps

[Try the interactive sample](https://saiyam-jain-dev.github.io/forge-contextops/)

A Jira ticket changes a timeout from five seconds to fifteen. The Confluence contract still says five. ContextOps puts those values side by side and shows which tickets depend on the change. Reviewers can save a private correction before anyone edits the page.

## Try the sample

Open PLAT-104 and compare the timeout in the two sources. Five tickets sit downstream. Choose **Direct links** to narrow the list to three. Save a draft, then edit the sample page and recheck it. If the underlying suggestion changes, the old draft disappears from the current report.

The sample runs in the browser with fictional data. Reload to reset it. The action buttons use keyword matching to exercise the review logic. In Jira, the issue panel uses the Forge bridge and ContextOps Guardian exposes four Rovo actions.

## Run locally

Use Node.js 22 and npm.

```sh
npm ci
npm run verify
npm start
```

Open http://127.0.0.1:4174. The local server keeps its workspace in memory. Verification builds both interfaces, checks the Forge manifest and handler exports, and runs the tests.

## Install in Jira

Use a development site where you can install apps. Jira is required. Connect Confluence on the same site for document comparisons. Install the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/) and sign in. Register once if the manifest still has the all-zero app ID.

```sh
forge login
forge register
npm run build
forge lint
forge deploy
forge install
```

Choose the development site and Jira. Connect Confluence and approve the requested read permissions. Open an issue with a link to a Confluence page on the same site and choose **ContextOps**. For a quick test, use a page with a five-second timeout and an issue specifying fifteen seconds. Link another issue with **blocks**. Check the comparison, the dependent ticket and the draft. Ask ContextOps Guardian which issues depend on the current ticket.

For a shareable installation, deploy the tested app with `forge deploy -e production`. Follow [Atlassian's sharing instructions](https://developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app) and test the installation link on a second site. The public sample is separate from the installer.

## What the app reads

Forge requests Jira and Confluence content with the viewer's permissions. A review reads at most 12 issues and four linked pages. It reports inaccessible sources and truncation. An unchecked document has no score.

Issue content stays in memory during the invocation. Forge storage keeps private drafts under a key scoped to the viewer. Saving a draft leaves Confluence unchanged. The priority and drift scores help reviewers decide what to read first.

[MIT license](LICENSE)
