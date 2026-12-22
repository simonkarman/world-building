#!/usr/bin/env bash
# Run this once, on a computer with AWS credentials and the GitHub CLI. It is safe to run again.
#
#   AWS_PROFILE=simonkarman ./scripts/first-setup.sh you@example.com
#
# 1. sets the description of the GitHub repo
# 2. makes the role that GitHub Actions deploys with (stack world-building-github)
# 3. starts the deploy workflow and waits for it
# 4. creates your login and makes you an admin; Cognito emails you a temporary password
set -euo pipefail
cd "$(dirname "$0")/.."
EMAIL="${1:?Pass your email address: ./scripts/first-setup.sh you@example.com}"
REPO=simonkarman/world-building

field() { node -p "JSON.parse(require('fs').readFileSync('infra/config.json', 'utf8')).$1"; }
ACCOUNT=$(field account)
REGION=$(field region)
PREFIX=$(field prefix)
export AWS_REGION="$REGION"
caller=$(aws sts get-caller-identity --query Account --output text)
if [[ "$caller" != "$ACCOUNT" ]]; then
  echo "These credentials are for account $caller, not $ACCOUNT." >&2
  exit 1
fi

echo "== GitHub repo"
gh repo edit "$REPO" --homepage "https://$(field domainName)" \
  --description "A world-building wiki of linked Markdown pages, with a timeline, graph and maps, that AI can read and write through MCP."

echo "== deploy role"
npm ci --no-audit --no-fund
PROVIDER="arn:aws:iam::$ACCOUNT:oidc-provider/token.actions.githubusercontent.com"
if ! aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$PROVIDER" >/dev/null 2>&1; then
  aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com --client-id-list sts.amazonaws.com >/dev/null
fi
(cd infra && npx cdk deploy GithubStack)

echo "== deploy (about 10 minutes the first time)"
before=$(gh run list -R "$REPO" --workflow deploy.yml --limit 1 --json databaseId -q '.[0].databaseId // 0')
gh workflow run deploy.yml -R "$REPO" --ref main
run="$before"
while [[ "$run" == "$before" ]]; do
  sleep 3
  run=$(gh run list -R "$REPO" --workflow deploy.yml --limit 1 --json databaseId -q '.[0].databaseId // 0')
done
gh run watch "$run" -R "$REPO" --exit-status

echo "== your login"
POOL=$(aws cloudformation describe-stacks --stack-name "$PREFIX" --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text)
if ! aws cognito-idp admin-get-user --user-pool-id "$POOL" --username "$EMAIL" >/dev/null 2>&1; then
  aws cognito-idp admin-create-user --user-pool-id "$POOL" --username "$EMAIL" \
    --user-attributes Name=email,Value="$EMAIL" Name=email_verified,Value=true >/dev/null
fi
aws cognito-idp admin-add-user-to-group --user-pool-id "$POOL" --username "$EMAIL" --group-name admins

echo "Done. Sign in at https://$(field domainName) with the temporary password from your email."
