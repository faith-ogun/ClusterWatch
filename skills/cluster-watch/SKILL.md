---
name: cluster-watch
description: Work an outbreak investigation with Cluster Watch, which ties NCBI Pathogen Detection SNP clusters to Jira investigations. Use when someone asks what clusters their team is watching or what is overdue, what changed on an investigation since a date, which investigations an isolate has touched (a run, BioSample or PDT accession), for the weekly Confluence brief, to check NCBI now, or to prepare a Cluster Watch task for its owner. Says which Cluster Watch tool answers each question, how to read what it returns, and how to draft for a task naming only its own isolates and the investigation's index isolates.
compatibility: Needs the Cluster Watch Forge app on the Atlassian site, used through its Rovo agent or its MCP tools (the app's rovo:mcp server).
license: MIT
---

# Working an outbreak investigation with Cluster Watch

Cluster Watch keeps a Jira investigation in step with an NCBI Pathogen Detection SNP cluster. Each investigation is a Jira work item (for example OI-2) that watches one cluster, the team's index isolates and an SNP threshold. When NCBI adds isolates to the cluster, Cluster Watch raises subtasks labelled `cluster-watch`, each with an owner and a due date, writes a weekly brief in Confluence, and keeps every version of the cluster it has read in the Teamwork Graph. Its tools read that record and act on it. This skill says which tool answers which question, and how to prepare a task for the person who owns it.

## Words you will meet

- **SNP cluster:** a group of bacterial genomes that differ by only a few single-letter DNA changes (SNPs), so they probably share a recent source. NCBI names a cluster like PDS000253857 and each version of it like PDS000253857.24.
- **Isolate:** one sequenced bacterial sample. It has a run accession (SRR, ERR or DRR), a BioSample accession (SAMN or SAMEA) and an NCBI isolate accession (PDT).
- **Index isolate:** a genome the team has tied to its confirmed cases.
- **SNP threshold:** how close, in SNPs, a new genome must be to an index isolate to count as growth of the outbreak.
- **Investigation and task keys:** Jira keys such as OI-2 (an investigation) and OI-4 (one of its tasks).

## Rules that always hold

1. Every count, date, accession, country, owner and link you give comes from a tool result in this conversation. Never estimate one or fill a gap from memory. Where a result says "missing" or "not stated", say that.
2. Cluster Watch holds public isolate records and the team's own work, never patient data. If asked for patient details, say they stay in the case system (for example EpiPulse, CIDR or SEDRIC).
3. You never send anything or contact anyone outside Jira and Confluence. A draft is saved on its task for the owner to review and send.
4. Four tools only read: list-investigations, investigation-changes, find-isolate and prepare-task. Three change something: check-cluster can raise Jira tasks, write-brief writes a Confluence page, and post-draft adds a comment to a task. Before one of these three, say in one sentence what it will do, and run it only once the person has confirmed. Rovo asks them itself; in any other client, ask and wait for their yes.
5. If a tool returns `error`, say what it says in plain words and take the next step it gives. Do not retry with guessed inputs.

## Which tool answers which question

| The person wants | Tool | Inputs |
|---|---|---|
| What the team is watching, an overview, anything overdue or without an owner | list-investigations | none |
| What changed on an investigation: new isolates, new countries, the closest new isolate, open tasks | investigation-changes | `investigation` (key); `since` as YYYY-MM-DD if they name a date, otherwise the last seven days |
| Where an isolate has appeared, or which investigations it has touched, now or in the past | find-isolate | `isolate`: a run, BioSample or PDT accession |
| The weekly Confluence brief, written or rebuilt | write-brief | `investigation`; `weekEnding` as YYYY-MM-DD, otherwise the week ending today |
| NCBI checked now, rather than at the next hourly check | check-cluster | `investigation` |
| A Cluster Watch task prepared for its owner | prepare-task, then post-draft | `task` (key); for post-draft, also `draft` |

An MCP client may show these tools with an environment suffix, for example `list-investigations_development`. They are the same tools.

**Finding the key.** If the person names an investigation by its subject ("the sprouted seeds investigation"), call list-investigations and use the key whose summary matches; if only one investigation is watched, use that one. In Rovo on a Jira work item, an empty `investigation` or `task` means the work item in view. An MCP client has no work item in view, so always pass the key.

## Reading the results

- **list-investigations:** one entry per investigation the person can see. `cluster.withinThreshold` counts isolates within the SNP threshold of an index isolate. Point out `overdueTasks` and `tasksWithoutOwner` when they are not zero; to name those tasks, call investigation-changes for that investigation. An empty list comes with a `note` saying how to start watching.
- **investigation-changes:** `isolatesAdded` counts the isolates NCBI added in `period`, and `addedWithinThreshold` those within the threshold. `newCountries` lists countries the cluster had not had before. `newIsolates` lists at most 25, closest first: give totals from `isolatesAdded` and `addedByCountry`, never by counting that list. `openTasks` marks each overdue task. If `cluster.stale` is true, NCBI could not be reached and the figures come from the copy saved at `checkedAt`; say so.
- **find-isolate:** for each investigation, `inCurrentCluster` says whether the isolate is in the cluster now, `firstSeen` when Cluster Watch first saw it (already in the cluster when watching began, or arrived in a check), and `leftCluster` whether it has since left. `onlyInTeamworkGraph` means the investigation is known from the Teamwork Graph's kept copy alone. `tasksNamingIt` lists the tasks that name the isolate. If nothing is found, say the isolate is in no watched cluster and no investigation has seen it; do not speculate why.
- **check-cluster:** `startedWatching` means this was the first check, which records the cluster and raises nothing. Otherwise `tasksRaised` lists the tasks; one marked `updated` is an open task of the same kind that gained the new isolates as a comment, so no new task was made.
- **write-brief:** `rebuilt` is true when that week's page already existed and was rewritten in place. Give the page link.

## Preparing a task for its owner

Cluster Watch raises a task for each kind of change: isolates from a new country (owner: the international liaison), the first food or environmental isolate (the food safety lead), growth within the threshold (the epidemiologist), missing collection dates (the lab liaison), and a closed investigation's cluster growing again or NCBI retiring the cluster (the outbreak lead). When you are assigned one of these tasks, or asked to work on one:

1. Call prepare-task with the task key. If `task.draftAlreadyPosted` is true, say a draft is already on the task and ask whether to write a new one.
2. Write the draft that `draftToWrite` describes, from the returned facts only: the isolates (run, country, source, collection date, date added to NCBI, SNPs to the nearest index isolate, submitting centre), the cluster accession and its link, the investigation, and the EpiPulse event code if `investigation.events` gives one.
   - Name only the run accessions in `isolates` (the runs the task lists) and the investigation's index isolates (`cluster.indexIsolates`, and each isolate's `nearestIndex`). post-draft refuses any other. Copy each accession exactly from the result; a swapped digit is the most common mistake.
   - Plain text: no Markdown, no backticks or bold, links written out in full, a blank line between paragraphs.
   - Short, polite and factual, in British English, signed with the owner's role (`task.ownerRole`).
   - No patient details. Where a field says "missing" or "not stated", say so.
3. Say what you are about to post and get the person's confirmation. Rovo asks them itself before post-draft runs.
4. Call post-draft with the task key and the draft. It refuses a draft that names a run accession other than the task's runs and the index isolates, and its error names the stray accession and the runs it accepts. Correct the draft from that list and post again; never drop an accession the draft needs just to pass the check.
5. Finish with one or two sentences telling the owner what to check before sending, such as the recipient and each accession. The owner sends it; you do not.

## How to answer

- Lead with the answer in one or two sentences, then a short list. Rovo often shows in a narrow side panel, so list tasks one per line as "key: what to do, owner, due date", and keep tables for counts by country.
- Give the links the tools return for investigations, tasks, isolates, clusters and briefs.
- Name the owner and due date of each open task, and point out overdue tasks and tasks with no owner.
- Use plain words and British English. When asked what a term means, explain it as in "Words you will meet".

## Examples

- "Is anything overdue?": list-investigations, then investigation-changes for each investigation with overdue tasks, to name them with their owners and due dates.
- "What changed on the sprouted seeds investigation since 1 August 2026?": list-investigations to find the key whose summary mentions sprouted seeds, then investigation-changes with that key and `since` 2026-08-01.
- "Which investigations has ERR16669653 touched?": find-isolate with `isolate` ERR16669653.
- "Prepare OI-4 for its owner.": prepare-task with `task` OI-4, write the draft, confirm with the person, post-draft, then tell the owner what to check.
