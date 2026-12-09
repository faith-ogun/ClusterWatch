// Resolver functions for the Jira panel. The work item comes from Forge's own context, never from
// the browser, so a panel can only read or change the watch on the work item it is shown on.

import Resolver from '@forge/resolver';
import { getPanel, saveWatch } from './panel/data.js';

const resolver = new Resolver();
const issueKeyOf = (req) => req.context.extension.issue.key;

resolver.define('getPanel', async (req) => getPanel(issueKeyOf(req)));
resolver.define('saveWatch', async (req) => saveWatch(issueKeyOf(req), req.payload || {}));

export const handler = resolver.getDefinitions();
