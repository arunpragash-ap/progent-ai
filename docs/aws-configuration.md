# Configure AWS and NVIDIA for Rounds

## Which credentials go where

| Credential | Who uses it | Where to configure it |
|---|---|---|
| AWS CLI session | You, while provisioning the hosted service | An AWS CLI profile on your machine |
| AWS execution credentials | The backend when it calls AWS services | The ECS task role created by CloudFormation. Fargate supplies temporary credentials to the SDK. |
| GitHub package pull token | ECS, when it starts a task from the private image | The `rounds/ghcr` secret in AWS Secrets Manager |
| NVIDIA API key | The backend when it extracts fields from report images | `NVIDIA_API_KEY` in your local ignored `.env`, or a JSON secret in AWS Secrets Manager for the deployment |
| Demo role username and password | Reviewers signing into Rounds | The sign-in form fills these in for the fictional workspace |

Rounds uses the **AWS SDK for JavaScript v3** on the server. The backend container imports `@aws-sdk/client-dynamodb` for workspace data, `@aws-sdk/client-s3` for report files, `@aws-sdk/client-bedrock-runtime` for Nova, and `@aws-sdk/client-transcribe-streaming` for dictation. The browser calls the Rounds API. CloudFormation and the AWS CLI provision the service. GitHub Actions builds and publishes the image to GitHub Container Registry. NVIDIA image extraction uses a separate HTTPS request from the backend. [ECS task IAM roles](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-iam-roles.html) · [Rounds AWS adapter](../backend/aws.mjs)

## 1. Set up the AWS deployment profile

Install Node.js 24, AWS CLI v2, and GitHub CLI. Check the versions.

```sh
node --version
aws --version
gh --version
```

Use an existing AWS CLI profile if it has permission to deploy the stack. For an organization using IAM Identity Center, set up or renew a named profile with the sign-in URL and permission set supplied by your administrator:

```sh
aws configure sso --profile rounds
aws sso login --profile rounds
aws sts get-caller-identity --profile rounds
```

For an AWS console IAM identity using AWS CLI 2.32.0 or later, use the CLI console sign-in flow with an eligible identity:

```sh
aws login --profile rounds --region ap-south-1
aws sts get-caller-identity --profile rounds
```

Check that the returned account and role are the ones intended for the demo. The identity needs permissions to deploy CloudFormation resources and create and pass the scoped ECS roles. If using a CloudFormation deployment role, that role applies the resource changes. [IAM Identity Center CLI setup](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html) · [AWS CLI console sign-in](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html) · [AWS CLI CloudFormation deploy](https://docs.aws.amazon.com/cli/latest/reference/cloudformation/deploy/index.html)

## 2. Confirm AWS model and speech settings

| Setting | Suggested value for the demo |
|---|---|
| Stack Region | `ap-south-1` (Mumbai) |
| `DemoAiProvider` | `bedrock` |
| `BedrockModelId` | `global.amazon.nova-2-lite-v1:0` |
| `BedrockFoundationModelId` | `amazon.nova-2-lite-v1:0` |
| `BedrockRegion` | Leave blank to use the stack Region |
| `DemoSpeechProvider` | `aws-transcribe` |
| `TranscribeLanguage` | `en-IN` |
| `TranscribeRegion` | Leave blank to use the stack Region |

Mumbai supports Transcribe Streaming and can call Nova 2 Lite through its global inference profile. Bedrock invocation and Transcribe Streaming use IAM permissions from the ECS task role. The Nova request can be routed to another AWS Region by that global profile, which is suitable for these fictional examples. If your AWS organization restricts global inference, choose an allowed profile and matching source Region. [Nova 2 Lite model availability](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-lite.html) · [Amazon Transcribe Regions](https://docs.aws.amazon.com/transcribe/latest/dg/what-is.html) · [Indian English streaming support](https://docs.aws.amazon.com/transcribe/latest/dg/supported-languages.html)

To check Nova access with your deployment profile before provisioning, run a synthetic prompt:

```sh
aws bedrock-runtime converse \
  --profile rounds --region ap-south-1 \
  --model-id global.amazon.nova-2-lite-v1:0 \
  --messages '[{"role":"user","content":[{"text":"Reply OK for this fictional demo."}]}]' \
  --inference-config '{"maxTokens":16}'
```

This checks the configured profile. The deployed smoke test checks the separate ECS task role. [Bedrock model access](https://docs.aws.amazon.com/bedrock/latest/userguide/foundation-models-reference.html) · [AWS CLI Converse reference](https://docs.aws.amazon.com/cli/latest/reference/bedrock-runtime/converse.html)

### Test the microphone locally

With a built frontend, install the Transcribe SDK for this checkout and start the preview with the AWS profile allowed to call `transcribe:StartStreamTranscription`. The command opens a separate demo workspace on disk so it can run alongside an existing preview on port 4173.

```sh
npm install --no-save --package-lock=false @aws-sdk/client-transcribe-streaming@3.1192.0
PORT=4174 DATA_DIR=.local-data/voice-preview AWS_PROFILE=default \
  TRANSCRIBE_REGION=ap-south-1 SPEECH_PROVIDER=aws-transcribe npm start
```

Open <http://127.0.0.1:4174>, sign in as Doctor, open a visit, and grant microphone access when starting a fictional recap. The Chrome or Brave desktop browser can access the microphone on loopback. Use HTTPS for a hosted link. [AWS SDK login credentials](https://docs.aws.amazon.com/sdkref/latest/guide/feature-login-credentials.html)

To test Bedrock's structured review and wording suggestions in the same local preview, install both clients and start the server with both providers enabled. Doctor confirmation applies proposed transcript wording and generates a fresh draft.

```sh
npm install --no-save --package-lock=false \
  @aws-sdk/client-transcribe-streaming@3.1192.0 @aws-sdk/client-bedrock-runtime@3.1192.0
PORT=4174 DATA_DIR=.local-data/voice-preview AWS_PROFILE=default \
  SPEECH_PROVIDER=aws-transcribe TRANSCRIBE_REGION=ap-south-1 \
  AI_PROVIDER=bedrock BEDROCK_REGION=ap-south-1 \
  BEDROCK_MODEL_ID=global.amazon.nova-2-lite-v1:0 npm start
```

## 3. Create the NVIDIA key for report images

If you already have keys exported in your shell or in the ignored `.env`, run `npm run check:nvidia` from the project root. It sends the bundled fictional lipid report to the NVIDIA-hosted model and reports each variable name, HTTP status, and whether the expected field was extracted. Use a passing key for the `apiKey` secret. If NVIDIA returns HTTP 503, the key's status is unverified. You can deploy with `ImageExtractionProvider=mock` and retest later. The checker keeps key values and model responses out of its output.

1. Open the model page, sign in to NVIDIA, and choose **Get API Key** in the prototype section. A valid existing NVIDIA Developer API key can be reused if it has access to that hosted endpoint. [NVIDIA model page](https://build.nvidia.com/qwen/qwen4-35b-a3b) · [NVIDIA API quickstart](https://docs.api.nvidia.com/nim/docs/api-quickstart)
2. In AWS Console, switch to the stack Region. Open **Secrets Manager → Store a new secret → Other type of secret**.
3. Create key `apiKey` with the NVIDIA key as its value. Name the secret `rounds/nvidia` and copy the full secret ARN. The deployment uses that ARN as `NvidiaSecretArn`. [Create a Secrets Manager secret](https://docs.aws.amazon.com/secretsmanager/latest/userguide/create_secret.html)
4. ECS injects that key into the backend container using the task execution role. The template grants the role read access to the selected secret ARN. If you use a customer-managed KMS key, pass its ARN as `NvidiaKmsKeyArn` and allow the role in the key policy. Deploy fresh ECS tasks after rotating the secret. [ECS Secrets Manager configuration](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/secrets-envvar-secrets-manager.html)

| Configuration | Value |
|---|---|
| `ImageExtractionProvider` | `nvidia` for live extraction, `mock` for bundled samples, or `off` |
| `NvidiaSecretArn` | The secret ARN from step 3 when using NVIDIA |
| `NvidiaVisionModel` | `qwen/qwen4-35b-a3b` |
| `NvidiaVisionUrl` | `https://integrate.api.nvidia.com/v1/chat/completions` |
| `NvidiaVisionTimeoutMs` | `18000` by default |
| `AutoHistorySummary` / `SeedReportImages` | `true` for automatic history and sample image previews |

For local NVIDIA testing, copy [the environment template](../.env.example) to `.env`, set `ROUNDS_IMAGE_EXTRACTION_PROVIDER=nvidia` and `NVIDIA_API_KEY`, then run `node --env-file=.env server.mjs` after building. Source files and the frontend build use no NVIDIA secrets.

## 4. Deploy and verify

Use the [always-on deployment runbook](../infra/README.md) to push the image, deploy the ECS service, and get its HTTPS URL. The default minimum is one running task, including when review traffic is idle.

Check the live link with fictional data:

- **Doctor:** Dictate a short recap, confirm the transcript, draft the note, and inspect the Developer audit event for provider `bedrock`.
- **Lab Assistant:** With live NVIDIA configured, upload a readable PNG or JPEG, click **Extract fields from image**, verify the values, and save.
- **Doctor:** Open **View report image** and click a dated history citation. Both should open their matching source.

If AWS model access is pending, use `DemoAiProvider=local`, `DemoSpeechProvider=paste`, and `ImageExtractionProvider=mock` to exercise the demo on the same always-on service.
