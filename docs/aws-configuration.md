# Configure AWS and NVIDIA for Rounds

## Which credentials go where

| Credential | Who uses it | Where to configure it |
|---|---|---|
| AWS CLI session | You, while deploying and uploading the frontend | An AWS CLI profile on your machine |
| AWS execution credentials | The backend when it calls AWS services | The Lambda execution role created by SAM. Lambda supplies temporary credentials to the SDK. |
| NVIDIA API key | The backend when it extracts fields from report images | `NVIDIA_API_KEY` in your local ignored `.env`, or a JSON secret in AWS Secrets Manager for the deployment |
| Demo role username and password | Reviewers signing into Rounds | The sign-in form fills these in for the fictional workspace |

Rounds uses the **AWS SDK for JavaScript v3** on the server. The Lambda adapter imports `@aws-sdk/client-dynamodb` for workspace data, `@aws-sdk/client-s3` for report files, `@aws-sdk/client-bedrock-runtime` for Nova, and `@aws-sdk/client-transcribe-streaming` for dictation. The browser calls the Rounds API. SAM and the AWS CLI provision resources and upload the website. NVIDIA image extraction uses a separate HTTPS request from the backend. [AWS SDK credential loading in Lambda](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/loading-node-credentials-lambda.html) · [Rounds AWS adapter](../backend/aws.mjs)

## 1. Set up the AWS deployment profile

Install Node.js 24, AWS CLI v2, and AWS SAM CLI. Check the versions:

```sh
node --version
aws --version
sam --version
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

Check that the returned account and role are the ones intended for the demo. The identity needs permissions to deploy CloudFormation resources, create the scoped Lambda role, and upload the frontend to S3 and invalidate CloudFront. If using a CloudFormation deployment role, that role applies the resource changes. [IAM Identity Center CLI setup](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html) · [AWS CLI console sign-in](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html) · [SAM deploy permissions](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-cli-command-reference-sam-deploy.html)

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

Mumbai supports Transcribe Streaming and can call Nova 2 Lite through its global inference profile. Bedrock invocation and Transcribe Streaming use IAM permissions from the SAM-created role. The Nova request can be routed to another AWS Region by that global profile, which is suitable for these fictional examples. If your AWS organization restricts global inference, choose an allowed profile and matching source Region. [Nova 2 Lite model availability](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-lite.html) · [Amazon Transcribe Regions](https://docs.aws.amazon.com/transcribe/latest/dg/what-is.html) · [Indian English streaming support](https://docs.aws.amazon.com/transcribe/latest/dg/supported-languages.html)

To check Nova access with your deployment profile before provisioning, run a synthetic prompt:

```sh
aws bedrock-runtime converse \
  --profile rounds --region ap-south-1 \
  --model-id global.amazon.nova-2-lite-v1:0 \
  --messages '[{"role":"user","content":[{"text":"Reply OK for this fictional demo."}]}]' \
  --inference-config '{"maxTokens":16}'
```

This checks the configured profile. The deployed smoke test checks the separate Lambda execution role. [Bedrock model access](https://docs.aws.amazon.com/bedrock/latest/userguide/foundation-models-reference.html) · [AWS CLI Converse reference](https://docs.aws.amazon.com/cli/latest/reference/bedrock-runtime/converse.html)

## 3. Create the NVIDIA key for report images

1. Open the model page, sign in to NVIDIA, and choose **Get API Key** in the prototype section. A valid existing NVIDIA Developer API key can be reused if it has access to that hosted endpoint. [NVIDIA model page](https://build.nvidia.com/qwen/qwen4-35b-a3b) · [NVIDIA API quickstart](https://docs.api.nvidia.com/nim/docs/api-quickstart)
2. In AWS Console, switch to the stack Region. Open **Secrets Manager → Store a new secret → Other type of secret**.
3. Create key `apiKey` with the NVIDIA key as its value. Name the secret `rounds/nvidia` and copy the full secret ARN. The deployment uses that ARN as `NvidiaSecretArn`. [Create a Secrets Manager secret](https://docs.aws.amazon.com/secretsmanager/latest/userguide/create_secret.html)
4. Let the CloudFormation deployment identity resolve the secret using `secretsmanager:GetSecretValue` on that ARN. If you choose a customer-managed KMS key, grant that identity permission to decrypt with it. The resolved key is injected as a server-only Lambda environment variable. When rotating the secret, redeploy with a change to the Lambda resource so CloudFormation resolves the new value. [CloudFormation Secrets Manager references](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/dynamic-references-secretsmanager.html)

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

From the repository root:

```sh
npm ci
npm run check
npm test
npm run build
./infra/prepare.sh
sam validate --lint --profile rounds --region ap-south-1 --template-file infra/template.yaml
sam deploy --guided --profile rounds --region ap-south-1 --template-file infra/template.yaml
```

Use stack name `rounds-opd-demo` unless you choose another. Review the changeset and the narrowly scoped IAM role before proceeding. Enter the provider and secret parameters listed above. SAM creates the API, Lambda, DynamoDB table, report bucket, website bucket, and CloudFront distribution. The function uses the Node.js runtime SDK. If your runtime lacks an SDK client, the runbook provides a command to stage the four service packages explicitly. [AWS SAM deployment](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/using-sam-cli-deploy.html) · [Lambda Node.js SDK guidance](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-handler.html)

Follow the [frontend upload instructions](../infra/README.md#publish-the-frontend) and [live smoke instructions](../infra/README.md#verify-the-live-deployment) after CloudFormation finishes. Confirm these paths on the live link with fictional data:

- **Doctor:** Dictate a short recap, confirm the transcript, draft the note, and inspect the Developer audit event for provider `bedrock`.
- **Lab Assistant:** Upload a readable PNG or JPEG, click **Extract fields from image**, verify the values, and save the result.
- **Doctor:** Open **View report image** and click a dated history citation. Both should open their matching source.
- Keep the CloudFront URL available for the review week.

If AWS access is pending, deploy or test with `DemoAiProvider=local`, `DemoSpeechProvider=paste`, and `ImageExtractionProvider=mock` to exercise the rest of the workflow.
