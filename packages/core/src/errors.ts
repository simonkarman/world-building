/** Something the person or the AI asked for can't be done; the message says why. */
export class UserError extends Error {}
export class NotFound extends UserError {}
export class Forbidden extends UserError {}
export class VersionConflict extends UserError {
  constructor(what: string, readonly current?: number) {
    super(`${what} was changed by someone else${current === undefined ? '' : ` and is now at version ${current}`}. Read it again and redo the change.`);
  }
}
