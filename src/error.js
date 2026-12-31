export class AsrError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}
