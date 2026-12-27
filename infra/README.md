# Deploy the always-on Rounds demo

The default [CloudFormation template](template.yaml) runs the frontend and API on the same ECS Express Mode HTTPS endpoint. Fargate keeps at least one task running and checks `/healthz` before sending it requests. DynamoDB and private S3 hold the records and attachments. Use fictional cases for the public demo. [ECS Express Mode](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-overview.html)

## Publish the image to GitHub Container Registry

The [GitHub Actions workflow](../.github/workflows/ci.yml) builds, smoke-tests, and scans the image on GitHub. On `main`, the publish job pushes that tested image to `ghcr.io/<owner>/<repo>` using GitHub Actions' built-in token. You can also run the workflow manually on `main`. [GitHub image publishing](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images)

Push `main` to your GitHub repository. This checkout uses `.git-metadata` for local Git metadata. If `origin` is already configured, confirm it points to your intended GitHub account and run the following commands from the project root:

```bash
gh auth setup-git
git --git-dir=.git-metadata remote get-url origin
git --git-dir=.git-metadata push -u origin main
```

For a fresh checkout, set `origin` to the repository URL before pushing. An ordinary clone uses `git push -u origin main`. When the workflow succeeds, open its **Summary** and copy the full **ECS image** reference ending in `@sha256:…`. The workflow summary reports the exact image ECS will run.

## Give ECS access to the image

For a public deployment, open the container package in GitHub and set **Package settings → Change visibility → Public** after the first publish. Package visibility is separate from repository visibility. Use `rounds_registry_secret_arn=''` with the published image digest for an unauthenticated ECS pull. [GitHub package visibility](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility)

### Private registry option

Create a GitHub **personal access token (classic)** with `read:packages` for a GitHub user with read access to the package. If the organization requires SSO, authorize that token for the organization. Keep it valid through the review week so ECS can pull the image again when it replaces a task. [GitHub registry authentication](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

In AWS Secrets Manager in the stack Region, create an **Other type of secret** named `rounds/ghcr` with keys `username` and `password`. Use your GitHub login for `username` and the token for `password`. Copy the secret ARN into `rounds_registry_secret_arn`. ECS uses it to pull the image. The application receives its own task credentials separately. [ECS private registry credentials](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/private-auth.html)

For an image already published to private ECR, leave `rounds_registry_secret_arn` empty and use that image's digest URI. ECS uses its task execution role to pull from ECR. [ECS Express image configuration](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_ExpressGatewayContainer.html)

## Deploy the stack

Use your working AWS CLI profile and the image digest from GitHub. The default combination uses live AWS speech and drafting with bundled mock image extraction. To use live NVIDIA extraction after it passes the credential check, set `rounds_provider_options=(ImageExtractionProvider=nvidia "NvidiaSecretArn=$rounds_secret_arn")` with your NVIDIA secret ARN. [AWS and NVIDIA configuration guide](../docs/aws-configuration.md)

```bash
rounds_profile=default
rounds_region=ap-south-1
rounds_stack=rounds-opd-always-on
rounds_image='PASTE_ECS_IMAGE_REFERENCE_FROM_GITHUB'
rounds_registry_secret_arn=''  # Set a Secrets Manager ARN only for a private GHCR package.
rounds_provider_options=(ImageExtractionProvider=mock)

aws cloudformation deploy --profile "$rounds_profile" --region "$rounds_region" \
  --stack-name "$rounds_stack" --template-file infra/template.yaml \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides "ImageUri=$rounds_image" "RegistrySecretArn=$rounds_registry_secret_arn" \
    MinimumTasks=1 MaximumTasks=2 "${rounds_provider_options[@]}"
```

| Setting | Use |
|---|---|
| `MinimumTasks` / `MaximumTasks` | The demo has a baseline of one task and can scale to two. Set both to two for a second continuously running task. |
| `PublicSubnetIds` | Leave blank to use the default VPC. If needed, supply public subnets in two Availability Zones with internet egress so the task can reach the container registry, AWS service endpoints, and NVIDIA. |
| `RegistrySecretArn`, `RegistryKmsKeyArn` | Set the private registry secret ARN and, if using a customer-managed key, its KMS key ARN. |
| `DemoAiProvider`, `BedrockModelId`, `BedrockRegion` | Set Nova configuration, or choose `local` for the synthetic fallback. |
| `DemoSpeechProvider`, `TranscribeRegion`, `TranscribeLanguage` | Use `aws-transcribe` and `en-IN`, or choose `paste`. |
| `ImageExtractionProvider`, `NvidiaSecretArn`, `NvidiaKmsKeyArn` | Select image extraction and its optional server secret and encryption key. |
| `ExistingWorkspaceTable`, `ExistingAttachmentBucket` | Reuse compatible data resources in the same account and Region, including resources from an earlier deployment. |
| `ExistingAttachmentKmsKeyArn` | Supply the key ARN if the reused attachment bucket uses a customer-managed KMS key. Its key policy must permit the task role to use it. The new attachment bucket gets a key from the stack. |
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

The task and load balancer are billed while running, plus any storage and model usage. Keep the service up throughout the review week. To tear down after review, first empty any report bucket created by this stack, then delete the stack. The GitHub package, registry secret, and any reused resources are managed separately. [Fargate pricing](https://aws.amazon.com/fargate/pricing/) · [Load balancer pricing](https://aws.amazon.com/elasticloadbalancing/pricing/)

The [legacy Lambda template](legacy-lambda.yaml) requires a custom hostname (`WebsiteDomainName`), an issued ACM certificate in `us-east-1` covering that hostname (`WebsiteCertificateArn`), and a CloudFront-scoped AWS WAF v2 ACL in `us-east-1` (`WebsiteWebAclArn`). Point the hostname at the stack's `WebsiteCloudFrontDomain` output. CloudFront serves the custom hostname with the TLS 1.2 minimum policy. [CloudFront certificate requirements](https://docs.aws.amazon.com/cloudfront/latest/APIReference/API_ViewerCertificate.html) [WAF association](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-cloudfront-distribution-distributionconfig.html)
