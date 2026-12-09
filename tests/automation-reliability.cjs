// Electron + MCP reliability regression suite. Cases live in tests/reliability/*.cjs.
// Filter cases with RELIABILITY_FILTER=<regex>.
const { runReliabilitySuites } = require('./reliability/harness.cjs');

runReliabilitySuites([
  require('./reliability/interaction.cjs'),
  require('./reliability/forms-and-state.cjs'),
  require('./reliability/profiles-and-ui.cjs'),
  // Last: it ends the shared task and starts its own to test per-task dialog policy.
  require('./reliability/draw-and-dialog.cjs'),
]).catch(error => { console.error(error); process.exitCode = 1; });
