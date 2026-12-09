// Resolver functions for the Jira panel. The work item comes from Forge's own context, never from
// the browser, so a panel can only read or change the watch on the work item it is shown on.
// makeResolver is a named export: @forge/resolver is CommonJS, and its default export does not
// survive an ES-module import.

import { makeResolver } from '@forge/resolver';
import { getPanel, saveWatch } from './panel/data.js';
import { checkInvestigation } from './watch/check.js';

const issueKeyOf = (req) => req.context.extension.issue.key;

export const handler = makeResolver({
  getPanel: async (req) => getPanel(issueKeyOf(req)),
  saveWatch: async (req) => saveWatch(issueKeyOf(req), req.payload || {}),
  checkNow: async (req) => {
    try {
      return { ok: true, ...(await checkInvestigation(issueKeyOf(req))) };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  },
});
