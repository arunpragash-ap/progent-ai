# Rounds

Rounds is a doctor scribe for adult hypertension follow-ups in an Indian general medicine OPD. Use fictional patient data only.

## Run locally

Requires Node.js 24 and npm.

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:4173>. Pick a demo role to fill its sign-in form. The local app stores workspace records and attachments in `.local-data`. Start a private browser session to get a separate workspace. Use `npm run dev` for automatic reload at <http://127.0.0.1:5173>.

This managed workspace stores Git metadata in `.git-metadata`. Use `git --git-dir=.git-metadata status` to inspect it. A regular checkout uses standard Git commands.

The doctor workspace includes fictional report images, dated source citations, inline visit history, and editable draft tables. The Lab Assistant can try mock extraction on a seeded report. Set the NVIDIA extraction mode in `.env` to read supported image uploads with the configured model.

The local mode includes a sample recap and a typed-transcript path, deterministic draft generation, and persisted records. To record a fictional recap locally, enable [Amazon Transcribe with your AWS CLI profile](docs/aws-configuration.md#test-the-microphone-locally).

## Try one follow-up

1. Sign in as Admin. Open a seeded fictional patient or register one and create a visit.
2. Switch to Lab Assistant in the same browser. Select the patient and visit and save a report. Attach a fictional PDF or image if needed.
3. Switch to Doctor. Open the visit and review the result and history. Use the sample or record a recap to populate the editable note and prescription fields below the transcript. You can also paste a recap and click **Draft note**. A second recording appends to the current draft. Review note and prescription items independently before saving.
4. Switch to Developer. Find the transcript, draft, and review decision in the audit view.
5. Open another visit for the same patient to see approved history and measurement trends.

## Checks

```sh
npm run check
npm test
npm run build
npx playwright install chromium
npm run test:browser
docker build -t rounds-opd .
docker run --rm -p 127.0.0.1:4173:4173 rounds-opd
```

GitHub Actions runs static and type checks, tests, browser smoke, dependency audit, source and configuration scans, and a container build and scan. Successful `main` runs publish the tested image to GitHub Container Registry and report the digest for the ECS deployment.

## AWS

See [AWS and NVIDIA configuration](docs/aws-configuration.md) for account setup, keys, and provider parameters, and [the infrastructure runbook](infra/README.md) for deployment and live smoke checks. The deployed app and API run on an always-on ECS Fargate service with HTTPS. DynamoDB and private S3 preserve records across task replacements. Bedrock and Transcribe are configurable.

## Design and decisions

- [Architecture](docs/architecture.md) · [Sequence](docs/sequence.md) · [Class diagram](docs/class.md) · [Workflow](docs/flow.md)
- [Report fields and range policy](docs/reports.md) · [Prompt and retrieval rules](docs/prompts.md) · [API](docs/api.md)
- [Implementation tasks](docs/tasks/README.md) · [Validation record](docs/validation.md) · [Changelog](CHANGELOG.md)
