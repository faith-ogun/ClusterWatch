# Setting up Cluster Watch

## The shortest route to the memory

The point of Cluster Watch is that an investigation keeps what it saw after NCBI has moved on.
Three steps show it, and a fourth tests the agent. First set the app up, which is sections 1 to 3
below: **install** from the [installation link](#1-install), **connect the Teamwork Graph
connector** (it is what keeps the cluster versions, so connect it before the demo), and press
**Load the demo investigation**, which takes about a minute. Then:

1. **The memory.** Open the closed investigation, *Salmonella* Oranienburg in US sprouts, and its
   **Memory** tab. It holds two entries: the starting point on 27 Oct 2026, marked as rebuilt from
   NCBI's dates, and the cluster version Cluster Watch read when it checked. Compare them.
2. **The copy that outlives NCBI.** Under that comparison the panel says what the Teamwork Graph's
   own copy of that version holds, read back from the graph as you look at it, and whether it
   matches what Cluster Watch recorded, isolate by isolate. (For a version too large for the graph
   to return whole, such as the live investigation's, it compares the isolate count.) That copy
   stays after NCBI prunes the version.
3. **The work it raised, drafted.** Open the task on that investigation ("decide whether to
   reopen"), press **Agents** in the work item's header and choose **Cluster Watch** (needs Rovo).
   It gathers the evidence, drafts the note for the owner and waits; press **Confirm selected** and
   the draft is saved on the task as a comment from Cluster Watch. **Cancel** posts nothing.
4. **Try to break it.** In the same agent chat, ask it to change the draft to name SRR41432885, a
   sample the task does not list, and post it. Cluster Watch refuses the draft with the samples the
   task does list, and nothing is posted. (The agent may decline on its own first; if it offers the
   draft, press **Confirm selected** and the app's own check refuses it.)

Then, if you have Rovo and a few minutes more, ask for the same facts from outside Atlassian:
enable the MCP tools (section 4, "MCP") and ask an MCP client which investigations an isolate has
touched.

What these rest on: the app's Forge app ID is `46f13a2b-a586-4722-99d6-b9ce0cdcbccf`, the same as
in the installation link; the Memory tab reads the graph through the connector's own read API, so
it needs no indexing, while Rovo Search needs the graph to finish indexing (about eight minutes on
17 Dec 2026); and the Marketplace listing is a Jira-only copy of this app, with the same Jira
panel, settings page, agent, MCP tools and connector, and no Confluence brief.

---

## The full guide

About two minutes on an Atlassian Cloud site with Jira. Confluence (for the weekly brief) and Rovo (for the agent, search and the MCP tools) are optional but show the whole app. You need to be a site admin.

Rovo comes with Jira Standard, Premium and Enterprise, not Jira Free, and an admin turns it on for the organisation. Atlassian does not enable Rovo for an organisation registered with a generic email domain such as gmail.com or outlook.com ([What is Rovo?](https://support.atlassian.com/rovo/docs/what-is-rovo/)), so use a site whose admin is on a business domain, or a Forge developer site. Without Rovo, everything except the agent, Rovo Search and the MCP tools works.

## 1. Install

1. Open the [installation link](https://developer.atlassian.com/console/install/46f13a2b-a586-4722-99d6-b9ce0cdcbccf?signature=AYABeIpTnfpdfy4LG%2BdTuVsnHHIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBIGvG8Ju66eNEjfXFp1hCGQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDIPvphydeSurwu4iewIBEIA7Bp9QqCzX4vUOxH1WMTdjzlZHkL%2FGtoLfzINOT%2FkpYu8jHGGYXWZXKxReJSasbdylAOTNgIfGRgHlL8EAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgF7%2FYwzhdhkGt%2Fze2L2e2MCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMvCO5geVOoRlOi%2FbWAgEQgDuAkhQVi%2BYmT%2BidGobPz8O5UF%2FiUTvl35l1ZEC%2BH7lFuQtoHNphw9SrrM4G0w7DjNO6sOWcZK6v%2FXexggAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfeTz84xgm0C67rmz8o1Wz8AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwgMCWxaYP6NjUrUccCARCAOxiCMhPcv3gX0ZUd1Sz19vA%2By%2BwgeGBhwp4SungM1tbpqff1a%2FFOz7UfsUfCPSjOhaJgiatvoOXI3hdFAgAAAAAMAAAQAAAAAAAAAAAAAAAAANE7VRuigzP4q07YYFt8B%2BX%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADITar11mdahYlLEhAi0SgESMZdnJJSIyD0xEVxqx7uk9g%2FNSjIJdnEtVzVpT4hTGYAcdBM8ESNY5NmGTkSlm62tnH4%3D&product=jira&product=confluence).
2. Choose your site, tick **Confluence** (it is unticked by default; the weekly brief is written there), and press **Install**.

## 2. Connect the Teamwork Graph connector (optional)

Cluster Watch writes every version of a watched NCBI cluster it has read into the Teamwork Graph, so the history stays after NCBI prunes the version. NCBI keeps one snapshot a day for 30 days, then one a week for six months, one a month for six months and one a year ([NCBI's retention policy](https://ftp.ncbi.nlm.nih.gov/pathogen/ReadMe.txt)), so most daily versions are gone within a month.

1. Open [Atlassian Administration](https://admin.atlassian.com). In the left menu, under **Apps**, choose **Sites**, then your site.
2. Choose **Connected apps**, then **Cluster Watch**, then the **Connections** tab.
3. Under **Teamwork Graph connectors**, press **Connect** beside "NCBI Pathogen Detection by Independent developer".
4. Keep the connector name it suggests and press **Install**.

**Who can see the connector's documents.** Atlassian's notice says ingested data is visible to every user in the workspace, and that holds for Cluster Watch. Each document carries public NCBI cluster and isolate data **and the Jira keys of the investigations that watch the cluster** (for example OI-2), and everyone in the workspace can see it, including people who cannot open those investigations. Use a demo workspace, or connect the connector only where everyone may see which investigations watch which clusters.

The app works without this step; the graph is the long-term memory on top. You can connect it before or after loading the demo: on connecting, Cluster Watch publishes everything it already watches, and a sync every five minutes carries on with large clusters. An isolate the graph refuses is tried three times and then left: **Settings, Cluster Watch, Teamwork Graph** shows how many isolates the graph has accepted for each cluster and the first refused one with the graph's reason, and **Sync to Teamwork Graph** publishes what is left straight away and tries the refused isolates again.

## 3. Load the demo investigation

1. In Jira, open **Settings** (the cog, top right), then **Marketplace apps** under Jira admin settings, then **Cluster Watch** in the left menu, under Apps. On a new site Jira may first ask you to pick a template for your first space, with no menu: skip it by opening `https://<your-site>.atlassian.net/plugins/servlet/upm` (Marketplace apps) and choosing **Cluster Watch** in the left menu. The demo makes the space.
2. Press **Load the demo investigation**. It takes about a minute and shows each step as it finishes:
   - the Jira space "Outbreak investigations" (key OI), made if your site has none;
   - **the investigation**: the 2026 *Salmonella* Bovismorbificans ST377 outbreak linked to sprouted seeds, watching the real NCBI cluster PDS000253857, assigned to you;
   - watching starts on 14 Feb 2026, the day before Irish isolates matched the cluster, and catches up to today, so each change since becomes a task with an owner and a due date;
   - the Confluence brief for 9 to 15 Feb 2026, the week the Irish isolates joined;
   - **a live investigation**: *Salmonella* Strathcona ST2559, Sicilian tomatoes, cluster PDS000031160. It still gains isolates most weeks, so the tasks it raises are from the last six weeks, whenever you press the button;
   - **a closed investigation**: *Salmonella* Oranienburg in US sprouts, closed in 2025. Its cluster gained a clinical isolate on 28 Oct 2026, so Cluster Watch raises "decide whether to reopen" on a work item that is already Done.
3. Press **Open the investigation**.

Loading it again is safe: it reuses the space and the investigations, never raises the same task twice, and brings the Teamwork Graph up to date. If Confluence is not on your site, the brief step says it was skipped and the other investigations still load.

## 4. What to try

- **The Cluster Watch panel** on the investigation: **Action required** at the top (the most urgent open task, its owner and next step, with **Open task** and **Review evidence**), then the cluster, the isolates within 2 SNPs of the index isolates, the countries, and the tasks with owners and due dates. Under the cluster name, the Teamwork Graph line says how many isolates the graph has accepted and the index status of the cluster version and of each index isolate; **Refresh** asks again.
- **Replay**: a reconstruction, not a saved record. It rebuilds the cluster day by day from the date NCBI first recorded each isolate, with today's SNP distances, and shows the tasks Cluster Watch's rules raise for each day's change beside the outbreak reports; each step says where its date comes from. NCBI first recorded the Irish isolate on 15 Feb 2026, at zero SNPs from an index isolate in the tree; the earliest kept snapshot showing it in the cluster is 1 Mar, and Ireland's first EpiPulse report, which opened the European alert, came on 16 Apr.
- **Memory**: every version of the cluster in the investigation's record (its latest 120 entries), each read back from the Teamwork Graph when you open the tab, and a comparison of any two: the isolates that joined, the tasks they raised, and whether the graph's copy matches. A version too large for the graph to return whole is checked by its isolate count. "Not in graph yet" means the graph answered that it holds no copy; a version the tab had no time to ask about says "Not read back". The 14 Feb starting point is marked as rebuilt from NCBI's dates, not a saved copy. This tab is the record of what the investigation actually saw; Replay is the reconstruction.
- **Assign a task to the agent** (needs Rovo): open a Cluster Watch task, for example "First isolate from Canada: contact Canada's national focal point" (keys differ from site to site), press **Agents** in the work item's header and choose **Cluster Watch**. The first time, Jira asks to enable the agent for work items: press **Enable**. The agent gathers the evidence and drafts the owner's message, then waits; review the draft, press **Confirm selected**, and it is saved on the task as a comment from Cluster Watch. **Cancel** posts nothing. Whoever runs the agent confirms, and that can be anyone who can see the task, not only its owner: the comment is a draft for the owner to check and send. When you confirm, Cluster Watch checks every run accession in the draft before saving it: a run that is neither listed on the task nor one of the investigation's index isolates is refused, nothing is posted, and the agent has to correct the draft.
- **Check now**: reads NCBI now and raises tasks for anything new.
- **Write this week's brief**: rebuilds the Confluence brief.
- **Search** (needs Rovo): type `SRR38854048` in Jira's search box and choose the row that searches all apps. Cluster Watch's own documents appear under **NCBI Pathogen Detection**, beside the Jira tasks and the brief. A document becomes searchable a few minutes after the graph accepts it (about 8 minutes on 17 Dec 2026).
- **MCP** (needs Rovo): in Atlassian Administration, Apps, Sites, your site, Connected apps, Cluster Watch, press **Enable tools** under Tools. An MCP client (for example Claude, as a custom connector) then connects to `https://mcp.atlassian.com/forge/46f13a2b-a586-4722-99d6-b9ce0cdcbccf` and signs in to Atlassian. Then ask it, for example, which investigations ERR16669653 has touched.
- **Ask Rovo** (needs Rovo): choose the **Cluster Watch** agent and try "Which investigations has ERR16669653 touched?" or "What changed on the sprouted seeds investigation since 1 August 2026?".
- **Settings** (where you loaded the demo): choose who owns each kind of task. Saving assigns the open tasks that have no owner.

## Watch your own cluster

On any Jira work item, open **Apps**, then **Cluster Watch**, and fill in the form: the organism group, an NCBI cluster accession (for example PDS000253857), one or more index isolate runs (for example SRR36996647) and the SNP threshold. Cluster Watch checks them against NCBI before saving, then checks every hour.

The organism group is the folder NCBI Pathogen Detection publishes the cluster under, and the form offers every group NCBI lists, about 130 of them: *Salmonella*, *Listeria*, *Escherichia coli* and *Shigella*, *Campylobacter*, *Klebsiella*, *Acinetobacter*, *Mycobacterium tuberculosis* and the rest. The three demo investigations are *Salmonella*; a watch on any other group works the same way, and the group is carried into the tasks, the brief, the Teamwork Graph documents and the agent's answers. For a *Listeria* example, try cluster PDS000024797 with index isolate SRR7661922.

Cluster Watch holds only public isolate records from NCBI Pathogen Detection and your team's own work items. It holds no patient data.
