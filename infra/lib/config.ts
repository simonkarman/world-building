import { readFileSync } from 'node:fs';
import path from 'node:path';

/** Where this runs. Also read by scripts/deploy.sh and scripts/first-setup.sh. */
export interface Config {
  account: string;
  region: string;
  /** The web address. Its hosted zone must be in the same account. */
  domainName: string;
  hostedZoneId: string;
  zoneName: string;
  /** Every AWS resource name starts with this, e.g. "world-building-data". */
  prefix: string;
  /** Cognito hosted-login domain prefix; must be unique within the region. */
  cognitoDomainPrefix: string;
}
export const config = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'config.json'), 'utf8')) as Config;

/**
 * The OIDC subject GitHub sends for main. Repos created after 15 July 2026 use the immutable
 * format with owner and repo ids: repo:<owner>@<owner_id>/<repo>@<repo_id>:ref:refs/heads/main
 * (ids from: gh api repos/simonkarman/world-building -q '.owner.id, .id').
 */
export const githubSubject = 'repo:simonkarman@3499833/world-building@1507730937:ref:refs/heads/main';

export const recordName = config.domainName.slice(0, -(config.zoneName.length + 1));
export const n = (name: string) => `${config.prefix}-${name}`;
