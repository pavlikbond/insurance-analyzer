#!/usr/bin/env bash
# Creates the private S3 bucket, browser-upload CORS and a least-privilege IAM user for the app.
# Usage: scripts/setup-s3.sh <bucket-name> <app-origin> [region]
#   e.g. scripts/setup-s3.sh insurance-analyzer-preprod-uploads https://insurance-app-xxxx.onrender.com us-east-1
# Prints the access key at the end: put it in Render env vars, it is not shown again.
# Needs the AWS CLI logged in with rights to create buckets and IAM users.
set -euo pipefail

BUCKET="${1:?bucket name required}"
ORIGIN="${2:?app origin required (https://...)}"
REGION="${3:-us-east-1}"
IAM_USER="${BUCKET}-app"

echo "Creating bucket $BUCKET in $REGION"
if [ "$REGION" = "us-east-1" ]; then
  aws s3api create-bucket --bucket "$BUCKET" --region "$REGION"
else
  aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" --create-bucket-configuration "LocationConstraint=$REGION"
fi

aws s3api put-public-access-block --bucket "$BUCKET" \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

aws s3api put-bucket-encryption --bucket "$BUCKET" \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'

# Uploads go through the API server; this CORS rule only covers browser reads of presigned download URLs.
aws s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration "{
  \"CORSRules\": [{
    \"AllowedOrigins\": [\"$ORIGIN\"],
    \"AllowedMethods\": [\"GET\", \"PUT\", \"HEAD\"],
    \"AllowedHeaders\": [\"*\"],
    \"ExposeHeaders\": [\"ETag\"],
    \"MaxAgeSeconds\": 3000
  }]
}"

echo "Creating IAM user $IAM_USER"
aws iam create-user --user-name "$IAM_USER" >/dev/null
aws iam put-user-policy --user-name "$IAM_USER" --policy-name "bucket-access" --policy-document "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{
    \"Effect\": \"Allow\",
    \"Action\": [\"s3:GetObject\", \"s3:PutObject\", \"s3:DeleteObject\"],
    \"Resource\": \"arn:aws:s3:::$BUCKET/*\"
  }]
}"
echo
echo "Set these in Render (insurance-app > Environment):"
echo "S3_BUCKET_NAME=$BUCKET"
echo "AWS_REGION=$REGION"
aws iam create-access-key --user-name "$IAM_USER" --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text \
  | awk '{print "AWS_ACCESS_KEY_ID=" $1 "\nAWS_SECRET_ACCESS_KEY=" $2}'
