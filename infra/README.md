# Deploy the always-on Rounds demo

The default [CloudFormation template](template.yaml) runs the frontend and API on the same ECS Express Mode HTTPS endpoint. Fargate keeps at least one task running and checks `/healthz` before sending it requests. DynamoDB and private S3 hold the records and attachments. Use fictional cases for the public demo. [ECS Express Mode](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-overview.html)

## Prepare the AWS profile and image

Use the [configuration guide](../docs/aws-configuration.md) to sign in and, if needed, create the NVIDIA secret. The following commands use the profile `rounds` and Mumbai. Set `rounds_profile` to the working profile you already use, and use a local Docker engine that supports Buildx.

The [GitHub Actions workflow](../.github/workflows/ci.yml) builds, smoke-tests, and scans an image on its runner. The workflow does not publish the image. The commands below publish a private ECR image and give ECS its digest. ECS also supports other container registries, with a registry credentials secret for private images outside ECR. [ECS Express container image configuration](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_ExpressGatewayContainer.html)

```bash
rounds_profile=rounds
rounds_region=ap-south-1
rounds_repository=rounds-opd
rounds_stack=rounds-opd-always-on
rounds_account="$(aws sts get-caller-identity --profile "$rounds_profile" --query Account --output text)"
rounds_registry="$rounds_account.dkr.ecr.$rounds_region.amazonaws.com"
```

Create the ECR repository on first deployment. Use the existing repository if you have one.

```bash
aws ecr create-repository --profile "$rounds_profile" --region "$rounds_region" \
  --repository-name "$rounds_repository" --image-tag-mutability IMMUTABLE
```

From the project root, build and push the Linux image. The platform setting also works when building on an Apple Silicon machine.

```bash
npm ci
npm run check
npm test

aws ecr get-login-password --profile "$rounds_profile" --region "$rounds_region" \
  | docker login --username AWS --password-stdin "$rounds_registry"

rounds_tag="demo-$(date -u +%Y%m%d%H%M%S)"
docker buildx build --platform linux/amd64 --push \
  --tag "$rounds_registry/$rounds_repository:$rounds_tag" .

rounds_digest="$(aws ecr describe-images --profile "$rounds_profile" --region "$rounds_region" \
  --repository-name "$rounds_repository" --image-ids "imageTag=$rounds_tag" \
  --query 'imageDetails[0].imageDigest' --output text)"
rounds_image="$rounds_registry/$rounds_repository@$rounds_digest"
```

[ECR image authentication and push](https://docs.aws.amazon.com/AmazonECR/latest/userguide/docker-push-ecr-image.html)

## Deploy the stack

Select the provider settings. The default combination uses live AWS speech and drafting with bundled mock image extraction. To use live NVIDIA extraction, set `rounds_provider_options=(ImageExtractionProvider=nvidia "NvidiaSecretArn=$rounds_secret_arn")` with the ARN from your account.

```bash
rounds_provider_options=(ImageExtractionProvider=mock)

aws cloudformation deploy --profile "$rounds_profile" --region "$rounds_region" \
  --stack-name "$rounds_stack" --template-file infra/template.yaml \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides "ImageUri=$rounds_image" MinimumTasks=1 MaximumTasks=2 "${rounds_provider_options[@]}"
```

| Setting | Use |
|---|---|
| `MinimumTasks` / `MaximumTasks` | The demo has a baseline of one task and can scale to two. Set both to two for a second continuously running task. |
| `PublicSubnetIds` | Leave blank to use the default VPC. If needed, supply public subnets in two Availability Zones with internet egress so the task can reach ECR, AWS service endpoints, and NVIDIA. |
| `DemoAiProvider`, `BedrockModelId`, `BedrockRegion` | Set Nova configuration, or choose `local` for the synthetic fallback. |
| `DemoSpeechProvider`, `TranscribeRegion`, `TranscribeLanguage` | Use `aws-transcribe` and `en-IN`, or choose `paste`. |
| `ImageExtractionProvider`, `NvidiaSecretArn`, `NvidiaKmsKeyArn` | Select image extraction and its optional server secret and encryption key. |
| `ExistingWorkspaceTable`, `ExistingAttachmentBucket` | Reuse compatible data resources in the same account and Region, including resources from an earlier deployment. |
| `ApiRateLimit`, `ApiBurstLimit`, `MaxInferenceCalls` | Control API traffic per task and AI calls per demo workspace. |

The container serves the built frontend directly. The deployment creates the HTTPS endpoint with a managed certificate. Existing resources may be reused, but a different hostname issues new browser session cookies. [Express Mode setup and default endpoint](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-getting-started.html)

## Verify the deployed URL

```bash
rounds_output() {
  aws cloudformation describe-stacks --profile "$rounds_profile" --region "$rounds_region" \
    --stack-name "$rounds_stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}

aws ecs wait services-stable --profile "$rounds_profile" --region "$rounds_region" \
  --cluster "$(rounds_output ClusterArn)" --services "$(rounds_output ServiceArn)"

rounds_url="$(rounds_output WebsiteUrl)"
case "$rounds_url" in https://*) ;; *) rounds_url="https://$rounds_url";; esac
rounds_url="${rounds_url%/}"
curl --fail --silent --show-error --retry 8 --retry-all-errors --retry-delay 5 "$rounds_url/healthz"
printf '\nReviewer URL: %s\n' "$rounds_url"

aws ecs describe-services --profile "$rounds_profile" --region "$rounds_region" \
  --cluster "$(rounds_output ClusterArn)" --services "$(rounds_output ServiceArn)" \
  --query 'services[0].{Desired:desiredCount,Running:runningCount}'
```

Open the URL in a new browser profile. Check sign-in, lab image preview, a fictional microphone recap, the Bedrock draft, and the dated citation buttons. If live NVIDIA is enabled, upload a fictional report and verify the extracted suggestions. For the browser smoke test, install Chromium first with `npx playwright install chromium`, then run:

```bash
ROUNDS_BROWSER_URL="$rounds_url" ROUNDS_EXPECT_BEDROCK=1 npm run test:browser
```

Omit `ROUNDS_EXPECT_BEDROCK` only when choosing local drafts. After an idle period, recheck the task count and open the reviewer URL in a fresh tab. The healthy task remains available during idle traffic. Speech and model calls still take their own processing time.

The task and load balancer are billed while running, plus any storage and model usage. Keep the service up throughout the review week. To tear down after review, first empty any report bucket created by this stack, then delete the stack. The ECR repository and any reused resources are managed separately. [Fargate pricing](https://aws.amazon.com/fargate/pricing/) · [Load balancer pricing](https://aws.amazon.com/elasticloadbalancing/pricing/)

The previous Lambda template is kept at [legacy-lambda.yaml](legacy-lambda.yaml) for reference or for managing an earlier stack.
