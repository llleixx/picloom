ALTER TABLE api_tokens ADD COLUMN scopes TEXT NOT NULL DEFAULT '["files:upload"]'
  CHECK(json_valid(scopes) AND json_type(scopes)='array' AND json_array_length(scopes)>0);
