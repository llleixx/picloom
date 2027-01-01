import type {
  OrganizationSelection,
  OrganizationQuery,
} from "../../shared/organization";
import type { ApiTokenScope } from "../../shared/api";
import type { UserRole } from "../../shared/roles";
import type { Config, Kind, Locator } from "../plugins/api";
export interface Entity {
  id: string;
  created_at: number;
  updated_at: number;
}
export interface User extends Entity {
  // Preserve deleted IDs: an invalid personal default must not silently follow the site.
  default_upload_profile_id: string | null;
  max_upload_bytes: number | null;
  daily_upload_limit: number | null;
  username: string;
  password_hash: string;
  role: UserRole;
  status: "active" | "disabled";
  auth_version: number;
}
export interface Credential extends Entity {
  user_id: string;
  token_hash: string;
  auth_version?: number;
  expires_at: number | null;
  revoked_at: number | null;
  name?: string;
  token_hint?: string;
  scopes?: ApiTokenScope[];
  allowed_profile_ids?: string[] | null;
}
export interface Instance extends Entity {
  max_storage_bytes?: number | null;
  stage: import("../plugins/api").Stage | null;
  plugin_id: string;
  plugin_version: string;
  kind: Kind;
  name: string;
  config_json: Config;
  config_version: number;
  config_schema_version: number;
  secrets_encrypted: string | null;
  init_error_json: import("../../shared/config").InitError | null;
}
export interface Group extends Entity {
  name: string;
  selection_strategy: "priority" | "weighted_random";
  replica_count: number;
  config_version: number;
}
export interface Pipeline extends Entity {
  name: string;
  kind: "upload" | "post_save" | "access";
  config_version: number;
}
export interface Profile extends Entity {
  is_default: boolean;
  upload_pipeline_id: string | null;
  post_save_pipeline_id: string | null;
  name: string;
  public_prefix: string;
  path_instance_id: string;
  storage_group_id: string;
  enabled: boolean;
  allow_guest_upload?: boolean;
  config_version: number;
  max_upload_bytes: number | null;
  allowed_mime_types: string[];
}
export interface Step extends Entity {
  enabled_params: string[];
  pipeline_id: string;
  position: number;
  plugin_instance_id: string;
  on_not_applicable: "skip" | "abort" | null;
}
export interface FileRecord extends Entity {
  processing_results_json: import("../../shared/api").ProcessingResult[] | null;
  owner_id: string | null;
  origin_kind: "upload" | "import";
  origin_user_id: string | null;
  guest_ip: string | null;
  upload_profile_id: string | null;
  storage_group_id: string | null;
  public_prefix: string;
  logical_key: string;
  storage_key: string;
  mime_type: string | null;
  byte_size: number | null;
  width: number | null;
  height: number | null;
  status:
    | "preparing"
    | "ready"
    | "blocked"
    | "failed"
    | "deleting"
    | "delete_failed"
    | "deleted";
  temp_path: string | null;
  last_error: string | null;
}
export type ReplicaStatus =
  | "pending"
  | "writing"
  | "ready"
  | "write_failed"
  | "delete_pending"
  | "deleting"
  | "delete_failed"
  // Management ended, including cancellation and manual termination; remote data may remain.
  | "deleted";
export interface Replica extends Entity {
  file_id: string;
  storage_instance_id: string;
  status: ReplicaStatus;
  locator_json: Locator;
}
export interface ProcessingPresetRecord extends Entity {
  name: string;
  config_version: number;
  plugin_instance_id: string;
  enabled: boolean;
  allow_members: boolean;
  daily_limit: number | null;
  enabled_params: string[];
  params_json: Record<string, string | number | boolean>;
}
export interface RunRecord extends Entity {
  actor_id: string;
  site_wide: boolean;
  request_id: string;
  request_hash: string;
  params_hash: string | null;
  name: string;
  plugin_id: string;
  plugin_version: string;
  preset_id: string | null;
  preset_version: number | null;
  kind: "transform" | "organize";
  external: boolean;
  confirmed_at: number | null;
  params_json: Record<string, string | number | boolean>;
}
export type RunHeader = Pick<
  RunRecord,
  | "id"
  | "name"
  | "plugin_id"
  | "plugin_version"
  | "kind"
  | "external"
  | "created_at"
  | "confirmed_at"
>;
export interface ItemRecord extends Entity {
  source_path: string | null;
  credential_kind: "session" | "token";
  credential_id: string;
  run_id: string;
  position: number;
  file_id: string;
  owner_id: string | null;
  current_file_id: string | null;
  result_file_id: string | null;
  status: import("../../shared/processing").ProcessingItem["status"];
  error: string | null;
  details_json: Config | null;
  organization_json:
    import("../../shared/organization").OrganizationUpdate | null;
  preview_name: string | null;
  preview_json: {
    width: number;
    height: number;
    byteSize: number;
    mimeType: string;
  } | null;
  expires_at: number | null;
}
export interface Task extends Entity {
  manual_item_id?: string | null;
  kind: "write" | "action" | "delete";
  file_id: string;
  replica_id: string | null;
  pipeline_id: string | null;
  status: "pending" | "running" | "success" | "failed" | "cancelled";
  attempts: number;
  /** Manual retries execute once; omitted on insertion defaults to false. */
  manual_retry?: boolean;
  next_run_at: number | null;
  last_error: string | null;
}
export interface SystemSummary {
  readyFiles: number;
  originalBytes: number;
  pendingTasks: number;
  runningTasks: number;
  failedTasks: number;
  failures: Array<{
    id: string;
    fileId: string;
    logicalKey: string;
    kind: Task["kind"];
    error: string | null;
    updatedAt: number;
  }>;
}
export interface UploadSession extends Entity {
  upload_key_hash: string;
  owner_id: string | null;
  guest_ip: string | null;
  source_token_id: string | null;
  profile_id: string;
  source_name: string;
  params_json: Record<string, unknown>;
  organization_json: OrganizationSelection;
  byte_size: number;
  part_size: number;
  status: "pending" | "completing" | "completed" | "failed";
  file_id: string;
  expires_at: number;
}
export interface CleanupJob extends Entity {
  source_id: string;
  mode: "delete" | "detach";
  include_last: boolean;
  status: "active" | "finished";
}
export interface CleanupItem extends Entity {
  job_id: string;
  file_id: string;
  replica_id: string;
  status: "pending" | "running" | "success" | "kept" | "failed";
  whole_file: boolean;
  error: string | null;
}
export interface Tag extends Entity {
  owner_id: string;
  name: string;
  name_key: string;
}
export interface Collection extends Tag {
  description: string;
}
export interface CollectionSummary {
  collection_id: string;
  ready_file_count: number;
  preview_file_id: string | null;
}
export interface Repositories {
  tag(id: string): Promise<Tag | null>;
  collection(id: string): Promise<Collection | null>;
  tags(ownerId: string, query?: OrganizationQuery): Promise<Tag[]>;
  collections(
    ownerId: string,
    query?: OrganizationQuery,
  ): Promise<Collection[]>;
  countTags(ownerId: string, q?: string): Promise<number>;
  countCollections(ownerId: string, q?: string): Promise<number>;
  tagByName(ownerId: string, nameKey: string): Promise<Tag | null>;
  collectionByName(
    ownerId: string,
    nameKey: string,
  ): Promise<Collection | null>;
  insertTag(value: Tag): Promise<void>;
  insertCollection(value: Collection): Promise<void>;
  saveTag(value: Tag): Promise<void>;
  saveCollection(value: Collection): Promise<void>;
  deleteTag(id: string): Promise<void>;
  deleteCollection(id: string): Promise<void>;
  fileTags(ids: string[]): Promise<Map<string, Tag[]>>;
  fileCollections(ids: string[]): Promise<Map<string, Collection[]>>;
  replaceFileTags(fileId: string, ids: readonly string[]): Promise<void>;
  replaceFileCollections(fileId: string, ids: readonly string[]): Promise<void>;
  collectionSummaries(ids: string[]): Promise<Map<string, CollectionSummary>>;
  cleanupPreview(
    sourceId: string,
  ): Promise<{ total: number; withoutOtherReady: number }>;
  cleanupTargets(sourceId: string): Promise<Replica[]>;
  cleanupJob(id: string): Promise<CleanupJob | null>;
  latestCleanup(sourceId: string): Promise<CleanupJob | null>;
  activeCleanups(): Promise<CleanupJob[]>;
  insertCleanupJob(value: CleanupJob): Promise<void>;
  saveCleanupJob(value: CleanupJob): Promise<void>;
  cleanupItems(
    jobId: string,
    limit: number,
    offset: number,
    states?: CleanupItem["status"][],
  ): Promise<CleanupItem[]>;
  cleanupCounts(jobId: string): Promise<Record<CleanupItem["status"], number>>;
  insertCleanupItem(value: CleanupItem): Promise<void>;
  saveCleanupItem(value: CleanupItem): Promise<void>;
  retryCleanupItems(jobId: string): Promise<void>;
  dailyUploadCount(subject: string, day: string): Promise<number>;
  recordSuccessfulUpload(subject: string, day: string): Promise<void>;
  clearDailyUploads(before: string): Promise<void>;
  setUserUploadLimits(
    id: string,
    maxBytes: number | null,
    dailyLimit: number | null,
  ): Promise<void>;
  uploadSession(id: string): Promise<UploadSession | null>;
  uploadSessions(): Promise<UploadSession[]>;
  insertUploadSession(value: UploadSession): Promise<void>;
  saveUploadSession(value: UploadSession): Promise<void>;
  moveUploadSession(fromFileId: string, toFileId: string): Promise<void>;
  deleteUploadSession(id: string): Promise<void>;
  systemSummary(): Promise<SystemSummary>;
  systemStatistics(
    boundaries: number[],
  ): Promise<
    Omit<import("../../shared/api").SystemStatistics, "checkedAt" | "days">
  >;
  user(id: string): Promise<User | null>;
  userByName(name: string): Promise<User | null>;
  userCount(): Promise<number>;
  owners(): Promise<User[]>;
  users(
    limit: number,
    offset: number,
    q?: string,
    status?: string,
  ): Promise<User[]>;
  countUsers(q?: string, status?: string): Promise<number>;
  updateUser(
    id: string,
    role: User["role"],
    status: User["status"],
  ): Promise<void>;
  deleteUser(id: string): Promise<void>;
  revokeUserCredentials(id: string): Promise<void>;
  userProfiles(id: string): Promise<string[]>;
  profilesForUsers(ids: string[]): Promise<Map<string, string[]>>;
  replaceUserProfiles(id: string, profiles: string[]): Promise<void>;
  tokenById(id: string): Promise<Credential | null>;
  setUserDefaultProfile(id: string, profileId: string | null): Promise<void>;
  setSiteDefaultProfile(profileId: string | null): Promise<void>;
  insertUser(
    user: Omit<User, "default_upload_profile_id"> & {
      default_upload_profile_id?: string | null;
    },
  ): Promise<void>;
  changePassword(
    id: string,
    expectedVersion: number,
    hash: string,
  ): Promise<void>;
  credential(
    kind: "session" | "token",
    hash: string,
  ): Promise<Credential | null>;
  insertCredential(kind: "session" | "token", value: Credential): Promise<void>;
  revokeCredential(
    kind: "session" | "token",
    id: string,
    userId: string,
  ): Promise<void>;
  tokens(userId: string): Promise<Credential[]>;
  instances(ids?: string[]): Promise<Instance[]>;
  referencesForInstances(
    ids: string[],
  ): Promise<Map<string, import("../../shared/config").Reference[]>>;
  replicaCounts(ids: string[]): Promise<Map<string, number>>;
  instanceReferences(
    id: string,
  ): Promise<import("../../shared/config").Reference[]>;
  instanceReplicaCount(id: string): Promise<number>;
  deleteInstance(id: string): Promise<void>;
  instance(id: string): Promise<Instance | null>;
  storageUsage(ids: string[]): Promise<Map<string, number>>;
  storageUsedBytes(id: string): Promise<number>;
  saveInstance(value: Instance, expectedVersion?: number): Promise<void>;
  initError(
    id: string,
    error: import("../../shared/config").InitError | null,
  ): Promise<void>;
  group(id: string): Promise<Group | null>;
  groups(): Promise<Group[]>;
  saveGroup(value: Group, expectedVersion: number): Promise<void>;
  replaceMembers(
    groupId: string,
    members: Array<{ instanceId: string; weight: number }>,
  ): Promise<void>;
  deleteGroup(id: string): Promise<void>;
  members(
    id: string,
  ): Promise<
    Array<{ storage_instance_id: string; priority: number; weight: number }>
  >;
  membersForGroups(
    ids: string[],
  ): Promise<
    Map<
      string,
      Array<{ storage_instance_id: string; priority: number; weight: number }>
    >
  >;
  insertGroup(value: Group): Promise<void>;
  insertMember(
    groupId: string,
    instanceId: string,
    priority: number,
    weight: number,
  ): Promise<void>;
  profile(id: string): Promise<Profile | null>;
  profiles(): Promise<Profile[]>;
  insertProfile(
    value: Omit<Profile, "is_default"> & { is_default?: boolean },
  ): Promise<void>;
  saveProfile(value: Profile, expectedVersion: number): Promise<void>;
  deleteProfile(id: string): Promise<void>;
  pipelines(): Promise<Pipeline[]>;
  pipeline(id: string): Promise<Pipeline | null>;
  accessPipeline(): Promise<Pipeline | null>;
  insertPipeline(value: Pipeline): Promise<void>;
  savePipeline(value: Pipeline, expectedVersion: number): Promise<void>;
  deletePipeline(id: string): Promise<void>;
  replaceSteps(pipelineId: string, steps: Step[]): Promise<void>;
  steps(pipelineId: string): Promise<Step[]>;
  stepsForPipelines(ids: string[]): Promise<Map<string, Step[]>>;
  insertStep(value: Step): Promise<void>;
  prefixes(): Promise<string[]>;
  file(id: string): Promise<FileRecord | null>;
  objectKeyRegistered(instanceId: string, storageKey: string): Promise<boolean>;
  registeredLocators(instanceId: string): Promise<Locator[]>;
  fileByPath(path: string): Promise<FileRecord | null>;
  files(
    limit: number,
    offset: number,
    filter?: FileFilter,
  ): Promise<FileRecord[]>;
  fileTaskIssues(
    fileIds: string[],
  ): Promise<Array<{ fileId: string; kind: Task["kind"] }>>;
  pendingFileDeletions(fileIds: string[]): Promise<string[]>;
  fileOwners(
    limit: number,
    q: string,
  ): Promise<Array<{ id: string; name: string }>>;
  countFiles(filter?: FileFilter): Promise<number>;
  filesInStates(states: FileRecord["status"][]): Promise<FileRecord[]>;
  filesNeedingCleanup(): Promise<FileRecord[]>;
  insertFile(value: FileRecord): Promise<void>;
  insertFileIfPathFree(value: FileRecord): Promise<boolean>;
  fillFileMetadata(
    id: string,
    metadata: Pick<FileRecord, "mime_type" | "byte_size" | "width" | "height">,
  ): Promise<void>;
  saveFile(
    value: FileRecord,
    expectedStatus: FileRecord["status"],
  ): Promise<void>;
  deleteFile(id: string): Promise<void>;
  replicas(fileId: string): Promise<Replica[]>;
  replica(id: string): Promise<Replica | null>;
  insertReplica(value: Replica): Promise<void>;
  saveReplica(value: Replica): Promise<void>;
  tasks(fileId: string): Promise<Task[]>;
  processingPreset(id: string): Promise<ProcessingPresetRecord | null>;
  processingPresets(): Promise<ProcessingPresetRecord[]>;
  saveProcessingPreset(
    record: ProcessingPresetRecord,
    expectedVersion?: number,
  ): Promise<void>;
  deleteProcessingPreset(id: string): Promise<void>;
  run(id: string): Promise<RunRecord | null>;
  runForRequest(actorId: string, requestId: string): Promise<RunRecord | null>;
  runs(
    actorId: string | undefined,
    fileId: string | undefined,
    limit: number,
    offset: number,
    includeSite: boolean,
  ): Promise<{
    items: (RunHeader & {
      statuses: Pick<ItemRecord, "id" | "current_file_id" | "status">[];
    })[];
    total: number;
  }>;
  insertRun(run: RunRecord): Promise<void>;
  confirmRun(id: string, at: number): Promise<void>;
  processingItem(id: string): Promise<ItemRecord | null>;
  processingItems(runId: string): Promise<ItemRecord[]>;
  insertProcessingItem(item: ItemRecord): Promise<void>;
  saveProcessingItem(item: ItemRecord): Promise<void>;
  temporaryInUse(name: string): Promise<boolean>;
  processingPreviews(): Promise<ItemRecord[]>;
  transferProcessingHistory(from: string, to: string): Promise<void>;
  activeManualTasks(): Promise<Task[]>;
  removeManualTask(id: string): Promise<void>;
  processingCredential(
    kind: "session" | "token",
    id: string,
  ): Promise<Credential | null>;
  countProcessingCall(
    actorId: string,
    presetId: string,
    day: string,
    limit: number,
  ): Promise<boolean>;
  task(id: string): Promise<Task | null>;
  insertTask(value: Task): Promise<void>;
  saveTask(value: Task, expectedStatus?: Task["status"]): Promise<void>;
  dueTasks(
    now: number,
    options: {
      kind: Task["kind"];
      limit: number;
      excludedFiles: string[];
      excludedTasks: string[];
      activeWriteFiles: string[];
    },
  ): Promise<Task[]>;
  recoverTasks(retryLimit: number): Promise<void>;
}
export interface FileFilter {
  tagIds?: string[];
  tagMode?: "all" | "any";
  untagged?: boolean;
  collectionId?: string;
  uncollected?: boolean;
  sort?: "createdAt" | "size";
  order?: "asc" | "desc";
  storageInstanceId?: string;
  ownerId?: string | null;
  createdFrom?: number;
  createdBefore?: number;
  status?: FileRecord["status"] | "attention";
  mimeType?: string;
  q?: string;
}
export interface Persistence {
  read<T>(fn: (repositories: Repositories) => Promise<T>): Promise<T>;
  /** Database-only callback; PostgreSQL may replay it after a serialization failure. */
  transaction<T>(fn: (repositories: Repositories) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export function entity(): Entity {
  return {
    id: crypto.randomUUID(),
    created_at: Date.now(),
    updated_at: Date.now(),
  };
}
