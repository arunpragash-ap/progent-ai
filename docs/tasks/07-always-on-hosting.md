# 07 Always-on hosting

## Implemented

- Serve the built UI and the API in one Node container behind the ECS Express Mode HTTPS endpoint.
- Keep at least one Fargate task running. Initialize the AWS clients before opening the listener.
- Expose a lightweight readiness probe, allow a graceful shutdown, and apply the configured API request limit.
- Keep DynamoDB and S3 as shared state across task replacements. Use the ECS task role for AWS service access and inject the approved NVIDIA secret through the execution role.
- Build the same Docker image in CI with AWS SDK v3 packages. Deploy an immutable ECR image digest.
- Document deployment, task count and health checks in [the runbook](../../infra/README.md).

## Verification

- [x] Unit tests for an AWS-backed runtime, replacement task session access, and request limiting.
- [x] Local type checks, production frontend build, and Chromium workflow.
- [ ] Build and push the image in a Docker-capable environment and deploy the ECS stack.
- [ ] Confirm the HTTPS health check, verify the running task count after idle, and run the live review workflow.
