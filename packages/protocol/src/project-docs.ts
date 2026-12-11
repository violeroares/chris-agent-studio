import { z } from 'zod';
import { entityIdSchema } from './ids';

/**
 * Project documentation (RF-PROJ-10, MODELO-DATOS §3 `project_docs`), R2
 * subset: text documents written in the app. They are not sent to the model
 * and no file is read from disk; both need the R3 tools.
 */
export const projectDocTitleSchema = z.string().trim().min(1).max(160);
export const projectDocContentSchema = z.string().max(200_000);

export const projectDocDtoSchema = z.object({
  id: entityIdSchema,
  projectId: entityIdSchema,
  title: projectDocTitleSchema,
  content: projectDocContentSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ProjectDocDTO = z.infer<typeof projectDocDtoSchema>;

export const projectDocsListParamsSchema = z.object({ projectId: entityIdSchema }).strict();
export const projectDocsCreateParamsSchema = z
  .object({ projectId: entityIdSchema, title: projectDocTitleSchema, content: projectDocContentSchema.default('') })
  .strict();
export const projectDocsUpdateParamsSchema = z
  .object({ docId: entityIdSchema, title: projectDocTitleSchema, content: projectDocContentSchema })
  .strict();
export const projectDocsDeleteParamsSchema = z.object({ docId: entityIdSchema }).strict();

export const projectDocsListResultSchema = z.object({ docs: z.array(projectDocDtoSchema) });
export const projectDocResultSchema = z.object({ doc: projectDocDtoSchema });
