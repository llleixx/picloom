const versionConflict =
  "If error.code is CONFLICT, inspect the current resource state. For a missing or stale expectedVersion, reapply your changes to the latest resource and send its configVersion as expectedVersion.";
const instanceUnavailable =
  "If error.code is INSTANCE_UNAVAILABLE, a newly referenced plugin instance is not ready. Fix the instance or choose a ready one before retrying.";

const changed =
  "For PROCESSING_CHANGED, refresh the image and processing options before starting a new run. For transforms, omit approvedRunId to review a fresh preview.";
const expired =
  "For PREVIEW_EXPIRED, check the run status. Wait for a pending preview or start a new run if the preview has expired.";
const unavailable =
  "For BUSY, resolve outstanding work first. For REPAIR_SOURCE_MISSING, restore a readable replica.";

export const conflictResponses = {
  VersionConflict: versionConflict,
  InstanceUnavailable: instanceUnavailable,
  ConfigurationConflict: versionConflict + " " + instanceUnavailable,
  ProcessingSubmission: `Check error.code. For CONFLICT, resend the original body or use a new requestId for a different request. A stale preset version or an expired or mismatched approval causes PROCESSING_CHANGED. ${changed} ${unavailable}`,
  ProcessingPreview: `Check error.code. ${expired} ${changed}`,
  ProcessingRetry: `Check error.code. For CONFLICT, reload the run and select only retryable failed items. For NOT_FOUND, check image access and omit unavailable items. ${expired} ${changed} ${unavailable}`,
};
