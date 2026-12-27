# Deploy the Rounds fictional-data demo

The stack runs on one CloudFront HTTPS URL. The default behavior serves the React build from a private S3 bucket. The `/api/*` behavior forwards browser sessions to API Gateway without caching. Lambda runs on demand. DynamoDB and S3 hold synthetic workspace data and attachments. Bedrock and Transcribe run only when called. The template does not provision a continuously running server or vector index.

See the [AWS and NVIDIA configuration guide](../docs/aws-configuration.md) for CLI sign-in, Bedrock access, and NVIDIA key setup.

## Prepare and deploy

Use Node.js 24, AWS CLI v2, AWS SAM CLI, and an AWS identity authorized to provision the stack. Select a Region with the intended Transcribe streaming language and a supported Bedrock inference profile. The default Nova profile is a global profile appropriate for this fictional-data demo. If the account restricts global inference, configure an allowed source Region and profile and set the corresponding foundation model ID. [Nova 2 Lite availability](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-lite.html) · [Transcribe language support](https://docs.aws.amazon.com/transcribe/latest/dg/supported-languages.html)

From the repository root:

```sh
npm ci
npm run check
npm test
npm run build
./infra/prepare.sh
sam validate --lint --template-file infra/template.yaml
sam deploy --guided --region ap-south-1 --template-file infra/template.yaml
```

The Lambda artifact stages the backend and shared schemas. It uses the Node.js 24 Lambda runtime's modular AWS SDK for JavaScript. If an AWS API method is unavailable in the regional runtime version, bundle the required v3 clients in the staged Lambda artifact after checking the [runtime-included SDK documentation](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html#nodejs-sdk-included):

```sh
npm install --prefix infra/.lambda-build --omit=dev --save-exact \
  @aws-sdk/client-dynamodb @aws-sdk/client-s3 \
  @aws-sdk/client-bedrock-runtime @aws-sdk/client-transcribe-streaming
```

Run that command after staging and before deploying. For a first deployment with an SSO profile, set `AWS_PROFILE=rounds` in your shell or pass `--profile rounds` to the SAM and AWS CLI commands.

## Publish the frontend

Publish the frontend after CloudFormation completes. Replace the demo stack name and Region if you changed them.

```sh
stack=rounds-opd-demo
region=ap-south-1

stack_output() {
  aws cloudformation describe-stacks \
    --stack-name "$stack" --region "$region" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}

website_bucket="$(stack_output WebsiteBucketName)"
distribution_id="$(stack_output DistributionId)"
aws s3 sync dist/ "s3://$website_bucket/" --exclude index.html --cache-control 'public,max-age=31536000,immutable'
aws s3 cp dist/index.html "s3://$website_bucket/index.html" --cache-control 'no-cache,no-store,must-revalidate'
aws cloudfront create-invalidation --distribution-id "$distribution_id" --paths '/' '/index.html'
printf 'Reviewer URL: %s\n' "$(stack_output WebsiteUrl)"
```

CloudFront's static behavior uses the AWS managed `CachingOptimized` policy. Its minimum TTL applies even to the index response, so invalidate the index on release. Vite asset names are content hashed. The private report bucket is distinct from website assets and reports are returned only through an authorized API request.

## Configuration

| Parameter | Purpose |
|---|---|
| `DemoAiProvider` | `bedrock` for live extraction and briefing or `local` for deterministic demos |
| `DemoSpeechProvider` | `aws-transcribe` for short audio clips or `paste` for text input |
| `BedrockModelId`, `BedrockFoundationModelId`, `BedrockRegion` | Inference profile or in-Region model, the IAM model scope, and the source Region |
| `TranscribeRegion`, `TranscribeLanguage` | Speech endpoint and language. The default language is Indian English |
| `ImageExtractionProvider`, `NvidiaVisionModel`, `NvidiaVisionUrl`, `NvidiaVisionTimeoutMs` | Select `mock`, `nvidia`, or `off` and configure the hosted NIM request |
| `NvidiaSecretArn` | AWS Secrets Manager ARN for a JSON secret with an `apiKey` field |
| `AutoHistorySummary`, `SeedReportImages` | Generate cited history on opening a visit and show bundled fictional report images |
| `SeedDemo` | Seed a small set of synthetic cases for each new browser workspace |
| `WorkspaceTtlSeconds`, `AttachmentRetentionDays`, `LogRetentionDays` | Record, file and infrastructure log retention |
| `ApiRateLimit`, `ApiBurstLimit`, `MaxInferenceCalls` | API stage throttling and workspace AI budget |
| `MaxAttachmentBytes`, `MaxAudioBytes` | Input sizes for API-hosted reports and short PCM recordings |

The role selections and report templates come from the versioned files in `shared/`. The demo credentials are intentionally discoverable on the sign-in screen. They authorize a role only within the individual browser's fictional workspace. Public reviewers should never enter real patient information.

### Enable NVIDIA image extraction

For local testing, copy `.env.example` to `.env`, set `ROUNDS_IMAGE_EXTRACTION_PROVIDER=nvidia` and `NVIDIA_API_KEY`, then run `node --env-file=.env server.mjs` after building. For AWS, create a Secrets Manager secret containing an `apiKey` field, set `ImageExtractionProvider=nvidia` and pass its ARN as `NvidiaSecretArn`. The deployment identity needs permission to resolve that secret. The browser never gets the key. Keep AWS credentials in your CLI profile or use the stack execution role. [NVIDIA API setup](https://docs.api.nvidia.com/nim/docs/api-quickstart)

Open **Lab Assistant**, select a report type, attach a fictional image and choose **Extract fields from image**. Check the suggestions against the source image before you save. To try the bundled fixtures without a key, use `mock` and edit one of Meera Rao’s current reports. The Doctor can open **View report image** from the current results or timeline.

Costs depend on Lambda usage, speech audio duration, inference token counts, storage requests, and CloudFront traffic. Keep the display URL live for the required week. [Lambda pricing](https://aws.amazon.com/lambda/pricing/) · [Transcribe pricing](https://aws.amazon.com/transcribe/pricing/) · [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/) · [S3 pricing](https://aws.amazon.com/s3/pricing/) · [CloudFront pricing](https://aws.amazon.com/cloudfront/pricing/)

## Verify the live deployment

1. Open the CloudFront URL in two new browser profiles and confirm the workspaces are separate.
2. Sign in as Admin and create a fictional patient and visit. Change to Lab Assistant and save a report with an attached fictional PDF or image. Confirm the Doctor can open it.
3. Dictate a short fictional recap and confirm an editable transcript appears. Generate a Bedrock draft, verify evidence and review the prescription separately.
4. Sign in as Developer to check the original transcript, model response and doctor review outcome. Open a new visit as Doctor and confirm the approved note appears in history.
5. Confirm `/api/config` through CloudFront shows the deployed provider names and investigate model access, speech endpoint, or IAM configuration if the application reports a provider fallback.

Run the automated reviewer flow against the deployed URL from a workstation with Playwright Chromium installed:

```sh
ROUNDS_BROWSER_URL="$(stack_output WebsiteUrl)" ROUNDS_EXPECT_BEDROCK=1 npm run test:browser
```

Omit `ROUNDS_EXPECT_BEDROCK` when intentionally using the local draft provider in AWS. The smoke test uses a typed synthetic transcript. Use the microphone step above to check real Transcribe.

After the review window, empty both S3 buckets and then delete the SAM stack using your AWS identity. The deployment process leaves AWS configuration and teardown under your control.
