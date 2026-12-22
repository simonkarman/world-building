#!/usr/bin/env bash
# Deploys everything: certificate (us-east-1), main stack, then the web app.
# GitHub Actions runs this after the tests, on every push to main. By hand: AWS_PROFILE=simonkarman npm run deploy
set -euo pipefail
cd "$(dirname "$0")/.."

field() { node -p "JSON.parse(require('fs').readFileSync('infra/config.json', 'utf8')).$1"; }
ACCOUNT=$(field account)
REGION=$(field region)
PREFIX=$(field prefix)
caller=$(aws sts get-caller-identity --query Account --output text)
if [[ "$caller" != "$ACCOUNT" ]]; then
  echo "These credentials are for account $caller, not $ACCOUNT." >&2
  exit 1
fi

# In CI the test job has done this already. By hand, also ask before broadening IAM.
APPROVAL=never
if [[ "${CI:-}" != "true" ]]; then
  APPROVAL=broadening
  npm ci --no-audit --no-fund
  npm test
  npm run typecheck
fi

echo "== $PREFIX-certificate (us-east-1)"
(cd infra && npx cdk deploy CertificateStack --require-approval "$APPROVAL")
CERT_ARN=$(aws cloudformation describe-stacks --region us-east-1 --stack-name "$PREFIX-certificate" \
  --query "Stacks[0].Outputs[?OutputKey=='CertificateArn'].OutputValue" --output text)

echo "== $PREFIX ($REGION)"
(cd infra && npx cdk deploy WorldBuildingStack -c certificateArn="$CERT_ARN" --require-approval "$APPROVAL")
out() {
  aws cloudformation describe-stacks --region "$REGION" --stack-name "$PREFIX" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

echo "== web app"
npm run build:web
cat > packages/web/dist/config.json <<JSON
{ "cognitoDomain": "$(out CognitoDomain)", "clientId": "$(out UserPoolClientId)" }
JSON
BUCKET="s3://$(out WebBucketName)"
# Files in assets/ have a hash in their name and never change; the rest is checked on every visit.
aws s3 sync packages/web/dist/assets "$BUCKET/assets" --region "$REGION" --cache-control 'public,max-age=31536000,immutable' --only-show-errors
aws s3 sync packages/web/dist "$BUCKET" --region "$REGION" --exclude 'assets/*' --cache-control 'no-cache' --only-show-errors
aws s3 sync packages/web/dist "$BUCKET" --region "$REGION" --delete --size-only --only-show-errors
aws cloudfront create-invalidation --distribution-id "$(out DistributionId)" --paths '/*' --query Invalidation.Id --output text

echo "Done: $(out Url)  (MCP: $(out McpUrl))"
