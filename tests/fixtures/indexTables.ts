/**
 * The tables of the symbol index and their columns, as breakingIndexChanges.test.ts expects
 * them. A new table or column gets a line or a word here and nothing else. Before removing or
 * renaming one, add a line to BREAKING_INDEX_CHANGES: servers without the change still read it.
 */
export const INDEX_TABLES: Record<string, string> = {
  _index_meta: 'key value',
  code_patterns:
    'id pattern_name pattern_type common_methods dependencies usage_examples frequency domain characteristics',
  edt_metadata:
    'id edt_name extends enum_type reference_table relation_type string_size database_string_size display_length label model',
  event_handlers: 'id symbol_id handler_class handler_method model kind target_kind target member event attribute',
  extension_metadata:
    'id extension_name extension_type base_object_name added_fields added_methods added_indexes coc_methods event_subscriptions model',
  form_datasources: 'id form_name datasource_name table_name allow_edit allow_create allow_delete model',
  form_patterns: 'form_name model node_path control_name control_type pattern pattern_version child_sequence',
  indexed_files: 'file_path mtime_ms model',
  label_uses: 'id label kind object_type object_name member property uses model',
  macro_defines: 'id macro_name define_name define_value model',
  map_mappings: 'id map_name mapping_table field_connections model',
  menu_item_targets: 'id menu_item_name menu_item_type target_object target_type security_privilege label model',
  object_source: 'object_type name model xml_gz indexed_at',
  property_stats: 'node_type property value model count',
  report_references: 'id report_name target_kind target place uses model',
  security_grants: 'id from_type from_name to_type to_name model extension_name',
  security_policies: 'id policy_name primary_table query_name operation constrained_table label model',
  security_privilege_entries: 'id privilege_name entry_point_name object_type access_level model',
  service_group_members: 'id group_name service_name model',
  service_operations: 'id service_name operation_name method_name idempotent model',
  symbols:
    'id name type parent_name signature file_path model package_name description tags source_snippet source complexity used_types method_calls inline_comments extends_class implements_interfaces visibility usage_example usage_frequency pattern_type typical_usages called_by_count related_methods api_patterns',
  symbols_fts: 'name type parent_name signature description tags source_snippet inline_comments',
  symbols_name_fts: 'name',
  symbols_source_fts: 'source',
  system_enums: 'name value_names',
  table_indexes: 'id table_name index_name fields is_unique is_primary is_clustered model',
  table_relations: 'id source_table target_table relation_name constraint_fields model',
};
