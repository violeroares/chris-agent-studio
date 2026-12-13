import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PLAN_TOOL_LIST, invalidArguments } from './plan-tools';

interface Node {
  properties?: Record<string, Node>;
  items?: Node;
}

/** The names a model would have to guess when a template keeps only the outer level of a schema. */
function nested(node: Node): string[] {
  return Object.values(node.properties ?? {}).flatMap((child) =>
    Object.entries(child.items?.properties ?? {}).flatMap(([name]) => [name]),
  );
}

describe('plan tools', () => {
  it('name the fields of their items in words, for models that never see the nested schema', () => {
    for (const tool of PLAN_TOOL_LIST) {
      for (const name of nested(z.toJSONSchema(tool.inputSchema, { io: 'input' }) as Node)) {
        expect(tool.description, `${tool.name}: ${name}`).toContain(`"${name}"`);
      }
    }
  });

  it('show an example that is accepted as it is', () => {
    for (const tool of PLAN_TOOL_LIST.filter((candidate) => !candidate.read)) {
      const example = tool.description.slice(tool.description.indexOf('Example: ') + 'Example: '.length);
      expect(tool.inputSchema.safeParse(JSON.parse(example)).success, tool.name).toBe(true);
    }
  });

  it('repeat the description when the arguments are wrong', () => {
    const [create] = PLAN_TOOL_LIST;
    const parsed = create!.inputSchema.safeParse({ replaces: 0, title: 'x', tasks: [{ name: 'y' }] });
    expect(invalidArguments(parsed.error!, create!.description)).toContain('Example: ');
  });
});
