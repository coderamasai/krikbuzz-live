import { StandardSchemaValidationPipe, type ArgumentMetadata } from '@nestjs/common';

/**
 * Validates every body, query and path parameter with the schema given in its
 * decorator, for example `@Body({ schema })`. A parameter without a schema is
 * a programming error, and the request fails instead of passing unchecked.
 */
export class RequestValidationPipe extends StandardSchemaValidationPipe {
  override async transform<T>(value: T, metadata: ArgumentMetadata): Promise<T> {
    if (metadata.type !== 'custom' && !metadata.schema) {
      throw new Error(`Missing validation schema for a ${metadata.type} parameter`);
    }
    return super.transform(value, metadata);
  }
}
