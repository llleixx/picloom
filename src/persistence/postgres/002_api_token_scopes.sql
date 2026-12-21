ALTER TABLE api_tokens ADD COLUMN scopes TEXT NOT NULL DEFAULT '["files:upload"]'
  CHECK(json_typeof(scopes::json)='array' AND json_array_length(scopes::json)>0);
