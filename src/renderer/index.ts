import type { BrowserState } from '../shared/types.js';
import { setupDataWorkspace, refreshDataView } from './data-workspace.js';
import { app, reportBounds, syncOverlay } from './app-state.js';
import { showError } from './dom.js';
import { refreshPanelLabels, setupPanel, togglePanel } from './panel.js';
import { renderProfiles, setupProfileControls } from './profiles-ui.js';
import { openProfilesModal, refreshProfilesModal, renderProfilesModal, setupProfilesModal } from './profiles-modal.js';
import { focusAddress, renderTabs, setupNavigation } from './tabs-ui.js';
import { renderStatus, setupEngineControls } from './status-ui.js';
import { setupIntervention } from './intervention.js';
import { setupActivityFeed } from './activity.js';
import { setupMcpConfigModal } from './mcp-modal.js';
import { renderMediaMode, setupMediaToggle, toggleMediaMode } from './media-ui.js';
import { initLanguage, onLanguageChange, t } from './i18n.js';
import { refreshActivityCounter } from './activity.js';

/** Renderer entry point: wires the UI modules to state pushed by the main process. */
function render(state: BrowserState): void {
  renderStatus(state);
  renderMediaMode(state);
  const previousId = app.current?.activeTabId;
  const previousProfileId = app.current?.activeProfileId;
  app.current = state;
  renderProfiles(state, previousProfileId);
  renderProfilesModal(state);
  renderTabs(state, previousId);
}

// Texts are drawn from the dictionary, so the language must be known before anything renders.
await initLanguage();

setupPanel();
setupMediaToggle();
setupNavigation(togglePanel);
setupProfileControls();
setupProfilesModal();
setupEngineControls(render);
setupIntervention();
setupActivityFeed();
setupDataWorkspace();
setupMcpConfigModal();

new ResizeObserver(reportBounds).observe(document.getElementById('browser-surface')!);

// The web page is a native view drawn above this UI: hide it while any dialog is open.
// reportBounds re-sends the state on every render as well, so it cannot stay stale.
new MutationObserver(syncOverlay).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
syncOverlay();
// Ctrl+Shift+L while the app UI has focus; the menu accelerator covers a focused web page.
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'l') { event.preventDefault(); toggleMediaMode(); }
});
// Redraw the parts of the UI that are built in code (the static ones are refreshed by applyStatic).
onLanguageChange(() => {
  refreshPanelLabels();
  if (app.current) render(app.current);
  refreshProfilesModal();
  refreshActivityCounter();
  void refreshDataView();
});

window.browser.onState(render);
window.browser.onFocusAddress(focusAddress);
window.browser.onMenuAction?.(action => {
  if (action === 'toggle-panel') togglePanel();
  if (action === 'manage-profiles') openProfilesModal();
  if (action === 'toggle-media') toggleMediaMode();
});

void window.browser.getState().then(state => {
  if (!app.current) render(state);
  void refreshDataView();
}).catch(() => showError(t('error.startFailed')));
