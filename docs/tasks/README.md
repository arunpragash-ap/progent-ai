# Implementation tasks

| Task | Owner scope | Acceptance |
|---|---|---|
| [01 Application API](01-api.md) | Agent 1 | Roles, workspace isolation, reports, double-submit protection and audit |
| [02 Doctor and role interfaces](02-web.md) | Agent 2 | All four roles, responsive workspace, forms, playback-free dictation, trends and approvals |
| [03 AWS adapters and packaging](03-aws.md) | Agent 3 | Bedrock, Transcribe, S3, DynamoDB and deployable AWS infrastructure |
| [04 Shared contracts and CI](04-ci.md) | Integration owner | Versioned templates, local run, tests, security checks and Docker image |
| [05 Independent validation](05-validation.md) | Validation agent | Verify functionality and scope, log findings, use at most three repair attempts per task, then retest |
| [06 Compact review and image extraction](06-doctor-review-and-image-extraction.md) | App and deployment update | Tables, in-page history, exact citations, report previews, NVIDIA extraction, and environment controls |
| [07 Always-on hosting](07-always-on-hosting.md) | Container runtime and AWS launch | Keep a serving task available during idle periods and preserve AWS-backed records |
