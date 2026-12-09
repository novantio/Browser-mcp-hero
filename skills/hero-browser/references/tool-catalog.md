# Tool catalog

Hero exposes 118 tools (`browser_*` and data tools). The 40 `core` tools are enabled at first. Recovery tools (`browser_reload`, `browser_read_text`, `browser_restart_app`, `browser_unlock_profile`, `browser_request_human_intervention`, `browser_cancel_task`, `browser_get_task_status`) are always enabled across every preset, and `browser_observe` auto-enables form/upload/canvas tools when needed. Use `browser_set_tool_preset` to open more (`auto`, `automation`, `data`, `all`) and `browser_get_tool_preset` to see what is on.

## Core: day-to-day browsing

| Job | Tools |
|---|---|
| Profiles and tasks | `browser_list_profiles`, `browser_get_profile_logins`, `browser_set_profile_mode` (`readOnly`), `browser_switch_profile`, `browser_unlock_profile`, `browser_start_task` (`readOnly`, `dialogPolicy`, `activateProfile`), `browser_complete_task`, `browser_get_task_status` (`recentActions`), `browser_pause_task`, `browser_resume_task`, `browser_cancel_task`, `browser_duplicate_profile` |
| Tabs and navigation | `browser_navigate` (`waitForStable`), `browser_back`, `browser_reload` (`hard`, `force`, `clearStorage`, `saveSnapshot`), `browser_list_tabs`, `browser_new_tab`, `browser_switch_tab`, `browser_close_tab` |
| Reading | `browser_read_text`, `browser_extract_list`, `browser_extract`, `browser_screenshot` (normalized 1:1 to CSS viewport pixels; `returnFormat`, `imageFormat`, `quality`, `maxWidth`, `scale`, `grid`, `gridSize`, `compareWithPrevious`, `includeCursor`), `browser_set_media_mode` |
| Interacting | `browser_observe` (includes `viewport`, `scroll`, `<canvas>` & element `bounds`, `overlays`, and filters `region`, `nearElementId`, `roles`, `tags`, `query`, `maxElements`), `browser_act`, `browser_click` (`relative`, `waitForStable`, `hitTarget`, `domChanges`, `overlays`), `browser_type`, `browser_fill_form`, `browser_press_key`, `browser_mouse_move` (`relative`, `waitForStable`, `path` & multi-stroke `strokes` with `onCanvas`, `canvasChanged`, `crossedElements`, `nonCanvasTargets`, `overlays`, `warning`), `browser_draw_path` (`svgPath`, `svgPaths`, `shapes`, `speed` incl. `instant`, `color`, `tool`, `lineWidth`, `fill`, `fillSpacingPx`, `returnPreview`; result has `fromCanvas`/`toCanvas`, `applied`, `fillStrokes`), `browser_scroll`, `browser_wait` (`layoutStable`, `scrollStable`, `networkIdle`, `selector`, `text`, `ms`), `browser_evaluate` |
| Humans and recovery | `browser_request_human_intervention` (`waitSeconds`), `browser_restart_app`, `browser_set_storage` |
| Presets | `browser_set_tool_preset`, `browser_get_tool_preset` |

## Automation preset: finer control

`browser_forward`, `browser_find_element`, `browser_hover`, `browser_drag_and_drop`, `browser_select_option`, `browser_inspect_form`, `browser_upload_file`, `browser_wait_for_download`, `browser_get_dom`, `browser_get_state`, `browser_get_console_logs`, `browser_get_network_activity`, `browser_detect_challenge`, `browser_create_checkpoint`, `browser_rollback_checkpoint`, `browser_list_tasks`, `browser_set_visibility`.

Profile management: `browser_create_profile`, `browser_rename_profile`, `browser_delete_profile` (needs `confirm: true`), `browser_switch_profile`, `browser_unlock_profile`.

Cookies and storage (only on request): `browser_get_cookies`, `browser_set_cookie`, `browser_get_storage`, `browser_set_storage`.

Engine: `browser_get_engine_status`, `browser_check_engine_update`.

## Data preset: scraping and datasets

| Job | Tools |
|---|---|
| Scrape jobs | `scrape_create_job` (does not start by itself), `scrape_run_job`, `scrape_pause_job`, `scrape_resume_job`, `scrape_cancel_job`, `scrape_delete_job`, `scrape_list_jobs`, `scrape_get_status`, `scrape_get_results` (with provenance) |
| Extraction | `data_extract_multistrategy` (network, embedded JSON, DOM, ARIA, in that order), `browser_extract_schema`, `browser_collect` (infinite scroll with de-duplication), `discovery_get_links` |
| Self-healing | `scraper_heal_selector`, `browser_heal_selector`, `schema_check_drift` |
| Recording | `recorder_start`, `recorder_stop`, `recorder_list`, `recorder_update`, `recorder_create_job` |
| Monitoring | `monitor_create`, `monitor_run`, `monitor_get_history`, `monitor_get_changes`, `monitor_compare_snapshots` |
| Datasets | `dataset_build`, `dataset_list`, `dataset_get_quality`, `dataset_get_rows`, `dataset_export` (local, never overwrites) |
| Network | `network_get_requests`, `network_get_recipe`, `network_replay_recipe` |
| Crawl queue | `frontier_push_urls`, `frontier_pop_batch`, `frontier_get_stats` |
| Review | `review_list_items`, `review_resolve_item` |
| Search and analysis | `data_search`, `search_set_embeddings`, `search_semantic`, `entity_candidates`, `entity_link`, `analytics_get_activity_timeline`, `analytics_get_trends`, `analytics_detect_anomalies`, `analytics_compare_entities`, `analytics_get_graph` |
| Overview and lineage | `data_get_overview`, `data_get_lineage`, `copilot_synthesize_job` |
