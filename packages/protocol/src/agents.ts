import { z } from 'zod';
import { entityIdSchema } from './ids';
import { modelRefSchema } from './threads';

/**
 * Own agents (CONTRATOS-TECNICOS §17, `kind: 'own'`), R2 subset: identity,
 * role, instructions and preferred model. Tool policy arrives with R3,
 * external agents with R4, limits with R5/R6.
 */
export const agentNameSchema = z.string().trim().min(1).max(80);
export const agentRoleSchema = z.string().trim().max(120);
export const instructionsSchema = z.string().max(20_000);

/** What an agent may be offered (R3). Offering a tool is not authorizing it: each operation still asks. */
export const agentToolPolicySchema = z
  .object({ files: z.boolean(), terminal: z.boolean(), /** Work plans (E11.1); they only touch the app's own state. */ planning: z.boolean().default(true) })
  .strict();
export type AgentToolPolicy = z.infer<typeof agentToolPolicySchema>;
export const DEFAULT_AGENT_TOOL_POLICY: AgentToolPolicy = { files: true, terminal: true, planning: true };

const agentFields = {
  name: agentNameSchema,
  role: agentRoleSchema.default(''),
  instructions: instructionsSchema.default(''),
  /** null = use the model selected in the conversation. */
  modelRef: modelRefSchema.nullable().default(null),
  toolPolicy: agentToolPolicySchema.default(DEFAULT_AGENT_TOOL_POLICY),
};

export const agentInputSchema = z.object(agentFields).strict();
export type AgentInput = z.infer<typeof agentInputSchema>;
/** What a caller may send: fields with defaults (e.g. `toolPolicy`) can be omitted. */
export type AgentInputPayload = z.input<typeof agentInputSchema>;

export const agentDtoSchema = z.object({
  id: entityIdSchema,
  kind: z.literal('own'),
  name: agentNameSchema,
  role: agentRoleSchema,
  instructions: instructionsSchema,
  modelRef: modelRefSchema.nullable(),
  toolPolicy: agentToolPolicySchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type AgentDTO = z.infer<typeof agentDtoSchema>;

export const agentsListParamsSchema = z.object({}).strict();
export const agentsCreateParamsSchema = agentInputSchema;
export const agentsUpdateParamsSchema = z.object({ agentId: entityIdSchema, ...agentFields }).strict();
export const agentsDeleteParamsSchema = z.object({ agentId: entityIdSchema }).strict();

export const agentsListResultSchema = z.object({ agents: z.array(agentDtoSchema) });
export const agentResultSchema = z.object({ agent: agentDtoSchema });
