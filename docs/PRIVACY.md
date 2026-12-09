# Cluster Watch privacy policy

Last updated: 9 December 2026

Cluster Watch is a Forge app for Jira and Confluence that watches public NCBI Pathogen Detection SNP clusters for outbreak investigations. This policy says what it stores, where, and why.

## What Cluster Watch stores

All of it is kept in Atlassian's Forge app storage, on Atlassian's infrastructure, for the site where the app is installed:

- **Watches:** for each Jira work item that watches a cluster, the cluster accession, the index isolate run accessions, the SNP threshold and any public milestones entered (date and label).
- **Public NCBI data:** a cached copy of each watched cluster as published by NCBI Pathogen Detection (isolate accessions, country, source type, collection and creation dates, the SNP tree), and the history of which isolates joined or left each watched cluster.
- **Settings:** for each task role (outbreak lead, epidemiologist, international liaison, food safety lead, lab liaison), the Atlassian account ID and display name of the person chosen; the default SNP threshold.
- **Bookkeeping:** keys of the work items and Confluence pages the app created, and the title and address of the latest weekly brief.

Cluster Watch does not store patient data, case data or line lists. Investigations link out to case systems instead.

## What Cluster Watch writes into your Atlassian products

- **Jira:** subtasks on watched investigations (with assignee and due date), comments, links to the weekly brief, and, for the demo, a space called "Outbreak investigations" and one investigation.
- **Confluence:** a space called "Outbreak investigations" and one weekly brief page per investigation per week.
- **Teamwork Graph** (only after a site admin connects it): one document per cluster version, holding the public NCBI isolate data, linked to the work items that watch it.

## Data leaving Atlassian

None. The app's only outside connection downloads public files from NCBI (ftp.ncbi.nlm.nih.gov). Nothing about your site, your users or your work is sent there or anywhere else. The app uses no analytics, advertising or third-party services.

## The Rovo agent

The Cluster Watch agent answers from the app's stored data and from Jira. Before it describes an investigation, it checks with Jira that the person asking can open that work item.

## Retention and deletion

Data stays in the app's storage while the app is installed. Uninstalling the app removes its storage under Atlassian's rules for Forge apps. Work items, comments and Confluence pages the app created belong to your site and stay until you delete them.

## Contact

Questions about this policy or the app go to the support contact shown on Cluster Watch's installation page.
