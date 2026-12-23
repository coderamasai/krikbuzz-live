import { Catch, InternalServerErrorException, Logger, type ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';

/**
 * Nest logs unexpected errors with all their properties. For a failed query
 * those include the parameters and the rejected row, which can hold emails and
 * password hashes, so this logs only what is needed to find the fault.
 */
@Catch(QueryFailedError)
export class DatabaseErrorFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(DatabaseErrorFilter.name);

  override catch(exception: QueryFailedError, host: ArgumentsHost): void {
    const { code, constraint } = exception.driverError as { code?: string; constraint?: string };
    this.logger.error(
      `Query failed (code ${code ?? 'unknown'}, constraint ${constraint ?? 'none'})`,
      exception.stack,
    );
    super.catch(new InternalServerErrorException(), host);
  }
}
