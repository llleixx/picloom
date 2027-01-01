CREATE TABLE processing_presets (
  id TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  name TEXT NOT NULL,
  config_version INTEGER NOT NULL CHECK(config_version>0),
  plugin_instance_id TEXT NOT NULL UNIQUE REFERENCES plugin_instances(id),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  allow_members INTEGER NOT NULL CHECK(allow_members IN (0,1)),
  daily_limit INTEGER CHECK(daily_limit>0),
  enabled_params TEXT NOT NULL CHECK(json_valid(enabled_params) AND json_type(enabled_params)='array'),
  params_json TEXT NOT NULL CHECK(json_valid(params_json) AND json_type(params_json)='object')
);
CREATE TABLE processing_runs (
  id TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  actor_id TEXT NOT NULL,
  site_wide INTEGER NOT NULL CHECK(site_wide IN (0,1)),
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  plugin_id TEXT NOT NULL,
  plugin_version TEXT NOT NULL,
  preset_id TEXT,
  preset_version INTEGER,
  kind TEXT NOT NULL CHECK(kind IN ('transform','organize')),
  external INTEGER NOT NULL CHECK(external IN (0,1)),
  confirmed_at INTEGER,
  params_json TEXT NOT NULL CHECK(json_valid(params_json) AND json_type(params_json)='object'),
  UNIQUE(actor_id,request_id),
  CHECK((preset_id IS NULL)=(preset_version IS NULL))
);
CREATE INDEX processing_history ON processing_runs(actor_id,created_at,id);
CREATE TABLE processing_items (
  id TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  run_id TEXT NOT NULL REFERENCES processing_runs(id) ON DELETE CASCADE,
  credential_kind TEXT NOT NULL CHECK(credential_kind IN ('session','token')),
  credential_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position>=0),
  file_id TEXT NOT NULL,
  owner_id TEXT,
  current_file_id TEXT,
  result_file_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('waiting','pending','running','preview','success','skipped','failed','cancelled','expired')),
  error TEXT,
  details_json TEXT CHECK(details_json IS NULL OR json_valid(details_json)),
  organization_json TEXT CHECK(organization_json IS NULL OR json_valid(organization_json)),
  preview_name TEXT,
  preview_json TEXT CHECK(preview_json IS NULL OR json_valid(preview_json)),
  expires_at INTEGER,
  CHECK((preview_name IS NULL)=(preview_json IS NULL) AND (preview_name IS NULL)=(expires_at IS NULL)),
  UNIQUE(run_id,position),
  UNIQUE(run_id,file_id)
);
CREATE INDEX processing_by_file ON processing_items(current_file_id,run_id);
CREATE UNIQUE INDEX processing_preview ON processing_items(preview_name) WHERE preview_name IS NOT NULL;
CREATE INDEX temp_sources ON files(temp_path) WHERE temp_path IS NOT NULL;
CREATE TABLE processing_usage (
  actor_id TEXT NOT NULL,
  preset_id TEXT NOT NULL,
  day TEXT NOT NULL,
  calls INTEGER NOT NULL CHECK(calls>0),
  PRIMARY KEY(actor_id,preset_id,day)
);
ALTER TABLE tasks ADD COLUMN manual_item_id TEXT REFERENCES processing_items(id)
  CHECK(manual_item_id IS NULL OR (kind='action' AND pipeline_id IS NULL));
DROP INDEX file_action;
CREATE UNIQUE INDEX file_action ON tasks(file_id) WHERE kind='action' AND manual_item_id IS NULL;
CREATE UNIQUE INDEX active_action ON tasks(file_id) WHERE kind='action' AND status IN ('pending','running');
CREATE UNIQUE INDEX manual_action ON tasks(manual_item_id) WHERE manual_item_id IS NOT NULL;
