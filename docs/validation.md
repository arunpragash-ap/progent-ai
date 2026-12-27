# Validation record

## Checked locally

| Area | Result |
|---|---|
| Dependency lock | Clean offline install from cached packages, with Linux and macOS build-tool variants recorded in the lock |
| Builds | JavaScript syntax, TypeScript, production frontend bundle and Node server syntax passed |
| Automated tests | 37 passed covering sessions, role boundaries, workspace isolation, local and AWS adapters, lab forms, attachments, evidence checks, spoken prescription disfluencies, wording suggestions and atomic draft replacement and review |
| Browser workflow | Chromium exercised all four roles, patient and visit creation, dynamic lab entry and attachment round trip, dictation draft edits, independent prescription disposition, cited inline history, prescription-grid edits, sticky controls, report image preview and mobile width |
| Speech boundary | Chromium produced PCM from a synthetic microphone and passed two recordings through a mocked transcription provider. Each recording populated the draft automatically, and the second preserved doctor-edited fields and a manually added medication. |
| AWS and CI configuration | ECS CloudFormation and workflow YAML parsed. Runtime tests verify durable session access across task replacement and the configurable request limiter. DynamoDB, S3, Bedrock, Transcribe, API Gateway, and NVIDIA adapter tests passed with injected clients. |

The desktop doctor screens were reviewed in Chromium. The live HTTPS smoke script can run against a configured deployment. See the [deployment and verification instructions](../infra/README.md).

## Checks that require another environment

- GitHub image publishing, ECS rollout and live Bedrock, Transcribe, and NVIDIA round trips require a connected GitHub and AWS environment.
- GitHub executes the configured Actions after a push. The local environment did not permit access to its Docker daemon or the npm advisory endpoint.
