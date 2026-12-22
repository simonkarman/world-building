import { DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, DynamoDBDocumentClient, GetCommand, QueryCommand, ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ConditionFailed, type Op, type Row, type Store } from './store.ts';

/** The table in AWS. See store.ts for its records. */
export class DynamoStore implements Store {
  private readonly doc: DynamoDBDocumentClient;
  constructor(private readonly table: string, private readonly index: string, client = new DynamoDBClient({})) {
    this.doc = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
  }
  static fromEnv() {
    const table = process.env.TABLE_NAME, index = process.env.INDEX_NAME;
    if (!table || !index) throw new Error('TABLE_NAME and INDEX_NAME must be set');
    return new DynamoStore(table, index);
  }

  async get(pk: string, sk: string) {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { pk, sk }, ConsistentRead: true }));
    return r.Item as Row | undefined;
  }

  async query(pk: string, prefix = '') {
    return this.pages((start) => this.doc.send(new QueryCommand({
      TableName: this.table, ConsistentRead: true, ExclusiveStartKey: start,
      ...(prefix
        ? { KeyConditionExpression: 'pk = :pk AND begins_with(sk, :p)', ExpressionAttributeValues: { ':pk': pk, ':p': prefix } }
        : { KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': pk } }),
    })));
  }

  async find(gsi1pk: string) {
    return this.pages((start) => this.doc.send(new QueryCommand({
      TableName: this.table, IndexName: this.index, KeyConditionExpression: 'gsi1pk = :k', ExpressionAttributeValues: { ':k': gsi1pk }, ExclusiveStartKey: start,
    })));
  }

  async scan() {
    return this.pages((start) => this.doc.send(new ScanCommand({ TableName: this.table, ConsistentRead: true, ExclusiveStartKey: start })));
  }

  async write(ops: Op[]) {
    try {
      await this.doc.send(new TransactWriteCommand({
        TransactItems: ops.map((op) => {
          const condition = op.ifVersion !== undefined
            ? { ConditionExpression: 'version = :v', ExpressionAttributeValues: { ':v': op.ifVersion } }
            : 'put' in op && op.ifNew ? { ConditionExpression: 'attribute_not_exists(pk)' } : {};
          return 'put' in op
            ? { Put: { TableName: this.table, Item: op.put, ...condition } }
            : { Delete: { TableName: this.table, Key: op.delete, ...condition } };
        }),
      }));
    } catch (e) {
      if (!(e instanceof TransactionCanceledException)) throw e;
      const failed = e.CancellationReasons?.findIndex((r) => r.Code === 'ConditionalCheckFailed') ?? -1;
      if (failed >= 0) throw new ConditionFailed(failed);
      throw e;
    }
  }

  async bulk(ops: Op[]) {
    for (let i = 0; i < ops.length; i += 25) {
      let pending: Record<string, unknown>[] = ops.slice(i, i + 25).map((op) => 'put' in op ? { PutRequest: { Item: op.put } } : { DeleteRequest: { Key: op.delete } });
      for (let attempt = 0; pending.length; attempt++) {
        if (attempt > 8) throw new Error('DynamoDB kept writes unprocessed.');
        const r = await this.doc.send(new BatchWriteCommand({ RequestItems: { [this.table]: pending as never } }));
        pending = (r.UnprocessedItems?.[this.table] ?? []) as Record<string, unknown>[];
        if (pending.length) await new Promise((ok) => setTimeout(ok, 50 * 2 ** attempt));
      }
    }
  }

  /** All pages of a query or scan. Expired records are hidden straight away; the TTL can lag behind. */
  private async pages(next: (start?: Record<string, unknown>) => Promise<{ Items?: Record<string, unknown>[]; LastEvaluatedKey?: Record<string, unknown> }>) {
    const rows: Row[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const r = await next(start);
      rows.push(...((r.Items ?? []) as unknown as Row[]));
      start = r.LastEvaluatedKey;
    } while (start);
    const now = Date.now() / 1000;
    return rows.filter((r) => !r.expiresAt || r.expiresAt > now);
  }
}
