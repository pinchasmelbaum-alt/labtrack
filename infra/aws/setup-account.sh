#!/usr/bin/env bash
# One-time AWS setup for LabTrack. Run in AWS CloudShell (it already has the AWS CLI):
#   curl -fsSL https://raw.githubusercontent.com/<owner>/<repo>/main/infra/aws/setup-account.sh \
#     | bash -s -- <owner>/<repo> <alert-email>
#
# Creates, in eu-north-1: a monthly budget alert, the server's IAM role, a firewall that
# allows only 80/443, a fixed public IP, the server itself (t4g.small, ARM, encrypted disk,
# IMDSv2), the GitHub OIDC provider and a deploy role limited to this repo's main branch and
# this one server. Safe to run again: existing resources are reused.
set -euo pipefail

REPO="${1:?usage: setup-account.sh <owner>/<repo> <alert-email>}"
# Lowercase: SES matches addresses case-sensitively, and the app lowercases every address.
EMAIL=$(printf '%s' "${2:?usage: setup-account.sh <owner>/<repo> <alert-email>}" | tr '[:upper:]' '[:lower:]')
# The AWS free plan is locked to one region; this account's is Stockholm.
REGION=eu-north-1
NAME=labtrack
INSTANCE_TYPE=t4g.small
export AWS_DEFAULT_REGION=$REGION

ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
TAGS="ResourceType=instance,Tags=[{Key=Project,Value=$NAME},{Key=Name,Value=$NAME}]"
log() { printf '\n== %s\n' "$*"; }

log "Budget alert: email $EMAIL at 80% of 15 USD actual, and when 15 USD is forecast"
if ! aws budgets describe-budget --account-id "$ACCOUNT_ID" --budget-name "$NAME-monthly" >/dev/null 2>&1; then
  aws budgets create-budget --account-id "$ACCOUNT_ID" \
    --budget "{\"BudgetName\":\"$NAME-monthly\",\"BudgetLimit\":{\"Amount\":\"15\",\"Unit\":\"USD\"},\"TimeUnit\":\"MONTHLY\",\"BudgetType\":\"COST\"}" \
    --notifications-with-subscribers "[
      {\"Notification\":{\"NotificationType\":\"ACTUAL\",\"ComparisonOperator\":\"GREATER_THAN\",\"Threshold\":80,\"ThresholdType\":\"PERCENTAGE\"},\"Subscribers\":[{\"SubscriptionType\":\"EMAIL\",\"Address\":\"$EMAIL\"}]},
      {\"Notification\":{\"NotificationType\":\"FORECASTED\",\"ComparisonOperator\":\"GREATER_THAN\",\"Threshold\":100,\"ThresholdType\":\"PERCENTAGE\"},\"Subscribers\":[{\"SubscriptionType\":\"EMAIL\",\"Address\":\"$EMAIL\"}]}
    ]"
fi

log "Server role: lets the server be reached and deployed through SSM, with no SSH"
if ! aws iam get-role --role-name "$NAME-ec2" >/dev/null 2>&1; then
  aws iam create-role --role-name "$NAME-ec2" --assume-role-policy-document \
    '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
  aws iam attach-role-policy --role-name "$NAME-ec2" \
    --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
  aws iam create-instance-profile --instance-profile-name "$NAME-ec2" >/dev/null
  aws iam add-role-to-instance-profile --instance-profile-name "$NAME-ec2" --role-name "$NAME-ec2"
  sleep 10 # IAM is eventually consistent; the instance profile needs a moment
fi

log "Firewall: only HTTP and HTTPS from the internet"
VPC_ID=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
SG_ID=$(aws ec2 describe-security-groups --filters Name=group-name,Values="$NAME-web" Name=vpc-id,Values="$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' --output text)
if [ "$SG_ID" = "None" ]; then
  SG_ID=$(aws ec2 create-security-group --group-name "$NAME-web" --vpc-id "$VPC_ID" \
    --description "LabTrack gateway: HTTP and HTTPS only" --query GroupId --output text)
  aws ec2 authorize-security-group-ingress --group-id "$SG_ID" --ip-permissions \
    'IpProtocol=tcp,FromPort=80,ToPort=80,IpRanges=[{CidrIp=0.0.0.0/0}],Ipv6Ranges=[{CidrIpv6=::/0}]' \
    'IpProtocol=tcp,FromPort=443,ToPort=443,IpRanges=[{CidrIp=0.0.0.0/0}],Ipv6Ranges=[{CidrIpv6=::/0}]' \
    'IpProtocol=udp,FromPort=443,ToPort=443,IpRanges=[{CidrIp=0.0.0.0/0}],Ipv6Ranges=[{CidrIpv6=::/0}]' >/dev/null
fi

log "Fixed public IP"
ALLOC_ID=$(aws ec2 describe-addresses --filters Name=tag:Project,Values="$NAME" --query 'Addresses[0].AllocationId' --output text)
if [ "$ALLOC_ID" = "None" ]; then
  ALLOC_ID=$(aws ec2 allocate-address --domain vpc \
    --tag-specifications "ResourceType=elastic-ip,Tags=[{Key=Project,Value=$NAME},{Key=Name,Value=$NAME}]" \
    --query AllocationId --output text)
fi
PUBLIC_IP=$(aws ec2 describe-addresses --allocation-ids "$ALLOC_ID" --query 'Addresses[0].PublicIp' --output text)
# Free hostname that resolves to the IP; Caddy gets a real HTTPS certificate for it.
SITE_ADDRESS="${PUBLIC_IP//./-}.sslip.io"

log "Server"
INSTANCE_ID=$(aws ec2 describe-instances \
  --filters Name=tag:Project,Values="$NAME" Name=instance-state-name,Values=pending,running,stopping,stopped \
  --query 'Reservations[0].Instances[0].InstanceId' --output text)
if [ "$INSTANCE_ID" = "None" ]; then
  AMI_ID=$(aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64 \
    --query Parameter.Value --output text)
  USER_DATA=$(mktemp)
  # Runs once on first boot. Secrets are generated on the server and never leave it.
  cat > "$USER_DATA" <<'BOOT'
#!/bin/bash
set -euxo pipefail
curl -fsSL https://raw.githubusercontent.com/__REPO__/main/infra/server/bootstrap.sh -o /root/bootstrap.sh
bash /root/bootstrap.sh __REPO__
# Fill .env: free sslip.io hostname and random passwords generated here, never sent anywhere.
cd /opt/labtrack
secret() { openssl rand -hex 24; }
sed -i \
  -e "s|^SITE_ADDRESS=.*|SITE_ADDRESS=__SITE__|" \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(secret)|" \
  -e "s|^AUTH_DB_PASSWORD=.*|AUTH_DB_PASSWORD=$(secret)|" \
  -e "s|^RESULTS_DB_PASSWORD=.*|RESULTS_DB_PASSWORD=$(secret)|" \
  -e "s|^EXTRACTION_API_KEY=.*|EXTRACTION_API_KEY=$(secret)|" \
  -e "s|^MAIL_MODE=.*|MAIL_MODE=ses|" \
  -e "s|^MAIL_FROM=.*|MAIL_FROM=__EMAIL__|" \
  -e "/^COOKIE_SECURE=/d" \
  .env
BOOT
  sed -i -e "s|__REPO__|$REPO|" -e "s|__SITE__|$SITE_ADDRESS|" -e "s|__EMAIL__|$EMAIL|" "$USER_DATA"

  INSTANCE_ID=$(aws ec2 run-instances \
    --image-id "$AMI_ID" --instance-type "$INSTANCE_TYPE" \
    --iam-instance-profile Name="$NAME-ec2" \
    --security-group-ids "$SG_ID" \
    --metadata-options HttpTokens=required,HttpEndpoint=enabled,HttpPutResponseHopLimit=2 \
    --block-device-mappings 'DeviceName=/dev/xvda,Ebs={VolumeSize=20,VolumeType=gp3,Encrypted=true,DeleteOnTermination=true}' \
    --user-data "file://$USER_DATA" \
    --tag-specifications "$TAGS" "ResourceType=volume,Tags=[{Key=Project,Value=$NAME}]" \
    --query 'Instances[0].InstanceId' --output text)
  echo "Waiting for $INSTANCE_ID to start..."
  aws ec2 wait instance-running --instance-ids "$INSTANCE_ID"
fi
aws ec2 associate-address --instance-id "$INSTANCE_ID" --allocation-id "$ALLOC_ID" >/dev/null

log "Login emails: the server may send only from the verified sender address"
# SES sends a verification link to this address; until it is clicked nothing can be sent.
aws sesv2 create-email-identity --email-identity "$EMAIL" >/dev/null 2>&1 || true
aws iam put-role-policy --role-name "$NAME-ec2" --policy-name send-login-codes --policy-document "{
  \"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"ses:SendEmail\",
  \"Resource\":\"arn:aws:ses:$REGION:$ACCOUNT_ID:identity/*\",
  \"Condition\":{\"StringEquals\":{\"ses:FromAddress\":\"$EMAIL\"}}}]}"

log "GitHub sign-in to AWS (OIDC), no stored keys"
OIDC_ARN="arn:aws:iam::$ACCOUNT_ID:oidc-provider/token.actions.githubusercontent.com"
if ! aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$OIDC_ARN" >/dev/null 2>&1; then
  aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com \
    --client-id-list sts.amazonaws.com >/dev/null
fi

log "Deploy role: only $REPO main branch, only this server"
# GitHub's token subject may name the owner and repo with their numeric ids
# ("repo:owner@123/name@456:..."), so the trust policy accepts both forms.
REPO_IDS=$(curl -fsSL "https://api.github.com/repos/$REPO" \
  | python3 -c 'import json,sys; r=json.load(sys.stdin); print("%s@%s/%s@%s" % (r["owner"]["login"], r["owner"]["id"], r["name"], r["id"]))')
TRUST=$(cat <<JSON
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Federated":"$OIDC_ARN"},
"Action":"sts:AssumeRoleWithWebIdentity","Condition":{"StringEquals":{
"token.actions.githubusercontent.com:aud":"sts.amazonaws.com",
"token.actions.githubusercontent.com:sub":[
"repo:$REPO:ref:refs/heads/main","repo:$REPO_IDS:ref:refs/heads/main"]}}}]}
JSON
)
POLICY=$(cat <<JSON
{"Version":"2012-10-17","Statement":[
{"Effect":"Allow","Action":"ssm:SendCommand","Resource":[
"arn:aws:ec2:$REGION:$ACCOUNT_ID:instance/$INSTANCE_ID",
"arn:aws:ssm:$REGION::document/AWS-RunShellScript"]},
{"Effect":"Allow","Action":"ssm:GetCommandInvocation","Resource":"*"}]}
JSON
)
if aws iam get-role --role-name "$NAME-deploy" >/dev/null 2>&1; then
  aws iam update-assume-role-policy --role-name "$NAME-deploy" --policy-document "$TRUST"
else
  aws iam create-role --role-name "$NAME-deploy" --assume-role-policy-document "$TRUST" >/dev/null
fi
aws iam put-role-policy --role-name "$NAME-deploy" --policy-name deploy-via-ssm --policy-document "$POLICY"
DEPLOY_ROLE_ARN=$(aws iam get-role --role-name "$NAME-deploy" --query Role.Arn --output text)

cat <<EOF

========================================================
Done. Add these as GitHub repository variables
(Settings > Secrets and variables > Actions > Variables):

  AWS_REGION           $REGION
  AWS_DEPLOY_ROLE_ARN  $DEPLOY_ROLE_ARN
  EC2_INSTANCE_ID      $INSTANCE_ID
  DEPLOY_ENABLED       true

Site address: https://$SITE_ADDRESS
========================================================
EOF
