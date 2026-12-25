-- The reference tables as releases up to 1.28.0 created them: names compare case-sensitively.
-- Frozen on purpose. Tests open a database in this shape to check that it is upgraded.
CREATE TABLE edt_metadata (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        edt_name TEXT NOT NULL,
        extends TEXT,
        enum_type TEXT,
        reference_table TEXT,
        relation_type TEXT,
        string_size TEXT,
        database_string_size TEXT,
        display_length TEXT,
        label TEXT,
        model TEXT NOT NULL
      );
CREATE TABLE extension_metadata (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        extension_name TEXT NOT NULL,
        extension_type TEXT NOT NULL,
        base_object_name TEXT NOT NULL,
        added_fields TEXT,
        added_methods TEXT,
        added_indexes TEXT,
        coc_methods TEXT,
        event_subscriptions TEXT,
        model TEXT NOT NULL
      );
CREATE TABLE form_datasources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        form_name TEXT NOT NULL,
        datasource_name TEXT NOT NULL,
        table_name TEXT NOT NULL,
        allow_edit INTEGER DEFAULT 1,
        allow_create INTEGER DEFAULT 1,
        allow_delete INTEGER DEFAULT 1,
        model TEXT NOT NULL
      );
CREATE TABLE map_mappings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        map_name TEXT NOT NULL,
        mapping_table TEXT NOT NULL,
        field_connections INTEGER NOT NULL DEFAULT 0,
        model TEXT NOT NULL
      );
CREATE TABLE menu_item_targets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        menu_item_name TEXT NOT NULL,
        menu_item_type TEXT NOT NULL,
        target_object TEXT,
        target_type TEXT,
        security_privilege TEXT,
        label TEXT,
        model TEXT NOT NULL
      );
CREATE TABLE security_duty_privileges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        duty_name TEXT NOT NULL,
        privilege_name TEXT NOT NULL,
        model TEXT NOT NULL
      );
CREATE TABLE security_policies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        policy_name TEXT NOT NULL,
        primary_table TEXT,
        query_name TEXT,
        operation TEXT,
        constrained_table INTEGER NOT NULL DEFAULT 0,
        label TEXT,
        model TEXT NOT NULL
      );
CREATE TABLE security_privilege_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        privilege_name TEXT NOT NULL,
        entry_point_name TEXT NOT NULL,
        object_type TEXT NOT NULL,
        access_level TEXT NOT NULL,
        model TEXT NOT NULL
      );
CREATE TABLE security_role_duties (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        role_name TEXT NOT NULL,
        duty_name TEXT NOT NULL,
        model TEXT NOT NULL
      );
CREATE TABLE service_group_members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_name TEXT NOT NULL,
        service_name TEXT NOT NULL,
        model TEXT NOT NULL
      );
CREATE TABLE service_operations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        service_name TEXT NOT NULL,
        operation_name TEXT NOT NULL,
        method_name TEXT NOT NULL,
        idempotent INTEGER NOT NULL DEFAULT 0,
        model TEXT NOT NULL
      );
CREATE TABLE table_indexes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        table_name TEXT NOT NULL,
        index_name TEXT NOT NULL,
        fields TEXT,
        is_unique INTEGER NOT NULL DEFAULT 0,
        is_primary INTEGER NOT NULL DEFAULT 0,
        is_clustered INTEGER NOT NULL DEFAULT 0,
        model TEXT NOT NULL
      );
CREATE TABLE table_relations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_table TEXT NOT NULL,
        target_table TEXT NOT NULL,
        relation_name TEXT NOT NULL,
        constraint_fields TEXT,
        model TEXT NOT NULL
      );
CREATE INDEX idx_edt_metadata_enum ON edt_metadata(enum_type);
CREATE INDEX idx_edt_metadata_extends ON edt_metadata(extends);
CREATE INDEX idx_edt_metadata_model ON edt_metadata(model);
CREATE INDEX idx_edt_metadata_name ON edt_metadata(edt_name);
CREATE INDEX idx_edt_metadata_ref_table ON edt_metadata(reference_table);
CREATE UNIQUE INDEX idx_edt_metadata_unique ON edt_metadata(edt_name, model);
CREATE INDEX idx_em_base ON extension_metadata(base_object_name);
CREATE INDEX idx_em_model ON extension_metadata(model);
CREATE INDEX idx_em_name ON extension_metadata(extension_name);
CREATE INDEX idx_em_type ON extension_metadata(extension_type);
CREATE INDEX idx_form_datasources_form ON form_datasources(form_name);
CREATE INDEX idx_form_datasources_model ON form_datasources(model);
CREATE INDEX idx_form_datasources_table ON form_datasources(table_name);
CREATE UNIQUE INDEX idx_mm_binding ON map_mappings(map_name, mapping_table, model);
CREATE INDEX idx_mm_map ON map_mappings(map_name);
CREATE INDEX idx_mm_model ON map_mappings(model);
CREATE INDEX idx_mm_table ON map_mappings(mapping_table);
CREATE INDEX idx_mit_model ON menu_item_targets(model);
CREATE INDEX idx_mit_name ON menu_item_targets(menu_item_name);
CREATE INDEX idx_mit_target ON menu_item_targets(target_object);
CREATE INDEX idx_sdp_duty ON security_duty_privileges(duty_name);
CREATE INDEX idx_sdp_model ON security_duty_privileges(model);
CREATE INDEX idx_sdp_privilege ON security_duty_privileges(privilege_name);
CREATE INDEX idx_sp_model ON security_policies(model);
CREATE INDEX idx_sp_policy ON security_policies(policy_name);
CREATE INDEX idx_sp_table ON security_policies(primary_table);
CREATE INDEX idx_spe_entry ON security_privilege_entries(entry_point_name);
CREATE INDEX idx_spe_entry_nocase ON security_privilege_entries(entry_point_name COLLATE NOCASE);
CREATE INDEX idx_spe_model ON security_privilege_entries(model);
CREATE INDEX idx_spe_privilege ON security_privilege_entries(privilege_name);
CREATE INDEX idx_srd_duty ON security_role_duties(duty_name);
CREATE INDEX idx_srd_model ON security_role_duties(model);
CREATE INDEX idx_srd_role ON security_role_duties(role_name);
CREATE INDEX idx_sgm_group ON service_group_members(group_name);
CREATE INDEX idx_sgm_model ON service_group_members(model);
CREATE INDEX idx_sgm_service ON service_group_members(service_name);
CREATE INDEX idx_so_model ON service_operations(model);
CREATE INDEX idx_so_service ON service_operations(service_name);
CREATE INDEX idx_table_indexes_model ON table_indexes(model);
CREATE INDEX idx_table_indexes_table ON table_indexes(table_name);
CREATE INDEX idx_table_relations_model ON table_relations(model);
CREATE INDEX idx_table_relations_source ON table_relations(source_table);
CREATE INDEX idx_table_relations_target ON table_relations(target_table);
