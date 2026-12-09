# RetakeRadar

**Shows game teams what a script change breaks before it ships, and turns it into assigned work.**

A writer changes a dialogue line after it was recorded. The English audio, the dubs and the subtitles made from the old text are now stale, other lines and quest objectives may now contradict it, and the people who do that work often find out late. RetakeRadar is an Atlassian Forge app that watches the game script in Confluence, tells the team exactly which assets and lines an edit affects, prices "keep the edit" against "revert it", and creates the Jira retake tasks.

## What it does

| Feature | Where |
|---|---|
| **Change detection.** For every line and every asset (source-language audio, dub and subtitle per language, quest text), RetakeRadar stores the exact text the asset was made from and compares the current script with it. Each change is classified as `none` (whitespace, capitalisation, commas), `review` (`?`, `!`, ellipses), `retake` (words or numbers changed), `new` or `removed`. | Dashboard, word-level diff |
| **Story ripple.** When a glossary term in a line is replaced (*north gate* → *south gate*), other lines and quest objectives in the same chapter that still use the old term (or one of its aliases) are listed as **possible contradictions**. A writer confirms or dismisses each one; decisions are remembered. RetakeRadar never edits script text on its own. | Dashboard, "Possible contradictions" tab |
| **Decision view.** "Keep the edit" (cost to redo stale assets and confirmed contradictions) against "Revert" (cost of anything already made from the new text), per language, using the team's own rates: session fee per voice + rate per line × lines. Always labelled as an estimate. | Dashboard |
| **Jira context.** Issues labelled `line-<id>`, `chapter-<n>` or `term-<id>` appear with status, assignee and due date, with warnings when affected work is due soon or already done (possibly made from the old text). | Dashboard |
| **Assigned work.** "Keep the edit and assign retakes" creates one Jira task per actor per script page, plus one per language for dubs, subtitles and text, with old and new text. Running it again updates the open task instead of duplicating it. "Revert the edit…" restores the recorded text on the page and closes tasks that are no longer needed. | Dashboard, Jira |
| **Jira issue panel.** Each retake task shows its lines (old and new text) and a "Mark as recorded" button. | Jira issue view |
| **Rovo agent.** Answers "Is chapter 2 ready?", "What did the last edit break and what does keeping it cost?" and "Plan the recording session for each actor" from three read-only actions. | Rovo chat |
| **Rovo MCP server.** The same three actions are exposed as MCP tools for Rovo Studio agents and external MCP clients. | `rovo:mcp` |
| **Load sample game.** Creates a fictional script page (Emberfall) with a glossary, recorded baselines, demo rates and linked Jira issues, so anyone can try the app on a fresh site in about two minutes. | Dashboard, Settings |

What is stale and what may contradict is decided by deterministic, unit-tested code. No LLM is involved in those decisions; the Rovo agent only reports what the actions return.

## Script format

A Confluence page with two tables (column order does not matter):

- **Lines:** `Line ID | Chapter | Character | Actor | Text | Terms`. Quest objectives are rows with Character `Quest` and no actor.
- **Glossary:** `Term ID | Type (place, character, item) | Name | Aliases`

See [docs/sample-script.html](docs/sample-script.html) for an example. Malformed rows, duplicate IDs and unknown terms are reported on the dashboard instead of failing the page.

## Architecture

```
Confluence page edit ──► trigger (avi:confluence:updated:page)
                              │  tracked page? new version?
                              ▼
                         async queue ──► consumer: parse → classify → ripple → save analysis
                                                                   │
Dashboard (confluence:globalPage, UI Kit) ◄── resolver ◄───────────┘
   │  decision: keep / revert                       │
   ▼                                                ▼
Jira tasks (create / update / close) ◄──── jira:issuePanel (UI Kit)
                                                    
Rovo agent ─┐
            ├──► 3 actions (read-only, run as the user) ──► same core
rovo:mcp ───┘
```

- **`src/core/`**: pure, deterministic logic with no Forge imports, covered by unit tests: `parser` (storage-format tables), `classify`, `diff` (word-level), `terms` (glossary matcher), `ripple`, `analyze`, `cost`, `tasks` (task grouping and fingerprints), `revert`, `agent` (action answers), `pack` (compact baseline storage), `sample`.
- **`src/services/`**: Forge API and storage: Confluence and Jira REST calls, Forge KVS, page analysis, decisions, the sample loader and the Rovo action handlers.
- **`src/frontend/`**: UI Kit dashboard, settings and Jira issue panel.

### Data (Forge KVS)

| Key | Contents |
|---|---|
| `settings` | Jira project, languages, per-language rates, currency |
| `pages` | Tracked script pages and their latest summary |
| `bp:<page>:<write>:<n>` | Recorded text per line and asset, packed into chunks of about 150 KB (5,000 lines fit in about 11 keys) |
| `an:<page>:meta`, `an:<page>:<n>` | Last analysis, chunked |
| `rp:<page>` | Remembered contradiction decisions |
| `dc:<page>`, `tk:<page>`, `ti:<issue>` | Last decision, retake tasks and the reverse link from a Jira issue |
| `lk:<page>` | Short-lived lock so Keep, Revert and Mark as recorded never run twice at once on a page |

The Confluence page stays the source of truth for script text. RetakeRadar stores only what each asset was recorded from.

### Security and permissions

- Forge only: no external servers, no egress, no Forge LLMs.
- Scopes: `storage:app`, `read:page:confluence`, `write:page:confluence` (sample page and revert), `read:space:confluence`, `read:confluence-content.summary` (page events), `read:jira-work`, `write:jira-work`.
- Everything a user sees or triggers runs **as that user**, so Confluence and Jira permissions apply. Confirming contradictions, Keep, Revert, Stop tracking and Settings need edit permission on the script page; people who can only view it see a read-only dashboard.
- Rovo actions and MCP tools are read-only and run as the calling user.

### Limits handled

Scripts up to 5,000 lines (analysis of a 5,000-line, 200-term, 5-language script takes about 0.2 s locally), repeated and out-of-order page events (skipped by page version), Confluence and Jira rate limits (reported to the user), concurrent clicks (page lock), and stale or tampered input (validated against the stored analysis).

## Installation

### Requirements

- An Atlassian Cloud site with **Confluence** (required).
- **Jira** on the same site for linked work, retake tasks and the issue panel (optional, but most features need it).
- **Rovo** enabled on the site for the agent and MCP tools (optional).
- Site admin rights to install the app.

### Install the app

1. Open the installation link: **[Install RetakeRadar](https://developer.atlassian.com/console/install/51e0e9b8-aa03-4532-9826-82fd40d380ef?signature=AYABeGntlYl4BJ9A7OSnJRoaJ54AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB3HadLqxYiIMfCGp6%2F%2Fed2QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDKKx6FhSqxOnb9%2FvyAIBEIA7TmEcMs1DoK%2BOZHgr7d7FI4TEU7jODZA6Pr7kDhS34fZ381CYOqTXRC99%2FdFfEtDx6uwjv6uJl7rOvMYAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHXU7HytocmvZHYSAM3iovyAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMTy9yY1o%2BKZaDPAfkAgEQgDvXGICy3OVFrwK0rO0HKWz3oUa6N9UUvJXGX%2F3cPRJghRDfU2caMaGTErVizJ1%2F68s%2FnsmLvQMdOUmEOAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEASvhLn2%2Bnl5DuYpevUThhGYAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAylHfSADY8ytSxwzHICARCAO1oaluZmS9l2p1X1o9qli5%2FLdMLJIW3PowOeUreqlOslYK8UkB8hNtH79i73LonJeztVXoF%2BYXihE3HRAgAAAAAMAAAQAAAAAAAAAAAAAAAAAAR571Lj%2FkH67TZg20K04mT%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJpuoKvnKYqSLcJsh%2FGdotFof9gs8x4KjW%2F%2BfwFMuFIWFCdrLe12OKdePvRpaiEXR%2BRiyqAjCpvtoWBXl8F8lsM3YY%3D&product=confluence&product=jira)** (installs in Confluence and Jira).
2. Choose your site and install RetakeRadar in **Confluence**. Review the scopes listed above and approve.
3. Connect **Jira**. If the install screen offers it, accept. Otherwise go to Atlassian Administration → **Apps → Sites →** your site → **Connected apps → RetakeRadar** and add Jira.
4. In Confluence, open **Apps → RetakeRadar** in the left sidebar.

### First run

**Try the sample (about 2 minutes):**

1. Under **Load sample game**, pick a Confluence space and a Jira project, then choose **Load sample game**.
2. RetakeRadar creates a fictional script page (Emberfall), a glossary, recorded baselines, demo rates and six linked Jira issues, and opens the dashboard.
3. Edit line L-201 on the sample page (*north gate* → *south gate*), publish, and choose **Re-scan now** to see what the edit breaks. The [walkthrough](#walkthrough) below goes through every feature step by step.

**Use your own script:**

1. Make sure the page has a **Lines** table and a **Glossary** table (see [Script format](#script-format)).
2. Paste the page URL or ID into **Script page URL or ID** and choose **Track page**. The current text is taken as already recorded.
3. Open **Settings**: choose the Jira project for retake tasks, the source language, the dub and subtitle languages, and your rates per language. Rates are only used for estimates.
4. From then on, every published edit is analysed automatically (Confluence can take up to about 3 minutes to send the event), or choose **Re-scan now**.

### Link Jira work to the script

Add labels to any Jira issue to show it on the dashboard next to the lines it depends on:

| Label | Links the issue to |
|---|---|
| `line-<Line ID>` | one line, for example `line-L-201` |
| `chapter-<n>` | a whole chapter, for example `chapter-2` |
| `term-<Term ID>` | a glossary term, for example `term-T-NG` |

### Rovo agent and MCP tools (optional)

- **Agent:** open **Ask Rovo** and pick the **RetakeRadar** agent.
- **Rovo Studio:** Create agent → **Tools → Add tools → Connected apps → RetakeRadar**.
- **External MCP clients:** off by default. A site or org admin enables them in Atlassian Administration → **Apps → Sites →** your site → **Connected apps → RetakeRadar** → turn on the tools. Then add `https://mcp.atlassian.com/forge/51e0e9b8-aa03-4532-9826-82fd40d380ef` as a remote MCP server in your client and approve the OAuth screen. The tools run with your own permissions.

### Troubleshooting

- **No Jira project to pick:** connect Jira to the app (step 3 of *Install the app*) and check you can create issues in at least one project.
- **Dashboard not updated after publishing:** choose **Re-scan now**.
- **Buttons disabled, "View only" notice:** you need edit permission on the script page to make decisions.
- **No RetakeRadar agent in Rovo:** Rovo must be enabled on the site.

### Uninstall

Atlassian Administration → **Apps → Sites →** your site → **Connected apps → RetakeRadar**, then remove the app. Script pages and Jira issues (including retake tasks) stay where they are. RetakeRadar's own stored data (baselines, decisions, settings) lives in Forge storage and is deleted by Forge after the app is uninstalled.

## Walkthrough

About 10 minutes, starting from a freshly loaded sample. The figures below come from the sample's demo rates.

### 1. An edit: north gate → south gate

1. Choose **Open page** and edit the sample page. In the Lines table, change line **L-201** from *Meet me at the **north** gate at dawn.* to *Meet me at the **south** gate at dawn.* and **Publish**.
2. Back in RetakeRadar, choose **Re-scan now** (or wait for the automatic analysis).
3. You should see:
   - **6 assets need a retake**: English audio and subtitle, and the French and German dub and subtitle for L-201, with a word-level diff under **What changed**.
   - **3 possible contradictions** in chapter 2: L-202 (*"The north gate?"*), the quest objective L-203 (*"Reach the North Gate"*) and L-204 (*"the old gate"*, an alias of North Gate). L-301 also mentions the north gate but is in chapter 3, so it is not flagged.
   - **Keep the edit: $1,069** (en $399, fr $324, de $346) against **Revert: $0**, both marked as estimates.
   - **Linked Jira work**, with *Already done — made from old text?* on the finished French subtitle issue and *Due soon* on the quest-log and VO-session issues.
   - A **Next action** asking you to review the contradictions.

### 2. Confirm or dismiss contradictions

1. Open **Possible contradictions**. **Confirm** L-202 and L-203, **Dismiss** L-204.
2. The keep cost rises to **$2,154**, because confirmed lines have to be rewritten and recorded again. Decisions are remembered across re-scans; **Undo** sets one back to open.

### 3. Keep the edit and assign retakes

1. Choose **Keep the edit and assign retakes**.
2. RetakeRadar creates Jira tasks in your project: one per actor (for example *Retakes: Asha Patel — Emberfall …*) and one per language for dubs, subtitles and text, each with the old and new text. They are listed under **Retake tasks**.
3. Choose it again: the tasks are reported as unchanged, not duplicated.
4. Open a task in Jira. The **RetakeRadar** issue panel shows its lines and a **Mark as recorded** button. When all its lines are marked as recorded, the task is closed with a comment.

### 4. A comma-only edit does nothing

Remove the comma in L-102 (*Then we ride for Emberhold, tonight.*), publish and re-scan: no stale assets, no tasks, no cost change. Changing `!`, `?` or `...` instead shows the line as **to review**.

### 5. Revert

Choose **Revert the edit…** and confirm. RetakeRadar writes the recorded text back to the page as a new page version (nothing is deleted), the dashboard returns to up to date, and retake tasks that are no longer needed are closed with a comment.

### 6. Ask Rovo

Open **Ask Rovo**, pick the **RetakeRadar** agent and try *"Is chapter 2 ready to ship?"*, *"What did the last script edit break, and what does keeping it cost?"* or *"Plan the recording session for each actor"*. Answers match the dashboard figures. If several script pages are tracked, the agent asks which one you mean.

## Setup (development)

Requirements: Node.js 22 or 24, the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/), and an Atlassian cloud site with Confluence (Jira optional, needed for tasks and the issue panel). Rovo must be enabled on the site for the agent.

```powershell
npm install
forge login
forge register            # only if you fork: creates your own app id
forge deploy -e development
forge install --site <your-site>.atlassian.net --product confluence -e development
forge install --site <your-site>.atlassian.net --product jira -e development
```

Then open **Confluence → Apps → RetakeRadar** and choose **Load sample game**, or track your own script page.

### Tests

```powershell
npm test       # unit tests for parser, classifier, ripple, cost, tasks, agent answers, storage packing
npm run lint
forge lint
```
