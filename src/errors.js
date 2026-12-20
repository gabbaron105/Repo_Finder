// Błąd, którego treść można bezpiecznie pokazać użytkownikowi.
export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
