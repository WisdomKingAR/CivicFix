// src/core/errors/AppError.ts
export class AppError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly expose: boolean;
  public readonly details?: unknown;

  constructor(
    message: string,
    status = 400,
    code = 'BAD_REQUEST',
    expose = true,
    details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.expose = expose;
    this.details = details;
  }
}
