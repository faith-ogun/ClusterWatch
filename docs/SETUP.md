# Setting up Cluster Watch

About two minutes on an Atlassian Cloud site with Jira. Confluence (for the weekly brief) and Rovo (for the agent) are optional but show the whole app. You need to be a site admin.

## 1. Install

1. Open the installation link: TODO: confirm (from the Developer Console, Distribution, once sharing is on).
2. Choose your site and press **Install**. Cluster Watch asks for Jira; if your site has Confluence, add it too, since the weekly brief is written there.

## 2. Connect the Teamwork Graph connector (optional)

Cluster Watch writes every version of a watched NCBI cluster into the Teamwork Graph, so the history stays after NCBI deletes old versions at 30 days.

1. Open **Atlassian Administration**, then **Connected apps**, then **Cluster Watch**, then **Connections**. TODO: confirm the menu names on a fresh site.
2. Press **Connect** beside "NCBI Pathogen Detection". There is nothing to fill in: the data is public.

The app works without this step; the graph is the long-term memory on top.

## 3. Load the demo investigation

1. In Jira, open **Settings** (the cog, top right), then **Apps**, then **Cluster Watch** in the left menu.
2. Press **Load the demo investigation**. It takes about half a minute and shows each step as it finishes:
   - the Jira space "Outbreak investigations" (key OI), made if your site has none;
   - the investigation: the 2026 *Salmonella* Bovismorbificans ST377 outbreak linked to sprouted seeds, watching the real NCBI cluster PDS000253857, assigned to you;
   - watching starts on 14 Feb 2026, the day before Irish isolates matched the cluster, and catches up to today, so each change since becomes a task with an owner and a due date;
   - the Confluence brief for 9 to 15 Feb 2026, the week the Irish isolates joined.
3. Press **Open the investigation**.

Loading it again is safe: it reuses the space and the investigation and never raises the same task twice.

## 4. What to try

- **The Cluster Watch panel** on the investigation: the cluster, the isolates within 2 SNPs of the index isolates, the countries, and the tasks with owners and due dates.
- **Replay**: steps through 2026 day by day, showing the tasks Cluster Watch would have raised on each date beside the public notices. The Irish-UK match was in NCBI on 15 Feb; the first EpiPulse report came on 16 Apr, 60 days later.
- **Check now**: reads NCBI now and raises tasks for anything new.
- **Write this week's brief**: rebuilds the Confluence brief.
- **Ask Rovo**: choose the **Cluster Watch** agent and try "Which investigations has ERR16669653 touched?" or "What changed on the sprouted seeds investigation since 1 August 2026?".
- **Settings** (where you loaded the demo): choose who owns each kind of task. Saving assigns the open tasks that have no owner.

## Watch your own cluster

On any Jira work item, open **Apps**, then **Cluster Watch**, and fill in the form: an NCBI cluster accession (for example PDS000253857), one or more index isolate runs (for example SRR36996647) and the SNP threshold. Cluster Watch checks them against NCBI before saving, then checks every hour.

Cluster Watch holds only public isolate records from NCBI Pathogen Detection and your team's own work items. It holds no patient data.
