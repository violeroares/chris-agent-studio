import { z } from 'zod';
import { entityIdSchema } from './ids';

/**
 * Things deliberately kept as a result (V2.5 E12): saved by the agent with its
 * tool or by the person from a reply. Files the agent edits are not artifacts.
 * Only text formats the app can really show; the rest are roadmap.
 */
export const ARTIFACT_KINDS = ['document', 'code', 'data'] as const;
export const artifactKindSchema = z.enum(ARTIFACT_KINDS);
export type ArtifactKind = z.infer<typeof artifactKindSchema>;

export const MAX_ARTIFACT_CHARS = 200_000;
const title = z.string().trim().min(1).max(200);
const content = z.string().min(1).max(MAX_ARTIFACT_CHARS);

export const artifactToolInputSchema = z.object({ title, kind: artifactKindSchema, content }).strict();
export type ArtifactInput = z.infer<typeof artifactToolInputSchema>;
export const ARTIFACT_TOOL = 'artifact.save';

export const artifactSummarySchema = z.object({
  id: z.string(),
  threadId: z.string().nullable(),
  projectId: z.string().nullable(),
  title,
  kind: artifactKindSchema,
  preview: z.string(),
  pinned: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ArtifactSummary = z.infer<typeof artifactSummarySchema>;

export const ARTIFACTS_LIST_METHOD = 'artifacts.list';
export const ARTIFACTS_GET_METHOD = 'artifacts.get';
export const ARTIFACTS_SAVE_METHOD = 'artifacts.save';
export const ARTIFACTS_PIN_METHOD = 'artifacts.pin';
export const ARTIFACTS_REMOVE_METHOD = 'artifacts.remove';

export const artifactsListParamsSchema = z.object({}).strict();
export const artifactsListResultSchema = z.object({ artifacts: z.array(artifactSummarySchema) });
export const artifactIdParamsSchema = z.object({ id: entityIdSchema }).strict();
export const artifactsGetResultSchema = z.object({ artifact: artifactSummarySchema, content: z.string() });
export type ArtifactDetail = z.infer<typeof artifactsGetResultSchema>;
export const artifactsSaveParamsSchema = artifactToolInputSchema.extend({ threadId: entityIdSchema });
export const artifactsPinParamsSchema = z.object({ id: entityIdSchema, pinned: z.boolean() }).strict();
