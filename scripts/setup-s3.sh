#!/usr/bin/env bash
# Creates a private S3 bucket and an IAM user that can only read, add and delete files in that bucket.
# Usage: scripts/setup-s3.sh <bucket-name> [region]
#   e.g. scripts/setup-s3.sh insurance-analyzer-prod-uploads us-east-1
# Prints the access key at the end: put it in Render env vars, it is not shown again.
# Needs the AWS CLI logged in with rights to create buckets and IAM users.
set -euo pipefail

BUCKET="${1:?bucket name required}"
REGION="${2:-us-east-1}"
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

# Refuse unencrypted (plain HTTP) connections. No CORS rule: uploads go through the server and downloads are plain links.
aws s3api put-bucket-policy --bucket "$BUCKET" --policy "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{
    \"Sid\": \"HttpsOnly\",
    \"Effect\": \"Deny\",
    \"Principal\": \"*\",
    \"Action\": \"s3:*\",
    \"Resource\": [\"arn:aws:s3:::$BUCKET\", \"arn:aws:s3:::$BUCKET/*\"],
    \"Condition\": {\"Bool\": {\"aws:SecureTransport\": \"false\"}}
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
