import {
  agentDtoSchema,
  agentToolPolicySchema,
  DEFAULT_AGENT_TOOL_POLICY,
  agentInputSchema,
  type AgentInputPayload,
  CasError,
  modelRefSchema,
  newEntityId,
  type AgentDTO,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { parseNullableJsonColumn, toIso } from './row-helpers';
import { withTransaction } from './transaction';

interface AgentRow {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly role: string;
  readonly instructions: string;
  readonly model_preference_json: string | null;
  readonly tool_policy_json: string | null;
  readonly created_at: number;
  readonly updated_at: number;
}

const AGENT_SELECT = `SELECT id, kind, name, role, instructions, model_preference_json, tool_policy_json, created_at, updated_at
FROM agents`;

function toDto(row: AgentRow): AgentDTO {
  const parsed = agentDtoSchema.safeParse({
    id: row.id,
    kind: row.kind,
    name: row.name,
    role: row.role,
    instructions: row.instructions,
    modelRef: parseNullableJsonColumn(modelRefSchema, row.model_preference_json, 'agents.model_preference_json'),
    toolPolicy:
      parseNullableJsonColumn(agentToolPolicySchema, row.tool_policy_json, 'agents.tool_policy_json') ??
      DEFAULT_AGENT_TOOL_POLICY,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'agent row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/** Persists own agents (MODELO-DATOS §3 `agents`, R2 subset). */
export class AgentRepository {
  constructor(private readonly driver: SqlDriver) {}

  list(): AgentDTO[] {
    return this.driver.all<AgentRow>(`${AGENT_SELECT} ORDER BY name COLLATE NOCASE ASC`).map(toDto);
  }

  get(agentId: string): AgentDTO | null {
    const row = this.driver.get<AgentRow>(`${AGENT_SELECT} WHERE id = ?`, [agentId]);
    return row === undefined ? null : toDto(row);
  }

  create(input: AgentInputPayload): AgentDTO {
    const value = agentInputSchema.parse(input);
    const now = Date.now();
    const id = newEntityId('agt', now);
    this.driver.run(
      `INSERT INTO agents (id, kind, name, role, instructions, model_preference_json, tool_policy_json, created_at, updated_at)
       VALUES (?, 'own', ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        value.name,
        value.role,
        value.instructions,
        value.modelRef && JSON.stringify(value.modelRef),
        JSON.stringify(value.toolPolicy),
        now,
        now,
      ],
    );
    return this.require(id);
  }

  update(agentId: string, input: AgentInputPayload): AgentDTO {
    const value = agentInputSchema.parse(input);
    this.driver.run(
      `UPDATE agents SET name = ?, role = ?, instructions = ?, model_preference_json = ?, tool_policy_json = ?, updated_at = ?
       WHERE id = ?`,
      [
        value.name,
        value.role,
        value.instructions,
        value.modelRef && JSON.stringify(value.modelRef),
        JSON.stringify(value.toolPolicy),
        Date.now(),
        agentId,
      ],
    );
    return this.require(agentId);
  }

  /** Conversations survive: they only lose the reference to the agent. */
  delete(agentId: string): void {
    withTransaction(this.driver, () => {
      this.driver.run('UPDATE threads SET agent_id = NULL WHERE agent_id = ?', [agentId]);
      this.driver.run('DELETE FROM agents WHERE id = ?', [agentId]);
    });
  }

  private require(agentId: string): AgentDTO {
    const agent = this.get(agentId);
    if (agent === null) {
      throw new CasError('E_VALIDATION', `agent "${agentId}" not found`);
    }
    return agent;
  }
}
