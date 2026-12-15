// RegTrail Forge functions (handlers referenced from app/manifest.yml `function:` entries).
import {
  actionHandler,
  explainRule,
  getContextPack,
  getPartnerKris,
  getRadar,
  getRun,
  listOpenIssues,
  recordDecision,
  runTest,
  safe,
} from './actions/handlers';

// Current manifest: one function `action-fn` -> index.actionHandler for all 8 actions (dispatch by action key).
export { actionHandler };

// One-handler-per-action exports, for a manifest that binds each action to its own function (recommended; see
// the WP6 report). Each never throws and returns a small structured object.
export const runTestAction = safe(runTest, 'run-test');
export const getRunAction = safe(getRun, 'get-run');
export const getPartnerKrisAction = safe(getPartnerKris, 'get-partner-kris');
export const getRadarAction = safe(getRadar, 'get-radar');
export const listOpenIssuesAction = safe(listOpenIssues, 'list-open-issues');
export const explainRuleAction = safe(explainRule, 'explain-rule');
export const getContextPackAction = safe(getContextPack, 'get-context-pack');
export const recordDecisionAction = safe(recordDecision, 'record-decision');

export { hubResolver } from './resolvers/hub';
export { panelResolver } from './resolvers/panel';
export { adminResolver } from './resolvers/admin';
