import type { SharedCapabilityGroup } from '@/common/types/platform/sharedCapabilityGroups';

/** Explicitly reviewed ordinary operations. Unlisted operations always receive
 * individual approval, regardless of remembered group consent. Host checks remain mandatory. */
const ordinary: Record<SharedCapabilityGroup, ReadonlySet<string>> = {
  desktop: new Set(), // Existing native window/system authority is handled separately.
  agents: new Set(['agent_sessions','agent_targets','agent_track','agent_result']),
  browser: new Set(['browser_open','browser_read_text','browser_scroll','browser_screenshot','browser_research','browser_list_tabs','browser_extension_list','browser_summarize_video','extract_content','quick_test_discover','quick_test_status','quick_test_audit','quick_test_capture','editor_read','editor_list']),
  office: new Set(['office_get_capabilities','office_read_document','office_search_replace','office_replace_passage','office_insert_text','office_append_text','office_replace_all','office_apply_headings','office_insert_toc','office_format_text','office_format_passage','office_insert_table','office_set_cells','office_create_premium_doc','office_create_premium_deck','office_add_agenda_slide','office_add_comparison_slide','office_add_timeline_slide','office_add_process_slide','office_add_metrics_slide','office_add_architecture_slide','office_add_speaker_notes','office_apply_slide_transitions','office_apply_object_animations','office_review_object_animations','office_structure_report','office_open_visual_review','office_review_premium_quality']),
  automation: new Set(['automation_get_capabilities','automation_plan_workflow','automation_list_workflows','automation_get_workflow']),
  music: new Set(['music_get_project','music_set_tempo','music_add_track','music_set_track_volume','music_set_track_pan','music_assign_sampler','music_add_pattern_clip','music_set_step','music_add_effect','music_set_effect_param','music_listen','music_match_tempo_to_audio','music_comp_progression_in_heard_key']),
  knowledge: new Set(['rtk_lookup']),
  notifications: new Set(['notifications_recent','notifications_summary']),
  search: new Set(['web_search','image_search','video_search','article_read']),
  workspace: new Set(['tomny_read','tomny_glob','tomny_search','tomny_wiki','tomny_compass','tomny_diff','tomny_compact','tomny_library_search']),
  packages: new Set(), // Catalog is already gated; signed package execution keeps version-specific approval.
  selector: new Set(['tools_search','tools_guide','tools_recall']),
  secrets: new Set(['tomny_secret_list']), // Opaque metadata only. Use/capture/access retain separate approval.
};
export function usesCapabilityGroupConsent(group: SharedCapabilityGroup, tool: string): boolean {
  return ordinary[group].has(tool);
}
