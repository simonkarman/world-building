import { DynamoStore } from '../store/dynamo.ts';
import { S3Files } from '../store/files.ts';
import { Backups } from './backups.ts';

/** Runs every night. */
export const handler = async () => {
  const made = await new Backups(DynamoStore.fromEnv(), S3Files.fromEnv('BACKUP_BUCKET')).create('nightly');
  console.log(JSON.stringify({ backup: made }));
  return made;
};
