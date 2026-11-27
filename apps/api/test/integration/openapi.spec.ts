import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStack, type Stack } from '../attacker/stack';

let stack: Stack;
beforeAll(async () => {
  stack = await createStack({ copies: 1 });
});
afterAll(() => stack.stop());

interface Operation {
  operationId: string;
  responses: Record<string, { content?: Record<string, { schema: { $ref?: string } }> }>;
}
interface Document {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
}

describe('OpenAPI', () => {
  it('serves Swagger UI and the document at /docs', async () => {
    const ui = await stack.client().get('/docs');
    expect(ui.status).toBe(200);
    expect(ui.text).toContain('swagger-ui');
    expect((await stack.client().get('/docs-json')).status).toBe(200);
  });

  it('declares the shared error response with its codes on every operation', async () => {
    const document = (await stack.client().get('/docs-json')).body as Document;
    const operations = Object.values(document.paths).flatMap((path) => Object.values(path));
    expect(operations.length).toBeGreaterThan(15);
    for (const operation of operations) {
      const schema = operation.responses['default']?.content?.['application/json']?.schema;
      expect(schema?.$ref, operation.operationId).toBe('#/components/schemas/ErrorResponseDto');
    }
    expect(JSON.stringify(document.components.schemas['ErrorResponseDto'])).toContain(
      'IDEMPOTENCY_CONFLICT',
    );
    expect(new Set(operations.map((o) => o.operationId)).size).toBe(operations.length);
  });
});
