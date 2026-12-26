# Validation record

## Checked locally

| Area | Result |
|---|---|
| Dependency lock | Clean offline install from cached packages, with Linux and macOS build-tool variants recorded in the lock |
| Builds | JavaScript syntax, TypeScript, production frontend bundle and staged Lambda handler import passed |
| Automated tests | 22 passed covering sessions, role boundaries, workspace isolation, local and AWS adapters, lab forms, attachments, evidence checks and atomic review |
| Browser workflow | Chromium exercised all four roles, patient and visit creation, dynamic lab entry and attachment round trip, dictation draft edits, independent prescription disposition, briefing source links, next-visit history and mobile width |
| Speech boundary | Chromium produced PCM from a synthetic microphone and passed it through the application to a mocked transcription provider |
| AWS and CI configuration | SAM and workflow YAML parsed. DynamoDB, S3, Bedrock, Transcribe and API Gateway adapter tests passed with injected clients. |

The desktop doctor screens were reviewed in Chromium. The live HTTPS smoke script can run against a configured deployment. See the [deployment and verification instructions](../infra/README.md).

## Checks that require another environment

- AWS account configuration, SAM lint and deployment, CloudFront publication, and a live Bedrock and Transcribe round trip await the user's AWS configuration.
- GitHub executes the configured Actions after a push. The local environment did not permit access to its Docker daemon or the npm advisory endpoint.
