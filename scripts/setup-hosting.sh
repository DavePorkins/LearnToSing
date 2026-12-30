#!/usr/bin/env bash
# Run once in Google Cloud Shell with project IAM administration rights.
set -euo pipefail
project=learn2sing
number=982881751656
account=l2s-hosting@$project.iam.gserviceaccount.com
test "$(gcloud projects describe "$project" --format='value(projectNumber)')" = "$number"
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com firebasehosting.googleapis.com --project="$project"
pool=(gcloud iam workload-identity-pools)
opts=(--project="$project" --location=global)
"${pool[@]}" describe l2s-hosting "${opts[@]}" >/dev/null 2>&1 ||
  "${pool[@]}" create l2s-hosting "${opts[@]}" --display-name="Learn2Sing Hosting"
provider=(github "${opts[@]}" --workload-identity-pool=l2s-hosting)
condition="assertion.repository_id == '1499550575' && assertion.repository_owner_id == '204492096' && assertion.ref == 'refs/heads/main' && assertion.workflow_ref == 'DavePorkins/LearnToSing/.github/workflows/hosting.yml@refs/heads/main' && assertion.event_name in ['push','workflow_dispatch']"
if "${pool[@]}" providers describe "${provider[@]}" >/dev/null 2>&1; then
  test "$("${pool[@]}" providers describe "${provider[@]}" --format='value(attributeCondition)')" = "$condition"
else
  "${pool[@]}" providers create-oidc "${provider[@]}" \
    --issuer-uri=https://token.actions.githubusercontent.com \
    --attribute-mapping='google.subject=assertion.sub,attribute.repository_id=assertion.repository_id' \
    --attribute-condition="$condition"
fi
gcloud iam service-accounts describe "$account" --project="$project" >/dev/null 2>&1 ||
  gcloud iam service-accounts create l2s-hosting --project="$project" --display-name="Learn2Sing Hosting"
gcloud projects add-iam-policy-binding "$project" --member="serviceAccount:$account" --role=roles/firebasehosting.admin --condition=None --quiet >/dev/null
gcloud projects add-iam-policy-binding "$project" --member="serviceAccount:$account" --role=roles/serviceusage.apiKeysViewer --condition=None --quiet >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$account" --project="$project" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$number/locations/global/workloadIdentityPools/l2s-hosting/attribute.repository_id/1499550575" >/dev/null
echo 'Nach einigen Minuten auf main Run workflow wählen: https://github.com/DavePorkins/LearnToSing/actions/workflows/hosting.yml'
