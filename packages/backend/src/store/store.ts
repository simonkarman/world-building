/**
 * One record in the table "world-building-data".
 *
 *   pk = WORLDS         sk = WORLD#<id>                    the worlds
 *   pk = WORLD#<id>     sk = FOLDER#<id> | PAGE#<id> | IMAGE#<id> | MAP#<id>
 *                          | ORDER#<folder id or top>      the order of what is in a folder
 *                          | NAME#<name key>               makes page names unique
 *                          | VERSION#<page id>#<file>      page history
 *                          | DELETED#<id> | DELETED#<id>#PAGE#<id> | DELETED#<id>#FOLDER#<id>   (expire after 48 hours)
 *                          | MEMBER#<email>                gsi1pk = USER#<email>
 *                          | KEY#<id>                      gsi1pk = KEY#<sha256 of the key>
 *   pk = BACKUPS        sk = LAST                          when the last backup started
 *
 * version is there on records that two people could change at once.
 */
export interface Row { pk: string; sk: string; data: unknown; version?: number; expiresAt?: number; gsi1pk?: string }

export type Op =
  /** ifVersion: only when the record is still at this version. ifNew: only when it does not exist. */
  | { put: Row; ifVersion?: number; ifNew?: boolean }
  | { delete: { pk: string; sk: string }; ifVersion?: number };

/** A condition of a write was not met: the record at this index in the list of operations. */
export class ConditionFailed extends Error {
  constructor(readonly index: number) { super(`Condition ${index} was not met`); }
}

/** All or nothing storage of records. DynamoStore in AWS, MemoryStore in tests and local runs. */
export interface Store {
  get(pk: string, sk: string): Promise<Row | undefined>;
  query(pk: string, prefix?: string): Promise<Row[]>;
  /** Records with this gsi1pk. */
  find(gsi1pk: string): Promise<Row[]>;
  /** Up to 100 operations that all happen or none do. */
  write(ops: Op[]): Promise<void>;
  /** Many writes without conditions, not as one unit; for restores. */
  bulk(ops: Op[]): Promise<void>;
  scan(): Promise<Row[]>;
}
