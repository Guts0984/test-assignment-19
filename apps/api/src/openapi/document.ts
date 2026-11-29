import { errorSchema } from '@messenger/shared/schemas/error';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { cleanupOpenApiDoc, createZodDto } from 'nestjs-zod';

export class ErrorResponseDto extends createZodDto(errorSchema) {}

const METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const;

/** Declares the shared error response on every operation, in one place. */
const declareErrors = (document: OpenAPIObject): OpenAPIObject => {
  for (const path of Object.values(document.paths)) {
    for (const method of METHODS) {
      const operation = path[method];
      if (!operation) continue;
      operation.responses['default'] = {
        description: 'Error with a stable code',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/ErrorResponseDto' } },
        },
      };
    }
  }
  return document;
};

export const buildDocument = (app: INestApplication): OpenAPIObject => {
  const config = new DocumentBuilder()
    .setTitle('Messenger API')
    .setVersion('1.0')
    // Zod schemas are JSON Schema 2020-12, which OpenAPI 3.1 uses.
    .setOpenAPIVersion('3.1.0')
    .addBearerAuth()
    .addSecurityRequirements('bearer')
    .build();
  const document = SwaggerModule.createDocument(app, config, {
    extraModels: [ErrorResponseDto],
    operationIdFactory: (controller, method) =>
      `${controller.replace(/Controller$/, '').replace(/^./, (c) => c.toLowerCase())}${method.replace(/^./, (c) => c.toUpperCase())}`,
  });
  return declareErrors(cleanupOpenApiDoc(document));
};
